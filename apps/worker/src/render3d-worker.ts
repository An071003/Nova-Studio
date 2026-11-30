import { execFile } from 'node:child_process';
import { access, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { GetObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import {
  RENDER3D_PROCESS_QUEUE,
  Render3DProcessJobSchema,
  type Render3DProcessJob,
} from '@nova/shared';
import type { PrismaClient } from '@prisma/client';
import { Worker, type Job } from 'bullmq';
import { Redis } from 'ioredis';
import {
  createWorkerS3Client,
  readS3BodyToBuffer,
  type S3ConnectionOptions,
} from './s3-utils.js';

const execFileAsync = promisify(execFile);

/** Probes whether ffmpeg is executable on PATH or via FFMPEG_BIN. */
export async function findFfmpegBinary(): Promise<string | null> {
  const candidate = process.env.FFMPEG_BIN?.trim() || 'ffmpeg';
  try {
    await execFileAsync(candidate, ['-version'], { timeout: 5000 });
    return candidate;
  } catch {
    return null;
  }
}

/** Probes whether Blender CLI is installed on PATH, BLENDER_BIN, or standard OS install folders. */
export async function findBlenderBinary(): Promise<string | null> {
  const candidates: string[] = [];
  if (process.env.BLENDER_BIN?.trim()) {
    candidates.push(process.env.BLENDER_BIN.trim());
  }
  candidates.push('blender');

  if (process.platform === 'win32') {
    const winRoots = [
      process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'Programs', 'Blender') : '',
      process.env.ProgramFiles ? path.join(process.env.ProgramFiles, 'Blender Foundation') : '',
    ].filter(Boolean);

    for (const root of winRoots) {
      try {
        const entries = await readdir(root, { withFileTypes: true });
        for (const entry of entries) {
          if (entry.isDirectory()) {
            candidates.push(path.join(root, entry.name, 'blender.exe'));
          }
        }
      } catch {
        // Directory does not exist
      }
    }
  }

  for (const candidate of candidates) {
    try {
      if (path.isAbsolute(candidate)) {
        await access(candidate);
      }
      await execFileAsync(candidate, ['--version'], { timeout: 5000 });
      return candidate;
    } catch {
      // Try next candidate
    }
  }
  return null;
}

/**
 * Generates a mono 16-bit PCM WAV buffer with synthesized percussive impact transients
 * at every physics collision timestamp (`impactTimesSec`).
 */
export function buildProceduralImpactWavBuffer(input: {
  durationSec: number;
  impactTimesSec: readonly number[];
  sampleRate?: number;
}): Buffer {
  const sampleRate = input.sampleRate ?? 44_100;
  const duration = Math.max(0.25, input.durationSec);
  const numSamples = Math.ceil(duration * sampleRate);
  const pcm = Buffer.alloc(numSamples * 2);
  const samples = new Float32Array(numSamples);

  for (const tSec of input.impactTimesSec) {
    const startIdx = Math.max(0, Math.floor(tSec * sampleRate));
    const hitLen = Math.floor(0.22 * sampleRate);
    for (let i = 0; i < hitLen && startIdx + i < numSamples; i += 1) {
      const env = Math.exp((-i / sampleRate) * 28);
      const t = i / sampleRate;
      const tone = Math.sin(2 * Math.PI * (145 - 60 * Math.min(1, t * 5)) * t);
      const transient = (Math.sin(2 * Math.PI * 1240 * t) * 0.25) * Math.exp(-t * 90);
      samples[startIdx + i] = (samples[startIdx + i] ?? 0) + (tone * 0.55 + transient) * env;
    }
  }

  for (let i = 0; i < numSamples; i += 1) {
    const clamped = Math.max(-0.98, Math.min(0.98, samples[i] ?? 0));
    pcm.writeInt16LE(Math.round(clamped * 32767), i * 2);
  }

  const header = Buffer.alloc(44);
  header.write('RIFF', 0, 4, 'ascii');
  header.writeUInt32LE(36 + pcm.byteLength, 4);
  header.write('WAVE', 8, 4, 'ascii');
  header.write('fmt ', 12, 4, 'ascii');
  header.writeUInt32LE(16, 16); // PCM chunk size
  header.writeUInt16LE(1, 20); // PCM format
  header.writeUInt16LE(1, 22); // Mono
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36, 4, 'ascii');
  header.writeUInt32LE(pcm.byteLength, 40);

  return Buffer.concat([header, pcm]);
}

export interface AudioMuxInput {
  buffer: Buffer;
  startTimeSec: number;
  volume: number;
}

/**
 * Encodes ordered PNG/JPEG frame buffers and optional audio tracks into an H.264 + AAC MP4 buffer.
 */
