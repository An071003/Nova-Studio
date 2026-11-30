export interface DesktopLocalToolsStatus {
  desktopRuntime: boolean;
  blenderInstalled: boolean;
  blenderVersion: string | null;
  ffmpegInstalled: boolean;
  ollamaReachable: boolean;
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

function getTauri(): TauriInternals | null {
  if (typeof globalThis === 'undefined') return null;
  const g = globalThis as { __TAURI_INTERNALS__?: TauriInternals };
  return g.__TAURI_INTERNALS__ && typeof g.__TAURI_INTERNALS__.invoke === 'function'
    ? g.__TAURI_INTERNALS__
    : null;
}

export function isDesktopRuntime(): boolean {
  return getTauri() !== null;
}

export async function detectDesktopTools(): Promise<DesktopLocalToolsStatus> {
  const tauri = getTauri();
  if (!tauri) {
    return {
      desktopRuntime: false,
      blenderInstalled: false,
      blenderVersion: null,
      ffmpegInstalled: false,
      ollamaReachable: false,
    };
  }
  return tauri.invoke<DesktopLocalToolsStatus>('detect_local_tools');
}

export async function detectLocalOllamaModels(
  baseUrl = 'http://127.0.0.1:11434',
): Promise<string[]> {
  const tauri = getTauri();
  if (tauri) {
    return tauri.invoke<string[]>('list_ollama_models', { baseUrl }).catch(() => []);
  }
  try {
    const clean = baseUrl.replace(/\/v1\/?$/, '').replace(/\/+$/, '');
    const res = await fetch(`${clean}/api/tags`);
    if (!res.ok) return [];
    const data = (await res.json()) as { models?: Array<{ name?: string }> };
    return (data.models ?? []).map((m) => m.name).filter((n): n is string => Boolean(n));
  } catch {
    return [];
  }
}

export async function saveNovaOfflineBundle(bundle: NovaProjectBundle): Promise<string> {
  const json = JSON.stringify(bundle, null, 2);
  const safeName =
    bundle.name.replace(/[^a-z0-9-_]+/gi, '_').toLowerCase() || 'nova_project';
  const tauri = getTauri();
  if (tauri) {
    const dir = await tauri.invoke<string>('get_default_projects_dir');
    const filePath = `${dir.replace(/[\\/]+$/, '')}/${safeName}.nova`;
    const utf8 = new TextEncoder().encode(json);
    let bin = '';
    for (let i = 0; i < utf8.length; i += 1) {
      bin += String.fromCharCode(utf8[i]!);
    }
    const b64 = btoa(bin);
    await tauri.invoke('save_nova_project_file', { filePath, contentBase64: b64 });
    return filePath;
  }

  const blob = new Blob([json], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${safeName}.nova`;
  a.click();
  URL.revokeObjectURL(url);
  return `${safeName}.nova`;
}

export function parseNovaOfflineBundle(rawText: string): NovaProjectBundle {
  const parsed = JSON.parse(rawText) as Partial<NovaProjectBundle>;
  if (
    parsed.format !== 'nova-studio-v1' ||
    typeof parsed.docStateBase64 !== 'string' ||
    !parsed.docStateBase64
  ) {
    throw new Error('Invalid .nova project file');
  }
  return {
    format: 'nova-studio-v1',
    kind: parsed.kind === 'CANVAS_2D' ? 'CANVAS_2D' : 'STUDIO_3D',
    name: typeof parsed.name === 'string' && parsed.name ? parsed.name : 'NOVA Project',
    exportedAt: parsed.exportedAt ?? new Date().toISOString(),
    docStateBase64: parsed.docStateBase64,
  };
}

export async function runDesktopLocalFfmpegMp4(input: {
  framesBase64: string[];
  fps: number;
  frameFormat: 'png' | 'jpeg';
  projectName: string;
}): Promise<{ ok: boolean; outputPath?: string; log: string }> {
  const tauri = getTauri();
  if (!tauri) return { ok: false, log: 'Requires NOVA Desktop' };
  const dir = await tauri.invoke<string>('get_default_projects_dir');
  const safeName =
    input.projectName.replace(/[^a-z0-9-_]+/gi, '_').toLowerCase() || 'nova_render';
  const outputPath = `${dir.replace(/[\\/]+$/, '')}/${safeName}.mp4`;
  return tauri.invoke('run_local_ffmpeg_mp4', {
    framesBase64: input.framesBase64,
    fps: input.fps,
    frameFormat: input.frameFormat,
    audioWavBase64: null,
    outputPath,
  });
}
