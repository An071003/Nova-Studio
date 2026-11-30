'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Cpu,
  Download,
  Focus,
  Image as ImageIcon,
  KeyRound,
  RefreshCw,
  Sparkles,
  Upload,
  Wand2,
} from 'lucide-react';
import type {
  Bridge2DFramesResponse,
  Gen3DJobResponse,
  Gen3DMode,
  Gen3DProvider,
  Gen3DProvidersStatus,
  Gen3DQuality,
  Gen3DStyle,
} from '@nova/shared';
import { Badge, Button, useToast } from '@nova/ui';
import { apiClient } from '../../lib/api';

export interface Gen3DHistoryEntry {
  jobId: string;
  name: string;
  provider: Gen3DProvider;
  mode: Gen3DMode;
  status: Gen3DJobResponse['status'];
  nodeId?: string;
  glbUrl?: string;
}

export interface Gen3DStudioPanelProps {
  projectId: string;
  readOnly: boolean;
  bridgeProjects: Bridge2DFramesResponse['projects'];
  onModelReady: (nodeId?: string) => void;
  onFocusNode: (nodeId: string) => void;
}

const STYLE_OPTIONS: Array<{ value: Gen3DStyle; label: string }> = [
  { value: 'realistic', label: 'Realistic PBR' },
  { value: 'sculpture', label: 'Sculpture' },
  { value: 'stylized', label: 'Stylized' },
  { value: 'game-asset', label: 'Game Asset' },
];