export async function encodeFramesAndAudioToMp4WithFfmpeg(input: {
  frames: readonly Buffer[];
  fps: number;
  frameFormat?: 'png' | 'jpeg';
  audioInputs?: readonly AudioMuxInput[];
  ffmpegBin?: string;
}): Promise<Buffer> {
  if (input.frames.length === 0) {
    throw new Error('Cannot encode MP4 from zero frames');
  }

  const bin = input.ffmpegBin ?? (await findFfmpegBinary());
  if (!bin) {
    throw new Error('FFmpeg binary not available on host');
  }

  const ext = input.frameFormat === 'jpeg' ? 'jpg' : 'png';
  const workDir = await mkdtemp(path.join(tmpdir(), 'nova-mp4-'));
  try {
    await Promise.all(
      input.frames.map((buf, index) => {
        const frameName = `frame-${String(index + 1).padStart(5, '0')}.${ext}`;
        return writeFile(path.join(workDir, frameName), buf);
      }),
    );

    const audios = input.audioInputs ?? [];
    const audioPaths: string[] = [];
    for (let i = 0; i < audios.length; i += 1) {
      const ap = path.join(workDir, `audio-${i}.bin`);
      await writeFile(ap, audios[i]!.buffer);
      audioPaths.push(ap);
    }

    const outPath = path.join(workDir, 'output.mp4');
    const args: string[] = [
      '-y',
      '-framerate',
      String(input.fps),
      '-i',
      path.join(workDir, `frame-%05d.${ext}`),
    ];

    for (const ap of audioPaths) {
      args.push('-i', ap);
    }

    if (audioPaths.length > 0) {
      const filters: string[] = [];
      const labels: string[] = [];
      for (let i = 0; i < audios.length; i += 1) {
        const delayMs = Math.max(0, Math.round(audios[i]!.startTimeSec * 1000));
        const vol = Math.max(0, Math.min(2, audios[i]!.volume));
        const label = `[a${i}]`;
        filters.push(`[${i + 1}:a]adelay=${delayMs}|${delayMs},volume=${vol}${label}`);
        labels.push(label);
      }
      if (labels.length === 1) {
        args.push('-filter_complex', filters[0]!, '-map', '0:v', '-map', labels[0]!);
      } else {
        filters.push(`${labels.join('')}amix=inputs=${labels.length}:duration=longest[amixed]`);
        args.push('-filter_complex', filters.join(';'), '-map', '0:v', '-map', '[amixed]');
      }
      args.push(
        '-vf',
        'pad=ceil(iw/2)*2:ceil(ih/2)*2',
        '-c:v',
        'libx264',
        '-pix_fmt',
        'yuv420p',
        '-c:a',
        'aac',
        '-b:a',
        '192k',
        '-shortest',
        '-movflags',
        '+faststart',
        outPath,
      );
    } else {
      args.push(
        '-vf',
        'pad=ceil(iw/2)*2:ceil(ih/2)*2',
        '-c:v',
        'libx264',
        '-pix_fmt',
        'yuv420p',
        '-movflags',
        '+faststart',
        outPath,
      );
    }

    try {
      await execFileAsync(bin, args, { timeout: 120_000 });
    } catch {
      const fallbackArgs = [
        '-y',
        '-framerate',
        String(input.fps),
        '-i',
        path.join(workDir, `frame-%05d.${ext}`),
        '-c:v',
        'mpeg4',
        '-pix_fmt',
        'yuv420p',
        outPath,
      ];
      await execFileAsync(bin, fallbackArgs, { timeout: 120_000 });
    }

    return await readFile(outPath);
  } finally {
    await rm(workDir, { recursive: true, force: true }).catch(() => {});
  }
}

export async function encodeFramesToMp4WithFfmpeg(input: {
  frames: readonly Buffer[];
  fps: number;
  ffmpegBin?: string;
}): Promise<Buffer> {
  return encodeFramesAndAudioToMp4WithFfmpeg(input);
}

/**
 * Executes a compiled Blender Python script via headless `blender -b -P`, bundling local `.glb` paths if provided.
 */
