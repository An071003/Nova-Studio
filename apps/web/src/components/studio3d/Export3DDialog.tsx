'use client';

import { useEffect, useState } from 'react';
import { Box, Cpu, Download, Film, Image as ImageIcon, Layers } from 'lucide-react';
import type { Bridge2DFramesResponse, Scene3DEnvironment } from '@nova/shared';
import { Button, Dialog, useToast } from '@nova/ui';
import type { ThreeSceneRenderer } from '@nova/editor-three';
import { apiClient } from '../../lib/api';
import {
  detectDesktopTools,
  runDesktopLocalFfmpegMp4,
  type DesktopLocalToolsStatus,
} from '../../lib/desktop-bridge';

export interface Export3DDialogProps {
  open: boolean;
  onClose: () => void;
  projectId: string;
  projectName: string;
  environment: Scene3DEnvironment;
  renderer: ThreeSceneRenderer | null;
}

export function Export3DDialog({
  open,
  onClose,
  projectId,
  projectName,
  environment,
  renderer,
}: Export3DDialogProps) {
  const { pushToast } = useToast();
  const [rendering, setRendering] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const [statusNote, setStatusNote] = useState<string | null>(null);
  const [bridge2D, setBridge2D] = useState<Bridge2DFramesResponse['projects']>([]);
  const [target2DProjectId, setTarget2DProjectId] = useState('');
  const [sendingTo2D, setSendingTo2D] = useState(false);
  const [desktopTools, setDesktopTools] = useState<DesktopLocalToolsStatus | null>(null);

  useEffect(() => {
    if (!open) return;
    void detectDesktopTools().then(setDesktopTools);
    void apiClient
      .listBridge2DFrames(projectId)
      .then((res) => {
        setBridge2D(res.projects);
        if (res.projects[0]) {
          setTarget2DProjectId(res.projects[0].projectId);
        }
      })
      .catch(() => {});
  }, [open, projectId]);

  const handleRenderTimelineMp4 = async () => {
    if (!renderer || rendering) return;
    setRendering(true);
    setVideoUrl(null);
    setStatusNote('Capturing timeline frames…');
    try {
      const frames = await renderer.captureTimelineFrames({
        step: 1,
        maxFrames: Math.min(240, Math.max(15, environment.durationFrames)),
        width: 1280,
        height: 720,
        format: 'jpeg',
        onProgress: (done, total) => setProgress({ done, total }),
      });
      setStatusNote(`Encoding ${frames.length} frames + audio with FFmpeg…`);
      const audioInputs = (environment.audioTracks ?? [])
        .filter((t) => !t.muted)
        .map((t) => ({
          assetId: t.assetId,
          startFrame: t.startFrame,
          volume: t.volume,
          proceduralImpactFrames: t.proceduralImpactFrames,
        }));

      const job = await apiClient.render3DVideo(projectId, {
        mode: 'fast-mp4',
        engine: 'BLENDER_EEVEE_NEXT',
        width: 1280,
        height: 720,
        fps: environment.fps,
        samples: 32,
        framesBase64: frames,
        frameFormat: 'jpeg',
        audioTracks: audioInputs,
      });

      for (let i = 0; i < 90; i += 1) {
        const st = await apiClient.getRender3DJob(job.jobId);
        if (st.status === 'READY' && st.url) {
          setVideoUrl(st.url);
          setStatusNote('MP4 ready for preview & download!');
          pushToast({ title: 'MP4 video rendered successfully', tone: 'success' });
          return;
        }
        if (st.status === 'FAILED') {
          throw new Error(st.error ?? 'Render worker failed');
        }
        await new Promise((r) => setTimeout(r, 1000));
      }
      setStatusNote('Render queued in background worker (check back shortly).');
    } catch (err) {
      setStatusNote(err instanceof Error ? err.message : 'MP4 render failed');
      pushToast({
        title: 'MP4 render failed',
        description: err instanceof Error ? err.message : 'Unable to render MP4',
        tone: 'danger',
      });
    } finally {
      setRendering(false);
    }
  };

  const handleExportGlb = async () => {
    if (!renderer) return;
    try {
      const buffer = await renderer.exportSceneToGlb();
      const blob = new Blob([buffer], { type: 'model/gltf-binary' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${projectName.replace(/[^a-z0-9-_]+/gi, '_').toLowerCase() || 'nova_scene'}.glb`;
      a.click();
      URL.revokeObjectURL(url);
      pushToast({ title: 'Exported binary .GLB model', tone: 'success' });
    } catch (err) {
      pushToast({
        title: '.GLB export failed',
        description: err instanceof Error ? err.message : 'Unable to export GLB',
        tone: 'danger',
      });
    }
  };

  const handleExportBlenderPy = async () => {
    try {
      const { script } = await apiClient.getBlenderScript(projectId);
      const blob = new Blob([script], { type: 'text/x-python' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${projectName.replace(/[^a-z0-9-_]+/gi, '_').toLowerCase() || 'nova_scene'}_cycles.py`;
      a.click();
      URL.revokeObjectURL(url);
      pushToast({ title: 'Exported Blender Cycles script (.py)', tone: 'success' });
    } catch (err) {
      pushToast({
        title: 'Blender export failed',
        description: err instanceof Error ? err.message : 'Export error',
        tone: 'danger',
      });
    }
  };

  const handleDownloadTransparentPng = () => {
    const dataUrl = renderer?.captureTransparentPngDataURL();
    if (!dataUrl) return;
    const a = document.createElement('a');
    a.href = dataUrl;
    a.download = `${projectName.replace(/[^a-z0-9-_]+/gi, '_').toLowerCase() || 'nova_3d'}.png`;
    a.click();
    pushToast({ title: 'Saved transparent 3D PNG snapshot', tone: 'success' });
  };

  const handleSendSnapshotTo2D = async () => {
    if (!renderer || !target2DProjectId || sendingTo2D) return;
    const dataUrl = renderer.captureTransparentPngDataURL();
    if (!dataUrl) return;
    setSendingTo2D(true);
    try {
      await apiClient.send3DSnapshotTo2D(projectId, {
        targetProjectId: target2DProjectId,
        name: `${projectName} (3D)`,
        imageBase64: dataUrl,
      });
      pushToast({
        title: 'Sent transparent 3D snapshot to 2D Canvas',
        description: 'Open your 2D project to position and composite the layer.',
        tone: 'success',
      });
    } catch (err) {
      pushToast({
        title: 'Bridge to 2D failed',
        description: err instanceof Error ? err.message : 'Unable to insert layer',
        tone: 'danger',
      });
    } finally {
      setSendingTo2D(false);
    }
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Export 3D Studio & Cinema Render"
      description="Render full timeline MP4 with audio, export standard .GLB / Blender Cycles .py, or drop a transparent 3D render into any 2D Canvas."
    >
      <div className="space-y-4 text-[12px]">
        {/* Full Timeline MP4 Render */}
        <div className="p-3 rounded-[var(--radius-control)] border border-[var(--border)] bg-[var(--bg-app)] space-y-2">
          <div className="flex items-center justify-between gap-2">
            <div>
              <p className="font-semibold text-[var(--text-primary)] m-0">
                Fast MP4 (Full Timeline + Audio)
              </p>
              <p className="text-[11px] text-[var(--text-secondary)] m-0">
                1280×720 · {environment.fps} FPS · {environment.durationFrames} frames
              </p>
            </div>
            <Button
              size="sm"
              variant="primary"
              loading={rendering}
              onClick={() => void handleRenderTimelineMp4()}
            >
              <Film className="w-3.5 h-3.5 mr-1" aria-hidden="true" />
              Render MP4
            </Button>
          </div>

          {progress && rendering ? (
            <div className="w-full h-1.5 rounded bg-[var(--bg-panel)] overflow-hidden">
              <div
                className="h-full bg-[var(--accent)] transition-all"
                style={{ width: `${Math.round((progress.done / Math.max(1, progress.total)) * 100)}%` }}
              />
            </div>
          ) : null}

          {statusNote ? (
            <p className="text-[11px] text-[var(--text-secondary)] m-0">{statusNote}</p>
          ) : null}

          {videoUrl ? (
            <div className="space-y-2 pt-1">
              <video src={videoUrl} controls className="w-full rounded border border-[var(--border)]" />
              <a
                href={videoUrl}
                download={`${projectName}.mp4`}
                className="inline-flex items-center gap-1.5 text-[11px] text-[var(--accent-2)] hover:underline"
              >
                <Download className="w-3.5 h-3.5" aria-hidden="true" />
                Download MP4 Video
              </a>
            </div>
          ) : null}
        </div>

        {/* Desktop Tauri Local FFmpeg Offline Render */}
        {desktopTools?.desktopRuntime ? (
          <div className="p-2.5 rounded-[var(--radius-control)] border border-[var(--border)] bg-[var(--bg-app)] flex items-center justify-between gap-2">
            <div className="text-[11px] text-[var(--text-secondary)] flex items-center gap-1.5">
              <Cpu className="w-3.5 h-3.5 text-[var(--accent)]" aria-hidden="true" />
              <span>
                Rust Desktop · FFmpeg:{desktopTools.ffmpegInstalled ? 'OK' : 'Off'} · Blender:
                {desktopTools.blenderInstalled ? 'OK' : 'Off'}
              </span>
            </div>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => {
                if (!renderer) return;
                void (async () => {
                  const frames = await renderer.captureTimelineFrames({
                    maxFrames: 48,
                    format: 'jpeg',
                  });
                  const res = await runDesktopLocalFfmpegMp4({
                    framesBase64: frames,
                    fps: environment.fps,
                    frameFormat: 'jpeg',
                    projectName,
                  });
                  pushToast({
                    title: res.ok ? `Saved local MP4: ${res.outputPath}` : 'Local FFmpeg failed',
                    description: res.ok ? undefined : res.log,
                    tone: res.ok ? 'success' : 'danger',
                  });
                })();
              }}
            >
              Offline MP4
            </Button>
          </div>
        ) : null}

        {/* Standard 3D & Blender Exports */}
        <div className="grid grid-cols-3 gap-2">
          <Button size="sm" variant="secondary" onClick={() => void handleExportGlb()}>
            <Box className="w-3.5 h-3.5 mr-1" aria-hidden="true" />
            Export .GLB
          </Button>
          <Button size="sm" variant="secondary" onClick={() => void handleExportBlenderPy()}>
            <Download className="w-3.5 h-3.5 mr-1" aria-hidden="true" />
            Blender .py
          </Button>
          <Button size="sm" variant="secondary" onClick={handleDownloadTransparentPng}>
            <ImageIcon className="w-3.5 h-3.5 mr-1" aria-hidden="true" />
            Alpha PNG
          </Button>
        </div>

        {/* 3D -> 2D Bridge */}
        <div className="p-3 rounded-[var(--radius-control)] border border-[var(--border)] bg-[var(--bg-app)] space-y-2">
          <p className="font-semibold text-[var(--text-primary)] m-0 flex items-center gap-1.5">
            <Layers className="w-3.5 h-3.5 text-[var(--accent-2)]" aria-hidden="true" />
            Send Transparent 3D Render to 2D Canvas
          </p>
          {bridge2D.length > 0 ? (
            <div className="flex items-center gap-2">
              <select
                value={target2DProjectId}
                onChange={(e) => setTarget2DProjectId(e.target.value)}
                className="flex-1 h-8 rounded border border-[var(--border)] bg-[var(--bg-panel)] px-2 text-[11px]"
              >
                {bridge2D.map((p) => (
                  <option key={p.projectId} value={p.projectId}>
                    {p.projectName}
                  </option>
                ))}
              </select>
              <Button
                size="sm"
                variant="primary"
                loading={sendingTo2D}
                onClick={() => void handleSendSnapshotTo2D()}
              >
                Insert in 2D
              </Button>
            </div>
          ) : (
            <p className="text-[11px] text-[var(--text-secondary)] m-0">
              Create a 2D project in this workspace to drop 3D renders straight into your 2D layers.
            </p>
          )}
        </div>
      </div>
    </Dialog>
  );
}