export function Gen3DStudioPanel({
  projectId,
  readOnly,
  bridgeProjects,
  onModelReady,
  onFocusNode,
}: Gen3DStudioPanelProps) {
  const { pushToast } = useToast();
  const imgInputRef = useRef<HTMLInputElement>(null);

  const [mode, setMode] = useState<Gen3DMode>('text-to-3d');
  const [provider, setProvider] = useState<Gen3DProvider>('local-http');
  const [prompt, setPrompt] = useState('');
  const [style, setStyle] = useState<Gen3DStyle>('sculpture');
  const [quality, setQuality] = useState<Gen3DQuality>('high');
  const [pbr, setPbr] = useState(true);
  const [apiKey, setApiKey] = useState('');
  const [localUrl, setLocalUrl] = useState('http://127.0.0.1:8090');
  const [imageBase64, setImageBase64] = useState<string | null>(null);
  const [imageLabel, setImageLabel] = useState('');

  const [statusMap, setStatusMap] = useState<Gen3DProvidersStatus | null>(null);
  const [probingProviders, setProbingProviders] = useState(false);

  const [activeJob, setActiveJob] = useState<Gen3DJobResponse | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [history, setHistory] = useState<Gen3DHistoryEntry[]>([]);

  const loadProviderStatus = useCallback(async () => {
    setProbingProviders(true);
    try {
      const res = await apiClient.getGen3DProviders();
      setStatusMap(res);
      if (res.localGen3dUrl) {
        setLocalUrl(res.localGen3dUrl);
      }
      if (!res.localGen3dOnline) {
        if (res.tripo3dConfigured) setProvider('tripo3d');
        else if (res.falConfigured) setProvider('fal-hunyuan');
        else if (res.meshyConfigured) setProvider('meshy');
        else setProvider('procedural');
      }
    } catch {
      // Ignore transient status fetch failure
    } finally {
      setProbingProviders(false);
    }
  }, []);

  useEffect(() => {
    void loadProviderStatus();
  }, [loadProviderStatus]);

  // Poll active PENDING / PROCESSING Gen3D job until READY or FAILED
  useEffect(() => {
    if (!activeJob || (activeJob.status !== 'PENDING' && activeJob.status !== 'PROCESSING')) {
      return;
    }
    let cancelled = false;
    const timer = window.setInterval(() => {
      void apiClient
        .getGen3DJob(activeJob.jobId)
        .then((next) => {
          if (cancelled) return;
          setActiveJob(next);
          if (next.status === 'READY' || next.status === 'FAILED') {
            window.clearInterval(timer);
            setHistory((prev) =>
              prev.map((h) =>
                h.jobId === next.jobId
                  ? { ...h, status: next.status, glbUrl: next.glbUrl, nodeId: next.nodeId ?? h.nodeId }
                  : h,
              ),
            );
            if (next.status === 'READY') {
              onModelReady(next.nodeId);
              pushToast({
                title: '3D Mesh Ready in Viewport',
                description: next.provider
                  ? `Generated via ${next.provider} and hot-reloaded.`
                  : 'GLB model loaded cleanly.',
                tone: 'success',
              });
            } else {
              pushToast({
                title: 'AI 3D Generation Failed',
                description: next.error || 'Provider returned an error.',
                tone: 'danger',
              });
            }
          }
        })
        .catch(() => {});
    }, 1200);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [activeJob, onModelReady, pushToast]);

  const handleImageFile = async (file: File) => {
    const reader = new FileReader();
    const dataUrl = await new Promise<string>((resolve, reject) => {
      reader.onload = () => resolve(String(reader.result ?? ''));
      reader.onerror = () => reject(new Error('Failed to read image'));
      reader.readAsDataURL(file);
    });
    setImageBase64(dataUrl);
    setImageLabel(file.name);
    setMode('image-to-3d');
  };

  const handleUse2DFrame = async () => {
    const withFrame = bridgeProjects.find((p) => p.frames.length > 0);
    const frame = withFrame?.frames[0];
    if (!withFrame || !frame) {
      pushToast({ title: 'No 2D Canvas Frame in workspace', tone: 'info' });
      return;
    }
    try {
      const dataUrl = await apiClient.fetchBridge2DFrameTextureDataUrl(
        withFrame.projectId,
        frame.id,
      );
      setImageBase64(dataUrl);
      setImageLabel(`${withFrame.projectName} · ${frame.name}`);
      setMode('image-to-3d');
      pushToast({ title: 'Loaded 2D Frame reference image', tone: 'success' });
    } catch (err) {
      pushToast({
        title: 'Failed to load 2D Frame',
        description: err instanceof Error ? err.message : 'Bridge error',
        tone: 'danger',
      });
    }
  };

  const handleSubmit = async () => {
    if (readOnly || submitting) return;
    if (mode === 'text-to-3d' && !prompt.trim()) {
      pushToast({ title: 'Enter a 3D prompt first', tone: 'info' });
      return;
    }
    if (mode === 'image-to-3d' && !imageBase64) {
      pushToast({ title: 'Upload or pick a reference image first', tone: 'info' });
      return;
    }

    setSubmitting(true);
    try {
      const label =
        prompt.trim().slice(0, 40) ||
        imageLabel.slice(0, 40) ||
        'AI Generated 3D Mesh';
      const job = await apiClient.generate3DModel(projectId, {
        prompt: prompt.trim() || `3D reconstruction from ${imageLabel || 'reference image'}`,
        mode,
        provider,
        style,
        quality,
        pbr,
        ...(mode === 'image-to-3d' && imageBase64 ? { imageBase64 } : {}),
        ...(apiKey.trim() && provider !== 'local-http' && provider !== 'procedural'
          ? { apiKey: apiKey.trim() }
          : {}),
        ...(provider === 'local-http' && localUrl.trim() ? { baseUrl: localUrl.trim() } : {}),
        position: [0, 0, 0],
        scale: [1, 1, 1],
      });
      setActiveJob(job);
      setHistory((prev) => [
        {
          jobId: job.jobId,
          name: label,
          provider,
          mode,
          status: job.status,
          nodeId: job.nodeId,
          glbUrl: job.glbUrl,
        },
        ...prev.slice(0, 7),
      ]);
      pushToast({
        title: 'AI 3D Job Submitted',
        description: `Sculpting "${label}" via ${provider}…`,
        tone: 'info',
      });
    } catch (err) {
      pushToast({
        title: 'Failed to start 3D generation',
        description: err instanceof Error ? err.message : 'Request rejected',
        tone: 'danger',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const cloudProvider = provider === 'tripo3d' || provider === 'fal-hunyuan' || provider === 'meshy';
  const serverKeyConfigured =
    (provider === 'tripo3d' && statusMap?.tripo3dConfigured) ||
    (provider === 'fal-hunyuan' && statusMap?.falConfigured) ||
    (provider === 'meshy' && statusMap?.meshyConfigured);
  const firstFrameAvailable = bridgeProjects.some((p) => p.frames.length > 0);
  const isJobRunning =
    activeJob?.status === 'PENDING' || activeJob?.status === 'PROCESSING';

  return (
    <div className="flex-1 min-h-0 overflow-y-auto p-3 space-y-3 text-[12px]">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <Sparkles className="w-3.5 h-3.5 text-[var(--accent-2)]" aria-hidden="true" />
          <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-primary)]">
            AI 3D Neural Studio
          </span>
        </div>
        <button
          type="button"
          onClick={() => void loadProviderStatus()}
          className="text-[10px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] flex items-center gap-1 cursor-pointer"
          title="Refresh local GPU & cloud status"
        >
          <RefreshCw className={`w-3 h-3 ${probingProviders ? 'animate-spin' : ''}`} />
          Status
        </button>
      </div>

      {/* Mode Switcher: Text-to-3D vs Image-to-3D */}
      <div className="grid grid-cols-2 gap-1 p-1 rounded-lg bg-[var(--bg-app)] border border-[var(--border)]">
        <button
          type="button"
          onClick={() => setMode('text-to-3d')}
          className={`h-7 rounded text-[11px] font-medium flex items-center justify-center gap-1 cursor-pointer transition-colors ${
            mode === 'text-to-3d'
              ? 'bg-[var(--accent)] text-white'
              : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
          }`}
        >
          <Wand2 className="w-3 h-3" aria-hidden="true" />
          Text → 3D
        </button>
        <button
          type="button"
          onClick={() => setMode('image-to-3d')}
          className={`h-7 rounded text-[11px] font-medium flex items-center justify-center gap-1 cursor-pointer transition-colors ${
            mode === 'image-to-3d'
              ? 'bg-[var(--accent)] text-white'
              : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
          }`}
        >
          <ImageIcon className="w-3 h-3" aria-hidden="true" />
          Image → 3D
        </button>
      </div>

      {/* Provider Selector + Live Status Badge */}
      <section className="space-y-1.5">
        <div className="flex items-center justify-between">
          <span className="text-[11px] text-[var(--text-secondary)]">3D Engine / Provider</span>
          {statusMap?.localGen3dOnline ? (
            <Badge variant="success">
              <Cpu className="w-2.5 h-2.5 mr-1 inline" />
              {statusMap.localGen3dGpu?.replace('NVIDIA GeForce ', '') || 'Local GPU'}
            </Badge>
          ) : null}
        </div>
        <select
          aria-label="3D AI Provider"
          value={provider}
          onChange={(e) => setProvider(e.target.value as Gen3DProvider)}
          className="w-full h-8 rounded border border-[var(--border)] bg-[var(--bg-app)] px-2 text-[11px]"
        >
          <option value="local-http">
            Local GPU CUDA ({statusMap?.localGen3dOnline ? 'Online · RTX' : 'Offline :8090'})
          </option>
          <option value="tripo3d">
            Tripo3D v2.5 Studio ({statusMap?.tripo3dConfigured ? 'Key Ready' : 'Requires Key'})
          </option>
          <option value="fal-hunyuan">
            Fal.ai Hunyuan3D-2 ({statusMap?.falConfigured ? 'Key Ready' : 'Requires Key'})
          </option>
          <option value="meshy">
            Meshy API v2 ({statusMap?.meshyConfigured ? 'Key Ready' : 'Requires Key'})
          </option>
          <option value="procedural">Built-in Sculpt (Instant Fallback)</option>
        </select>

        {cloudProvider ? (
          <div className="flex items-center gap-1">
            <KeyRound className="w-3.5 h-3.5 text-[var(--text-secondary)] shrink-0" />
            <input
              type="password"
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              placeholder={
                serverKeyConfigured
                  ? 'Using server .env key (optional override)'
                  : `Paste ${provider} API key (never saved)…`
              }
              className="flex-1 min-w-0 h-7 px-2 rounded border border-[var(--border)] bg-[var(--bg-app)] text-[11px]"
            />
          </div>
        ) : null}

        {provider === 'local-http' ? (
          <input
            type="url"
            value={localUrl}
            onChange={(e) => setLocalUrl(e.target.value)}
            placeholder="http://127.0.0.1:8090"
            className="w-full h-7 px-2 rounded border border-[var(--border)] bg-[var(--bg-app)] text-[11px]"
          />
        ) : null}
      </section>

      {/* Image Upload / 2D Canvas Frame Reference (when Image -> 3D) */}
      {mode === 'image-to-3d' ? (
        <section className="space-y-1.5">
          <div
            onClick={() => imgInputRef.current?.click()}
            className="rounded-lg border border-dashed border-[var(--border-strong)] bg-[var(--bg-app)] p-2.5 text-center cursor-pointer hover:border-[var(--accent)] transition-colors"
          >
            {imageBase64 ? (
              <div className="space-y-1.5">
                <img
                  src={imageBase64}
                  alt="Reference for 3D reconstruction"
                  className="mx-auto max-h-32 rounded object-contain bg-black/40"
                />
                <p className="text-[10px] text-[var(--text-secondary)] truncate m-0">
                  {imageLabel} (click to change)
                </p>
              </div>
            ) : (
              <div className="py-3 space-y-1 text-[var(--text-secondary)]">
                <Upload className="w-5 h-5 mx-auto text-[var(--accent-2)]" />
                <p className="text-[11px] m-0">Click to upload PNG / JPG concept art</p>
              </div>
            )}
          </div>
          <input
            ref={imgInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void handleImageFile(f);
              e.target.value = '';
            }}
          />
          {firstFrameAvailable ? (
            <Button size="sm" variant="secondary" className="w-full" onClick={() => void handleUse2DFrame()}>
              <ImageIcon className="w-3.5 h-3.5 mr-1 text-[var(--accent-2)]" />
              Use 2D Canvas Frame
            </Button>
          ) : null}
        </section>
      ) : null}

      {/* Prompt Input */}
      <section className="space-y-1">
        <span className="text-[11px] text-[var(--text-secondary)]">
          {mode === 'image-to-3d' ? 'Prompt Guidance (optional)' : 'Describe 3D Object / Character'}
        </span>
        <textarea
          rows={3}
          disabled={readOnly}
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          placeholder="vd: Tượng Hưng Đạo Vương Trần Quốc Tuấn mặc giáp rồng đồng thau, áo choàng đỏ, chi tiết sắc nét..."
          className="w-full p-2 rounded border border-[var(--border)] bg-[var(--bg-app)] text-[11px] resize-none"
        />
      </section>

      {/* Style, Quality & PBR */}
      <section className="space-y-2 pt-1 border-t border-[var(--border)]">
        <div className="grid grid-cols-2 gap-1">
          {STYLE_OPTIONS.map((opt) => (
            <button
              key={opt.value}
              type="button"
              onClick={() => setStyle(opt.value)}
              className={`h-7 rounded border text-[10px] cursor-pointer ${
                style === opt.value
                  ? 'border-[var(--accent)] bg-[var(--accent)]/15 text-[var(--text-primary)] font-semibold'
                  : 'border-[var(--border)] bg-[var(--bg-app)] text-[var(--text-secondary)]'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>

        <div className="flex items-center justify-between gap-2">
          <select
            aria-label="Mesh Quality"
            value={quality}
            onChange={(e) => setQuality(e.target.value as Gen3DQuality)}
            className="h-7 rounded border border-[var(--border)] bg-[var(--bg-app)] px-2 text-[11px] flex-1"
          >
            <option value="draft">Draft (Fast)</option>
            <option value="standard">Standard Mesh</option>
            <option value="high">High Poly</option>
          </select>
          <label className="flex items-center gap-1.5 text-[11px] text-[var(--text-secondary)] cursor-pointer">
            <input
              type="checkbox"
              checked={pbr}
              onChange={(e) => setPbr(e.target.checked)}
              className="accent-[var(--accent)]"
            />
            PBR Maps
          </label>
        </div>

        <Button
          size="md"
          variant="primary"
          className="w-full"
          disabled={readOnly}
          loading={submitting || isJobRunning}
          onClick={() => void handleSubmit()}
        >
          <Sparkles className="w-3.5 h-3.5 mr-1.5" aria-hidden="true" />
          {isJobRunning
            ? `Sculpting (${activeJob?.progress ?? 15}%)…`
            : 'Generate 3D Model (.glb)'}
        </Button>
      </section>

      {/* Live Progress Card */}
      {activeJob ? (
        <section className="rounded-lg border border-[var(--border)] bg-[var(--bg-app)] p-2.5 space-y-1.5">
          <div className="flex items-center justify-between text-[11px]">
            <span className="font-medium text-[var(--text-primary)] capitalize">
              {activeJob.stage?.replace(/_/g, ' ') || activeJob.status}
            </span>
            <Badge
              variant={
                activeJob.status === 'READY'
                  ? 'success'
                  : activeJob.status === 'FAILED'
                    ? 'danger'
                    : 'accent'
              }
            >
              {activeJob.status} {typeof activeJob.progress === 'number' ? `· ${activeJob.progress}%` : ''}
            </Badge>
          </div>
          <div className="h-1.5 rounded-full bg-white/10 overflow-hidden">
            <div
              className={`h-full transition-all duration-300 ${
                activeJob.status === 'FAILED'
                  ? 'bg-rose-500'
                  : activeJob.status === 'READY'
                    ? 'bg-emerald-400'
                    : 'bg-[var(--accent-2)]'
              }`}
              style={{ width: `${Math.max(8, activeJob.progress ?? 10)}%` }}
            />
          </div>
          {activeJob.error ? (
            <p className="text-[10px] text-rose-400 m-0 break-words">{activeJob.error}</p>
          ) : null}
        </section>
      ) : null}

      {/* Generated History */}
      {history.length > 0 ? (
        <section className="space-y-1.5 pt-2 border-t border-[var(--border)]">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
            Generated Assets
          </span>
          <div className="space-y-1">
            {history.map((item) => (
              <div
                key={item.jobId}
                className="flex items-center justify-between gap-1.5 rounded border border-[var(--border)] bg-[var(--bg-app)] px-2 py-1.5 text-[11px]"
              >
                <div className="min-w-0 flex-1">
                  <div className="truncate font-medium text-[var(--text-primary)] flex items-center gap-1">
                    {item.status === 'READY' ? (
                      <CheckCircle2 className="w-3 h-3 text-emerald-400 shrink-0" />
                    ) : null}
                    <span className="truncate">{item.name}</span>
                  </div>
                  <div className="text-[10px] text-[var(--text-secondary)]">
                    {item.provider} · {item.mode}
                  </div>
                </div>
                {item.nodeId ? (
                  <button
                    type="button"
                    onClick={() => onFocusNode(item.nodeId!)}
                    title="Focus mesh in viewport"
                    className="p-1 rounded hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                  >
                    <Focus className="w-3.5 h-3.5" />
                  </button>
                ) : null}
                {item.glbUrl ? (
                  <a
                    href={item.glbUrl}
                    download={`${item.name.replace(/\s+/g, '_')}.glb`}
                    title="Download PBR .GLB"
                    className="p-1 rounded hover:bg-[var(--bg-hover)] text-[var(--accent-2)]"
                  >
                    <Download className="w-3.5 h-3.5" />
                  </a>
                ) : null}
              </div>
            ))}
          </div>
        </section>
      ) : null}
    </div>
  );
}
