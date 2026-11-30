import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  detectLocalTools,
  getDefaultProjectsDir,
  isDesktopRuntime,
  listLocalOllamaModels,
  parseNovaBundle,
  runLocalBlenderRender,
  runLocalFfmpegMp4,
  saveNovaProjectFile,
  serializeNovaBundle,
} from './bridge.js';

describe('NOVA STUDIO Desktop Tauri bridge', () => {
  afterEach(() => {
    delete (globalThis as Record<string, unknown>).__TAURI_INTERNALS__;
  });

  it('returns safe browser fallbacks when not running in Tauri', async () => {
    expect(isDesktopRuntime()).toBe(false);
    expect(await getDefaultProjectsDir()).toBe('');
    const status = await detectLocalTools();
    expect(status).toEqual({
      desktopRuntime: false,
      blenderInstalled: false,
      blenderVersion: null,
      ffmpegInstalled: false,
      ollamaReachable: false,
    });
    expect(await listLocalOllamaModels()).toEqual([]);
    const render = await runLocalBlenderRender('import bpy', 'out.mp4');
    expect(render.ok).toBe(false);
    const localMp4 = await runLocalFfmpegMp4({
      framesBase64: ['AQ=='],
      fps: 24,
      outputPath: 'out.mp4',
    });
    expect(localMp4.ok).toBe(false);
    await expect(saveNovaProjectFile('scene.nova', 'AQID')).rejects.toThrow(
      'NOVA STUDIO Desktop',
    );
  });

  it('serializes and parses offline .nova project bundles cleanly', () => {
    const raw = serializeNovaBundle({
      format: 'nova-studio-v1',
      kind: 'STUDIO_3D',
      name: 'Tran Quoc Tuan',
      exportedAt: '2026-11-29T00:00:00.000Z',
      docStateBase64: 'AQIDBA==',
    });
    const parsed = parseNovaBundle(raw);
    expect(parsed.kind).toBe('STUDIO_3D');
    expect(parsed.name).toBe('Tran Quoc Tuan');
    expect(parsed.docStateBase64).toBe('AQIDBA==');
    expect(() => parseNovaBundle('{}')).toThrow('Invalid .nova project file');
  });

  it('dispatches typed IPC commands when Tauri runtime is active', async () => {
    const invoke = vi.fn(async (cmd: string) => {
      if (cmd === 'get_default_projects_dir') return 'C:/Users/ADMIN/Documents/NOVA Studio';
      if (cmd === 'detect_local_tools') {
        return {
          desktopRuntime: true,
          blenderInstalled: true,
          blenderVersion: 'Blender 4.2.0',
          ffmpegInstalled: true,
          ollamaReachable: true,
        };
      }
      if (cmd === 'list_ollama_models') return ['qwen2.5:14b', 'llama3.2'];
      if (cmd === 'run_local_ffmpeg_mp4') {
        return { ok: true, outputPath: 'C:/renders/tqt.mp4', log: 'Encoded 48 frames' };
      }
      return { ok: true, outputPath: 'C:/renders/out.mp4', log: 'Rendered 150 frames' };
    });

    (globalThis as Record<string, unknown>).__TAURI_INTERNALS__ = { invoke };

    expect(isDesktopRuntime()).toBe(true);
    expect(await getDefaultProjectsDir()).toContain('NOVA Studio');
    const tools = await detectLocalTools();
    expect(tools.blenderInstalled).toBe(true);
    expect(tools.ffmpegInstalled).toBe(true);

    const models = await listLocalOllamaModels();
    expect(models).toEqual(['qwen2.5:14b', 'llama3.2']);

    const mp4Res = await runLocalFfmpegMp4({
      framesBase64: ['AQ=='],
      fps: 24,
      outputPath: 'C:/renders/tqt.mp4',
    });
    expect(mp4Res.ok).toBe(true);

    const render = await runLocalBlenderRender('import bpy', 'C:/renders/out.mp4');
    expect(render.ok).toBe(true);
    expect(invoke).toHaveBeenCalledTimes(5);
  });
});
