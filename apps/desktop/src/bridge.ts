export interface LocalToolsStatus {
  desktopRuntime: boolean;
  blenderInstalled: boolean;
  blenderVersion: string | null;
  ffmpegInstalled: boolean;
  ollamaReachable: boolean;
}

export interface LocalRenderResult {
  ok: boolean;
  outputPath?: string;
  log: string;
}

export interface NovaProjectBundle {
  format: 'nova-studio-v1';
  kind: 'CANVAS_2D' | 'STUDIO_3D';
  name: string;
  exportedAt: string;
  docStateBase64: string;
}

interface TauriInternals {
  invoke: <T>(command: string, args?: Record<string, unknown>) => Promise<T>;
}

function getTauriInternals(): TauriInternals | null {
  const g = globalThis as { __TAURI_INTERNALS__?: TauriInternals };
  if (g.__TAURI_INTERNALS__ && typeof g.__TAURI_INTERNALS__.invoke === 'function') {
    return g.__TAURI_INTERNALS__;
  }
  return null;
}

export function isDesktopRuntime(): boolean {
  return getTauriInternals() !== null;
}

export async function getDefaultProjectsDir(): Promise<string> {
  const tauri = getTauriInternals();
  if (!tauri) return '';
  return tauri.invoke<string>('get_default_projects_dir');
}

export async function detectLocalTools(): Promise<LocalToolsStatus> {
  const tauri = getTauriInternals();
  if (!tauri) {
    return {
      desktopRuntime: false,
      blenderInstalled: false,
      blenderVersion: null,
      ffmpegInstalled: false,
      ollamaReachable: false,
    };
  }
  return tauri.invoke<LocalToolsStatus>('detect_local_tools');
}

export async function listLocalOllamaModels(
  baseUrl = 'http://127.0.0.1:11434',
): Promise<string[]> {
  const tauri = getTauriInternals();
  if (!tauri) return [];
  return tauri.invoke<string[]>('list_ollama_models', { baseUrl });
}

export function serializeNovaBundle(bundle: NovaProjectBundle): string {
  return JSON.stringify(bundle, null, 2);
}

export function parseNovaBundle(raw: string): NovaProjectBundle {
  const parsed = JSON.parse(raw) as Partial<NovaProjectBundle>;
  if (
    parsed.format !== 'nova-studio-v1' ||
    typeof parsed.docStateBase64 !== 'string' ||
    parsed.docStateBase64.length === 0
  ) {
    throw new Error('Invalid .nova project file');
  }
  return {
    format: 'nova-studio-v1',
    kind: parsed.kind === 'CANVAS_2D' ? 'CANVAS_2D' : 'STUDIO_3D',
    name: typeof parsed.name === 'string' && parsed.name.trim() ? parsed.name : 'NOVA Project',
    exportedAt: typeof parsed.exportedAt === 'string' ? parsed.exportedAt : new Date().toISOString(),
    docStateBase64: parsed.docStateBase64,
  };
}

export async function saveNovaProjectFile(
  filePath: string,
  contentBase64: string,
): Promise<{ saved: boolean; bytes: number }> {
  const tauri = getTauriInternals();
  if (!tauri) {
    throw new Error('Local filesystem save requires the NOVA STUDIO Desktop app');
  }
  return tauri.invoke<{ saved: boolean; bytes: number }>('save_nova_project_file', {
    filePath,
    contentBase64,
  });
}

export async function loadNovaProjectFile(filePath: string): Promise<{ contentBase64: string }> {
  const tauri = getTauriInternals();
  if (!tauri) {
    throw new Error('Local filesystem open requires the NOVA STUDIO Desktop app');
  }
  return tauri.invoke<{ contentBase64: string }>('load_nova_project_file', { filePath });
}

export async function runLocalFfmpegMp4(input: {
  framesBase64: string[];
  fps: number;
  frameFormat?: 'png' | 'jpeg';
  audioWavBase64?: string;
  outputPath: string;
}): Promise<LocalRenderResult> {
  const tauri = getTauriInternals();
  if (!tauri) {
    return {
      ok: false,
      log: 'Native local FFmpeg MP4 rendering requires NOVA STUDIO Desktop.',
    };
  }
  return tauri.invoke<LocalRenderResult>('run_local_ffmpeg_mp4', {
    framesBase64: input.framesBase64,
    fps: input.fps,
    frameFormat: input.frameFormat ?? 'jpeg',
    audioWavBase64: input.audioWavBase64 ?? null,
    outputPath: input.outputPath,
  });
}

export async function runLocalBlenderRender(
  script: string,
  outputPath: string,
): Promise<LocalRenderResult> {
  const tauri = getTauriInternals();
  if (!tauri) {
    return {
      ok: false,
      log: 'Native local GPU Blender rendering requires NOVA STUDIO Desktop.',
    };
  }
  return tauri.invoke<LocalRenderResult>('run_local_blender_render', { script, outputPath });
}