export async function runHeadlessBlenderRender(input: {
  script: string;
  assetLocalPaths?: Readonly<Record<string, string>>;
  blenderBin?: string | null;
}): Promise<{ available: boolean; videoBuffer?: Buffer; log: string }> {
  const bin = input.blenderBin === undefined ? await findBlenderBinary() : input.blenderBin;
  if (!bin) {
    return {
      available: false,
      log: 'Blender CLI is not installed on worker host; generated Python script remains downloadable.',
    };
  }

  const workDir = await mkdtemp(path.join(tmpdir(), 'nova-blender-'));
  try {
    const outPath = path.join(workDir, 'render.mp4');
    const scriptPath = path.join(workDir, 'scene.py');
    const patchedScript = input.script.replace(
      /scene\.render\.filepath\s*=.*$/m,
      `scene.render.filepath = ${JSON.stringify(outPath)}`,
    );
    await writeFile(scriptPath, patchedScript, 'utf8');

    const { stdout, stderr } = await execFileAsync(bin, ['-b', '-P', scriptPath], {
      timeout: 300_000,
    });

    try {
      const videoBuffer = await readFile(outPath);
      return { available: true, videoBuffer, log: `${stdout}\n${stderr}`.trim() };
    } catch {
      return { available: true, log: `${stdout}\n${stderr}`.trim() };
    }
  } finally {
    await rm(workDir, { recursive: true, force: true }).catch(() => {});
  }
}

export interface Render3dWorkerOptions extends S3ConnectionOptions {
  redisUrl: string;
  prisma?: PrismaClient;
}

export function createRender3dWorker(options: Render3dWorkerOptions): {
  worker: Worker<Render3DProcessJob>;
  close: () => Promise<void>;
} {
  const connection = new Redis(options.redisUrl, {
    maxRetriesPerRequest: null,
  });
  const s3 = createWorkerS3Client(options);

  const worker = new Worker<Render3DProcessJob>(
    RENDER3D_PROCESS_QUEUE,
    async (job: Job<Render3DProcessJob>) => {
      const payload = Render3DProcessJobSchema.parse(job.data);
      const jobRepo = (options.prisma as unknown as {
        studio3DJob?: {
          update: (args: { where: { id: string }; data: Record<string, unknown> }) => Promise<unknown>;
        };
      })?.studio3DJob;

      await jobRepo
        ?.update({ where: { id: payload.jobId }, data: { status: 'PROCESSING' } })
        .catch(() => {});

      try {
        if (payload.framesBase64 && payload.framesBase64.length > 0) {
          const frames = payload.framesBase64.map((b64) => Buffer.from(b64, 'base64'));
          const audioInputs: AudioMuxInput[] = [];
          const durationSec = Math.max(0.5, frames.length / payload.fps);

          for (const track of payload.audioTracks ?? []) {
            if (track.proceduralImpactFrames && track.proceduralImpactFrames.length > 0) {
              const wav = buildProceduralImpactWavBuffer({
                durationSec,
                impactTimesSec: track.proceduralImpactFrames.map((f) => f / payload.fps),
              });
              audioInputs.push({
                buffer: wav,
                startTimeSec: track.startFrame / payload.fps,
                volume: track.volume,
              });
            } else if (track.assetKey) {
              const obj = await s3
                .send(new GetObjectCommand({ Bucket: options.s3Bucket, Key: track.assetKey }))
                .catch(() => null);
              if (obj?.Body) {
                const audioBuf = await readS3BodyToBuffer(obj.Body);
                audioInputs.push({
                  buffer: audioBuf,
                  startTimeSec: track.startFrame / payload.fps,
                  volume: track.volume,
                });
              }
            }
          }

          const mp4 = await encodeFramesAndAudioToMp4WithFfmpeg({
            frames,
            fps: payload.fps,
            frameFormat: payload.frameFormat,
            audioInputs,
          });
          await s3.send(
            new PutObjectCommand({
              Bucket: options.s3Bucket,
              Key: payload.outputKey,
              Body: mp4,
              ContentType: 'video/mp4',
            }),
          );
          await jobRepo
            ?.update({
              where: { id: payload.jobId },
              data: { status: 'READY', outputKey: payload.outputKey },
            })
            .catch(() => {});
          return;
        }

        if (payload.mode === 'blender-cinema' && payload.blenderScript) {
          const result = await runHeadlessBlenderRender({
            script: payload.blenderScript,
          });
          if (result.videoBuffer) {
            await s3.send(
              new PutObjectCommand({
                Bucket: options.s3Bucket,
                Key: payload.outputKey,
                Body: result.videoBuffer,
                ContentType: 'video/mp4',
              }),
            );
            await jobRepo
              ?.update({
                where: { id: payload.jobId },
                data: { status: 'READY', outputKey: payload.outputKey },
              })
              .catch(() => {});
          } else {
            await jobRepo
              ?.update({
                where: { id: payload.jobId },
                data: { status: 'READY' },
              })
              .catch(() => {});
          }
        }
      } catch (err) {
        await jobRepo
          ?.update({
            where: { id: payload.jobId },
            data: {
              status: 'FAILED',
              error: err instanceof Error ? err.message : 'Render worker failed',
            },
          })
          .catch(() => {});
        throw err;
      }
    },
    { connection },
  );

  return {
    worker,
    close: async () => {
      await worker.close();
      await connection.quit();
    },
  };
}
