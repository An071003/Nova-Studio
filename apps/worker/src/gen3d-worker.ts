import { GetObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import {
  GEN3D_PROCESS_QUEUE,
  Gen3DProcessJobSchema,
  type Gen3DMode,
  type Gen3DProcessJob,
  type Gen3DProvider,
  type Gen3DQuality,
  type Gen3DStyle,
} from '@nova/shared';
import type { PrismaClient } from '@prisma/client';
import { Worker, type Job } from 'bullmq';
import { Redis } from 'ioredis';
import { buildSculptedProceduralGlb } from './procedural-glb.js';
import { createWorkerS3Client, readS3BodyToBuffer, type S3ConnectionOptions } from './s3-utils.js';

const GEN3D_PROGRESS_PREFIX = 'nova:gen3d:progress:';

/** Builds a valid sculpted glTF 2.0 binary (.glb) buffer for procedural / offline 3D generation. */
export function buildProceduralGlbBuffer(colorHex = '#7C5CFF', prompt = 'sculpted trophy'): Buffer {
  return buildSculptedProceduralGlb(prompt, colorHex);
}

function assertValidGlb(buf: Buffer, providerName: string): Buffer {
  if (buf.byteLength < 12 || buf.subarray(0, 4).toString('ascii') !== 'glTF') {
    throw new Error(`${providerName} returned invalid GLB payload (${buf.byteLength} bytes)`);
  }
  return buf;
}

function buildStyledPrompt(prompt: string, style?: Gen3DStyle): string {
  const base = prompt.trim();
  if (!base) return 'Detailed sculpted 3D hero statue, clean silhouette, studio PBR textures';
  const suffixMap: Record<Gen3DStyle, string> = {
    realistic: 'photorealistic, crisp 4K PBR materials, museum lighting, clean manifold mesh',
    sculpture: 'fine art museum bronze and stone sculpture, intricate relief, heroic proportions',
    stylized: 'stylized stylized hero character design, clean bevels, vibrant albedo',
    'game-asset': 'clean quad topology game-ready 3D asset, baked normal & roughness PBR maps',
  };
  const suffix = style ? suffixMap[style] : suffixMap.realistic;
  return base.toLowerCase().includes('pbr') ? base : `${base}, ${suffix}`;
}

function decodeImageDataUri(imageBase64: string): { buffer: Buffer; ext: string; mime: string } {
  const match = /^data:(image\/[a-zA-Z0-9+.-]+);base64,(.+)$/s.exec(imageBase64.trim());
  const mime = match?.[1]?.toLowerCase() || 'image/png';
  const rawB64 = match?.[2] || imageBase64.trim();
  const buffer = Buffer.from(rawB64, 'base64');
  const ext = mime.includes('jpeg') || mime.includes('jpg') ? 'jpg' : mime.includes('webp') ? 'webp' : 'png';
  return { buffer, ext, mime };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function generateWithTripo3D(input: {
  prompt: string;
  mode: Gen3DMode;
  style?: Gen3DStyle;
  pbr: boolean;
  apiKey: string;
  imageBase64?: string;
  fetchFn: typeof fetch;
  pollIntervalMs: number;
  onProgress?: (progress: number, stage: string) => Promise<void> | void;
}): Promise<Buffer> {
  const headers = {
    Authorization: `Bearer ${input.apiKey}`,
  };

  let bodyPayload: Record<string, unknown>;
  if (input.mode === 'image-to-3d' && input.imageBase64) {
    await input.onProgress?.(12, 'uploading_reference_image');
    const decoded = decodeImageDataUri(input.imageBase64);
    const form = new FormData();
    form.append(
      'file',
      new Blob([new Uint8Array(decoded.buffer)], { type: decoded.mime }),
      `reference.${decoded.ext}`,
    );
    const upRes = await input.fetchFn('https://api.tripo3d.ai/v2/openapi/upload', {
      method: 'POST',
      headers,
      body: form,
    });
    if (!upRes.ok) {
      throw new Error(`Tripo3D image upload failed (${upRes.status})`);
    }
    const upJson = (await upRes.json()) as { data?: { image_token?: string } };
    const token = upJson.data?.image_token;
    if (!token) {
      throw new Error('Tripo3D image upload missing image_token');
    }
    bodyPayload = {
      type: 'image_to_model',
      file: { type: decoded.ext, file_token: token },
      model_version: 'v2.5-20250123',
      texture: true,
      pbr: input.pbr,
    };
  } else {
    bodyPayload = {
      type: 'text_to_model',
      prompt: buildStyledPrompt(input.prompt, input.style),
      model_version: 'v2.5-20250123',
      texture: true,
      pbr: input.pbr,
    };
  }

  await input.onProgress?.(20, 'submitting_tripo3d_task');
  const createRes = await input.fetchFn('https://api.tripo3d.ai/v2/openapi/task', {
    method: 'POST',
    headers: {
      ...headers,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(bodyPayload),
  });
  if (!createRes.ok) {
    throw new Error(`Tripo3D task creation failed (${createRes.status})`);
  }
  const created = (await createRes.json()) as { data?: { task_id?: string } };
  const taskId = created.data?.task_id;
  if (!taskId) {
    throw new Error('Tripo3D response missing task_id');
  }

  for (let attempt = 0; attempt < 120; attempt += 1) {
    await sleep(input.pollIntervalMs);
    const pollRes = await input.fetchFn(`https://api.tripo3d.ai/v2/openapi/task/${encodeURIComponent(taskId)}`, {
      method: 'GET',
      headers,
    });
    if (!pollRes.ok) continue;
    const pollJson = (await pollRes.json()) as {
      data?: {
        status?: string;
        progress?: number;
        output?: {
          pbr_model?: string;
          model?: string;
          base_model?: string;
        };
      };
    };
    const task = pollJson.data;
    const pct = typeof task?.progress === 'number' ? Math.max(25, Math.min(92, task.progress)) : Math.min(88, 25 + attempt * 2);
    await input.onProgress?.(pct, `tripo3d_${task?.status ?? 'running'}`);

    if (task?.status === 'success') {
      const modelUrl = task.output?.pbr_model ?? task.output?.model ?? task.output?.base_model;
      if (!modelUrl) {
        throw new Error('Tripo3D succeeded without pbr_model URL');
      }
      await input.onProgress?.(94, 'downloading_glb');
      const glbResp = await input.fetchFn(modelUrl);
      if (!glbResp.ok) {
        throw new Error(`Failed downloading Tripo3D GLB (${glbResp.status})`);
      }
      const buf = Buffer.from(await glbResp.arrayBuffer());
      return assertValidGlb(buf, 'Tripo3D');
    }
    if (task?.status && ['failed', 'cancelled', 'banned', 'expired'].includes(task.status)) {
      throw new Error(`Tripo3D task ended with status "${task.status}"`);
    }
  }

  throw new Error('Tripo3D generation timed out waiting for completion');
}

async function generateWithFalHunyuan(input: {
  prompt: string;
  mode: Gen3DMode;
  style?: Gen3DStyle;
  pbr: boolean;
  apiKey: string;
  imageBase64?: string;
  fetchFn: typeof fetch;
  pollIntervalMs: number;
  onProgress?: (progress: number, stage: string) => Promise<void> | void;
}): Promise<Buffer> {
  const endpoint =
    process.env.FAL_GEN3D_ENDPOINT?.trim() || 'https://queue.fal.run/fal-ai/hunyuan3d/v2';
  const authHeaders = {
    Authorization: `Key ${input.apiKey}`,
    'Content-Type': 'application/json',
  };

  await input.onProgress?.(18, 'submitting_fal_hunyuan');
  const submitRes = await input.fetchFn(endpoint, {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify({
      prompt: buildStyledPrompt(input.prompt, input.style),
      textured_mesh: input.pbr,
      ...(input.mode === 'image-to-3d' && input.imageBase64 ? { input_image_url: input.imageBase64 } : {}),
    }),
  });
  if (!submitRes.ok) {
    throw new Error(`Fal.ai Hunyuan3D submit failed (${submitRes.status})`);
  }
  const queued = (await submitRes.json()) as {
    status_url?: string;
    response_url?: string;
    model_mesh?: { url?: string };
  };

  if (queued.model_mesh?.url) {
    const dl = await input.fetchFn(queued.model_mesh.url);
    return assertValidGlb(Buffer.from(await dl.arrayBuffer()), 'Fal.ai Hunyuan3D');
  }
  if (!queued.status_url || !queued.response_url) {
    throw new Error('Fal.ai queue response missing status_url/response_url');
  }

  for (let attempt = 0; attempt < 120; attempt += 1) {
    await sleep(input.pollIntervalMs);
    const stRes = await input.fetchFn(queued.status_url, { headers: { Authorization: `Key ${input.apiKey}` } });
    if (!stRes.ok) continue;
    const st = (await stRes.json()) as { status?: string };
    await input.onProgress?.(Math.min(90, 25 + attempt * 3), `fal_${(st.status ?? 'IN_PROGRESS').toLowerCase()}`);

    if (st.status === 'COMPLETED') {
      const respRes = await input.fetchFn(queued.response_url, {
        headers: { Authorization: `Key ${input.apiKey}` },
      });
      if (!respRes.ok) {
        throw new Error(`Fal.ai result fetch failed (${respRes.status})`);
      }
      const body = (await respRes.json()) as { model_mesh?: { url?: string }; glb?: { url?: string } };
      const glbUrl = body.model_mesh?.url ?? body.glb?.url;
      if (!glbUrl) {
        throw new Error('Fal.ai completed without model_mesh URL');
      }
      const glbResp = await input.fetchFn(glbUrl);
      return assertValidGlb(Buffer.from(await glbResp.arrayBuffer()), 'Fal.ai Hunyuan3D');
    }
    if (st.status === 'FAILED') {
      throw new Error('Fal.ai Hunyuan3D task failed');
    }
  }
  throw new Error('Fal.ai Hunyuan3D generation timed out');
}

async function generateWithMeshy(input: {
  prompt: string;
  mode: Gen3DMode;
  style?: Gen3DStyle;
  pbr: boolean;
  apiKey: string;
  imageBase64?: string;
  fetchFn: typeof fetch;
  pollIntervalMs: number;
  onProgress?: (progress: number, stage: string) => Promise<void> | void;
}): Promise<Buffer> {
  const isImg = input.mode === 'image-to-3d' && Boolean(input.imageBase64);
  const endpoint = isImg
    ? 'https://api.meshy.ai/openapi/v1/image-to-3d'
    : 'https://api.meshy.ai/openapi/v2/text-to-3d';
  const authHeaders = {
    Authorization: `Bearer ${input.apiKey}`,
    'Content-Type': 'application/json',
  };

  await input.onProgress?.(18, 'submitting_meshy');
  const submitRes = await input.fetchFn(endpoint, {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify(
      isImg
        ? { image_url: input.imageBase64, enable_pbr: input.pbr }
        : {
            mode: 'preview',
            prompt: buildStyledPrompt(input.prompt, input.style),
            art_style: input.style === 'sculpture' ? 'sculpture' : 'realistic',
            enable_pbr: input.pbr,
          },
    ),
  });
  if (!submitRes.ok) {
    throw new Error(`Meshy task submit failed (${submitRes.status})`);
  }
  const { result: taskId } = (await submitRes.json()) as { result?: string };
  if (!taskId) {
    throw new Error('Meshy response missing result task id');
  }

  for (let attempt = 0; attempt < 120; attempt += 1) {
    await sleep(input.pollIntervalMs);
    const pollRes = await input.fetchFn(`${endpoint}/${encodeURIComponent(taskId)}`, {
      headers: { Authorization: `Bearer ${input.apiKey}` },
    });
    if (!pollRes.ok) continue;
    const task = (await pollRes.json()) as {
      status?: string;
      progress?: number;
      model_urls?: { glb?: string };
    };
    const pct = typeof task.progress === 'number' ? Math.max(25, Math.min(92, task.progress)) : 45;
    await input.onProgress?.(pct, `meshy_${(task.status ?? 'IN_PROGRESS').toLowerCase()}`);

    if (task.status === 'SUCCEEDED') {
      const glbUrl = task.model_urls?.glb;
      if (!glbUrl) throw new Error('Meshy succeeded without GLB URL');
      const glbResp = await input.fetchFn(glbUrl);
      return assertValidGlb(Buffer.from(await glbResp.arrayBuffer()), 'Meshy');
    }
    if (task.status === 'FAILED' || task.status === 'EXPIRED') {
      throw new Error(`Meshy task ended with status "${task.status}"`);
    }
  }
  throw new Error('Meshy generation timed out');
}

export async function generateModelGlbBuffer(input: {
  prompt: string;
  provider: Gen3DProvider;
  mode?: Gen3DMode;
  style?: Gen3DStyle;
  quality?: Gen3DQuality;
  pbr?: boolean;
  imageBase64?: string;
  apiKey?: string;
  baseUrl?: string;
  fetchFn?: typeof fetch;
  pollIntervalMs?: number;
  onProgress?: (progress: number, stage: string) => Promise<void> | void;
}): Promise<{ glbBuffer: Buffer; source: Gen3DProvider }> {
  const fetchImpl = input.fetchFn ?? fetch;
  const pollIntervalMs = input.pollIntervalMs ?? 2500;
  const mode = input.mode ?? (input.imageBase64 ? 'image-to-3d' : 'text-to-3d');
  const pbr = input.pbr ?? true;

  if (input.provider === 'local-http') {
    const baseUrl = (
      input.baseUrl?.trim() ||
      process.env.LOCAL_GEN3D_URL?.trim() ||
      'http://127.0.0.1:8090'
    ).replace(/\/+$/, '');
    await input.onProgress?.(25, 'sculpting_on_local_gpu');
    const resp = await fetchImpl(`${baseUrl}/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        prompt: input.prompt,
        mode,
        style: input.style ?? 'realistic',
        quality: input.quality ?? 'standard',
        pbr,
        imageBase64: input.imageBase64,
        format: 'glb',
      }),
    });
    if (!resp.ok) {
      const errText = await resp.text().catch(() => '');
      throw new Error(`Local GPU 3D server failed (${resp.status}): ${errText.slice(0, 140)}`);
    }
    const contentType = resp.headers.get('content-type') ?? '';
    let glbBuffer: Buffer;
    if (contentType.includes('application/json')) {
      const json = (await resp.json()) as { glbBase64?: string };
      if (!json.glbBase64) throw new Error('Local GPU server JSON missing glbBase64');
      glbBuffer = Buffer.from(json.glbBase64, 'base64');
    } else {
      glbBuffer = Buffer.from(await resp.arrayBuffer());
    }
    await input.onProgress?.(92, 'uploading_mesh');
    return { glbBuffer: assertValidGlb(glbBuffer, 'Local GPU 3D'), source: 'local-http' };
  }

  if (input.provider === 'tripo3d') {
    const apiKey = input.apiKey?.trim() || process.env.TRIPO3D_API_KEY?.trim();
    if (!apiKey) {
      throw new Error('Tripo3D API key is missing (set TRIPO3D_API_KEY or pass apiKey)');
    }
    const glbBuffer = await generateWithTripo3D({
      prompt: input.prompt,
      mode,
      style: input.style,
      pbr,
      apiKey,
      imageBase64: input.imageBase64,
      fetchFn: fetchImpl,
      pollIntervalMs,
      onProgress: input.onProgress,
    });
    return { glbBuffer, source: 'tripo3d' };
  }

  if (input.provider === 'fal-hunyuan') {
    const apiKey = input.apiKey?.trim() || process.env.FAL_API_KEY?.trim();
    if (!apiKey) {
      throw new Error('Fal.ai API key is missing (set FAL_API_KEY or pass apiKey)');
    }
    const glbBuffer = await generateWithFalHunyuan({
      prompt: input.prompt,
      mode,
      style: input.style,
      pbr,
      apiKey,
      imageBase64: input.imageBase64,
      fetchFn: fetchImpl,
      pollIntervalMs,
      onProgress: input.onProgress,
    });
    return { glbBuffer, source: 'fal-hunyuan' };
  }

  if (input.provider === 'meshy') {
    const apiKey = input.apiKey?.trim() || process.env.MESHY_API_KEY?.trim();
    if (!apiKey) {
      throw new Error('Meshy API key is missing (set MESHY_API_KEY or pass apiKey)');
    }
    const glbBuffer = await generateWithMeshy({
      prompt: input.prompt,
      mode,
      style: input.style,
      pbr,
      apiKey,
      imageBase64: input.imageBase64,
      fetchFn: fetchImpl,
      pollIntervalMs,
      onProgress: input.onProgress,
    });
    return { glbBuffer, source: 'meshy' };
  }

  await input.onProgress?.(60, 'sculpting_procedural_mesh');
  return {
    glbBuffer: buildSculptedProceduralGlb(input.prompt, '#C8A24A'),
    source: 'procedural',
  };
}

export interface Gen3dWorkerOptions extends S3ConnectionOptions {
  redisUrl: string;
  prisma?: PrismaClient;
}

export function createGen3dWorker(options: Gen3dWorkerOptions): {
  worker: Worker<Gen3DProcessJob>;
  close: () => Promise<void>;
} {
  const connection = new Redis(options.redisUrl, {
    maxRetriesPerRequest: null,
  });
  const pubRedis = new Redis(options.redisUrl, {
    maxRetriesPerRequest: null,
  });
  const s3 = createWorkerS3Client(options);

  const setJobProgress = async (
    jobId: string,
    progress: number,
    stage: string,
    provider: Gen3DProvider,
  ): Promise<void> => {
    await pubRedis
      .set(
        `${GEN3D_PROGRESS_PREFIX}${jobId}`,
        JSON.stringify({ progress, stage, provider }),
        'EX',
        3600,
      )
      .catch(() => {});
  };

  const updateJobRecord = async (
    jobId: string,
    data: { status: 'PENDING' | 'READY' | 'FAILED'; error?: string | null },
  ): Promise<void> => {
    if (!options.prisma) return;
    await options.prisma.studio3DJob
      .update({
        where: { id: jobId },
        data,
      })
      .catch(() => {});
  };

  const worker = new Worker<Gen3DProcessJob>(
    GEN3D_PROCESS_QUEUE,
    async (job: Job<Gen3DProcessJob>) => {
      const payload = Gen3DProcessJobSchema.parse(job.data);
      await updateJobRecord(payload.jobId, { status: 'PENDING', error: null });
      await setJobProgress(payload.jobId, 10, 'starting', payload.provider);

      try {
        let imageBase64 = payload.imageBase64;
        if (!imageBase64 && payload.imageAssetId && options.prisma) {
          const asset = await options.prisma.asset
            .findUnique({ where: { id: payload.imageAssetId }, select: { key: true, mimeType: true } })
            .catch(() => null);
          if (asset?.key) {
            const obj = await s3
              .send(new GetObjectCommand({ Bucket: options.s3Bucket, Key: asset.key }))
              .catch(() => null);
            if (obj?.Body) {
              const buf = await readS3BodyToBuffer(obj.Body);
              imageBase64 = `data:${asset.mimeType || 'image/png'};base64,${buf.toString('base64')}`;
            }
          }
        }

        const generated = await generateModelGlbBuffer({
          prompt: payload.prompt,
          mode: payload.mode,
          style: payload.style,
          quality: payload.quality,
          pbr: payload.pbr,
          imageBase64,
          provider: payload.provider,
          apiKey: payload.apiKey,
          baseUrl: payload.baseUrl,
          onProgress: (pct, stage) => setJobProgress(payload.jobId, pct, stage, payload.provider),
        });

        await s3.send(
          new PutObjectCommand({
            Bucket: options.s3Bucket,
            Key: payload.assetKey,
            Body: generated.glbBuffer,
            ContentType: 'model/gltf-binary',
          }),
        );

        if (options.prisma) {
          await options.prisma.asset
            .update({
              where: { id: payload.assetId },
              data: { sizeBytes: generated.glbBuffer.byteLength, status: 'READY' },
            })
            .catch(() => {});
        }

        await setJobProgress(payload.jobId, 100, 'ready', generated.source);
        await updateJobRecord(payload.jobId, { status: 'READY', error: null });
      } catch (err) {
        const rawMsg = err instanceof Error ? err.message : 'Gen3D generation failed';
        const safeMsg = rawMsg.replace(/Bearer\s+\S+|Key\s+\S+/gi, 'Bearer [REDACTED]').slice(0, 300);
        await setJobProgress(payload.jobId, 100, 'failed', payload.provider);
        await updateJobRecord(payload.jobId, { status: 'FAILED', error: safeMsg });
        throw new Error(safeMsg);
      }
    },
    { connection },
  );

  return {
    worker,
    close: async () => {
      await worker.close();
      await pubRedis.quit().catch(() => {});
      await connection.quit().catch(() => {});
    },
  };
}
