'use client';

import { Film, Music, Pause, Play, Plus, SkipBack, Trash2, Video, Volume2, VolumeX } from 'lucide-react';
import type {
  AudioTrack,
  CameraCut,
  KeyframeEasing,
  Scene3DEnvironment,
  Scene3DNode,
} from '@nova/shared';
import { Button } from '@nova/ui';

export interface Timeline3DPanelProps {
  nodes: readonly Scene3DNode[];
  selectedId: string | null;
  environment: Scene3DEnvironment;
  currentFrame: number;
  isPlaying: boolean;
  readOnly: boolean;
  keyframeEasing: KeyframeEasing;
  lastBakedCollisions: readonly number[];
  onKeyframeEasingChange: (easing: KeyframeEasing) => void;
  onSelectNode: (id: string) => void;
  onFrameChange: (frame: number) => void;
  onTogglePlay: () => void;
  onAddKeyframe: () => void;
  onUpdateEnvironment: (patch: Partial<Scene3DEnvironment>) => void;
  onAddCameraCut: (cameraNodeId: string) => void;
  onDeleteCameraCut: (cutId: string) => void;
  onAddImpactAudioTrack: () => void;
  onUploadAudioFile: (file: File) => void;
  onToggleAudioMute: (trackId: string) => void;
  onDeleteAudioTrack: (trackId: string) => void;
}

export function Timeline3DPanel({
  nodes,
  selectedId,
  environment,
  currentFrame,
  isPlaying,
  readOnly,
  keyframeEasing,
  lastBakedCollisions,
  onKeyframeEasingChange,
  onSelectNode,
  onFrameChange,
  onTogglePlay,
  onAddKeyframe,
  onUpdateEnvironment,
  onAddCameraCut,
  onDeleteCameraCut,
  onAddImpactAudioTrack,
  onUploadAudioFile,
  onToggleAudioMute,
  onDeleteAudioTrack,
}: Timeline3DPanelProps) {
  const durationSeconds = (environment.durationFrames / environment.fps).toFixed(1);
  const cameras = nodes.filter((n) => n.type === 'camera' && n.visible);
  const cameraCuts: CameraCut[] = environment.cameraCuts ?? [];
  const audioTracks: AudioTrack[] = environment.audioTracks ?? [];

  return (
    <section
      aria-label="3D Film & Animation Timeline"
      className="h-52 shrink-0 border-t border-[var(--border)] bg-[var(--bg-panel)] flex flex-col select-none"
    >
      {/* Controls Bar */}
      <div className="h-9 px-3 border-b border-[var(--border)] flex items-center justify-between gap-2 overflow-x-auto">
        <div className="flex items-center gap-1.5 shrink-0">
          <Film className="w-3.5 h-3.5 text-[var(--accent)]" aria-hidden="true" />
          <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
            Timeline
          </span>
          <Button
            size="sm"
            variant="secondary"
            aria-label="Jump to frame 0"
            onClick={() => onFrameChange(0)}
          >
            <SkipBack className="w-3 h-3" aria-hidden="true" />
          </Button>
          <Button
            size="sm"
            variant={isPlaying ? 'primary' : 'secondary'}
            aria-label={isPlaying ? 'Pause playback' : 'Play animation'}
            onClick={onTogglePlay}
          >
            {isPlaying ? (
              <Pause className="w-3 h-3 mr-1" aria-hidden="true" />
            ) : (
              <Play className="w-3 h-3 mr-1" aria-hidden="true" />
            )}
            {isPlaying ? 'Pause' : 'Play'}
          </Button>
          {!readOnly ? (
            <>
              <Button
                size="sm"
                variant="secondary"
                disabled={!selectedId}
                onClick={onAddKeyframe}
                title="Record current Transform as Keyframe (K)"
              >
                <Plus className="w-3 h-3 mr-1" aria-hidden="true" />
                Keyframe
              </Button>
              <select
                aria-label="Keyframe interpolation curve"
                value={keyframeEasing}
                onChange={(e) => onKeyframeEasingChange(e.target.value as KeyframeEasing)}
                className="h-6 rounded border border-[var(--border)] bg-[var(--bg-app)] px-1.5 text-[11px] text-[var(--text-primary)]"
                title="Keyframe Curve Easing"
              >
                <option value="linear">Linear</option>
                <option value="easeIn">Ease In</option>
                <option value="easeOut">Ease Out</option>
                <option value="easeInOut">Ease In-Out</option>
                <option value="bezier">Cinematic Bezier</option>
              </select>
              {cameras.length > 0 ? (
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => onAddCameraCut(cameras[0]!.id)}
                  title="Insert Camera Cut at current frame"
                >
                  <Video className="w-3 h-3 mr-1 text-amber-400" aria-hidden="true" />
                  + Cut
                </Button>
              ) : null}
              <Button
                size="sm"
                variant="secondary"
                onClick={onAddImpactAudioTrack}
                title={
                  lastBakedCollisions.length > 0
                    ? `Generate Impact SFX at ${lastBakedCollisions.length} baked collision frame(s)`
                    : 'Generate Impact SFX track (bake physics first for exact collision hits)'
                }
              >
                <Music className="w-3 h-3 mr-1 text-[var(--accent-2)]" aria-hidden="true" />
                + SFX
              </Button>
              <label className="h-6 px-2 rounded border border-[var(--border)] bg-[var(--bg-app)] hover:border-[var(--accent)] text-[11px] inline-flex items-center gap-1 cursor-pointer">
                <span>+ Audio</span>
                <input
                  type="file"
                  accept=".mp3,.wav,.ogg,.m4a,audio/mpeg,audio/wav,audio/ogg,audio/mp4"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) onUploadAudioFile(f);
                    e.target.value = '';
                  }}
                />
              </label>
            </>
          ) : null}
        </div>

        <div className="flex items-center gap-3 text-[11px] text-[var(--text-secondary)] shrink-0">
          <span className="font-mono text-[var(--text-primary)]">
            Frame {currentFrame} / {environment.durationFrames} ({durationSeconds}s)
          </span>
          <label className="flex items-center gap-1">
            <span>FPS</span>
            <select
              aria-label="Timeline FPS"
              disabled={readOnly}
              value={environment.fps}
              onChange={(e) =>
                onUpdateEnvironment({ fps: Number(e.target.value) as 24 | 30 | 60 })
              }
              className="h-6 rounded border border-[var(--border)] bg-[var(--bg-app)] px-1.5 text-[11px] text-[var(--text-primary)]"
            >
              <option value={24}>24</option>
              <option value={30}>30</option>
              <option value={60}>60</option>
            </select>
          </label>
          <label className="flex items-center gap-1">
            <span>Frames</span>
            <input
              type="number"
              aria-label="Total Frames"
              min={30}
              max={3600}
              disabled={readOnly}
              value={environment.durationFrames}
              onChange={(e) => {
                const v = Math.max(30, Math.min(3600, Number(e.target.value) || 180));
                onUpdateEnvironment({ durationFrames: v });
              }}
              className="w-16 h-6 rounded border border-[var(--border)] bg-[var(--bg-app)] px-1.5 text-[11px] text-[var(--text-primary)]"
            />
          </label>
        </div>
      </div>

      {/* Playhead Scrubber */}
      <div className="px-3 py-1 border-b border-[var(--border)] flex items-center gap-3 bg-[var(--bg-app)]/60">
        <span className="w-36 shrink-0 text-[11px] text-[var(--text-secondary)]">Playhead</span>
        <input
          type="range"
          aria-label="Timeline playhead frame"
          min={0}
          max={environment.durationFrames}
          value={currentFrame}
          onChange={(e) => onFrameChange(Number(e.target.value))}
          className="flex-1 accent-[var(--accent)] cursor-pointer"
        />
      </div>

      {/* Tracks: Camera Cuts + Audio + Object Keyframes */}
      <div className="flex-1 overflow-y-auto px-3 py-1.5 space-y-1">
        {/* Camera Cuts Track */}
        {cameraCuts.length > 0 ? (
          <div className="h-6 rounded px-2 flex items-center gap-3 bg-amber-500/10 border border-amber-500/30">
            <span className="w-32 shrink-0 truncate text-[11px] text-amber-300 flex items-center gap-1">
              <Video className="w-3 h-3 shrink-0" aria-hidden="true" />
              Camera Cuts
            </span>
            <div className="relative flex-1 h-4 rounded bg-[var(--bg-app)] border border-[var(--border)]">
              {cameraCuts.map((cut) => {
                const cam = nodes.find((n) => n.id === cut.cameraNodeId);
                const leftPct = (cut.startFrame / Math.max(1, environment.durationFrames)) * 100;
                const widthPct = Math.max(
                  4,
                  ((cut.endFrame - cut.startFrame) / Math.max(1, environment.durationFrames)) * 100,
                );
                return (
                  <div
                    key={cut.id}
                    className="absolute top-0 bottom-0 rounded bg-amber-500/35 border border-amber-400/60 px-1 flex items-center justify-between text-[9px] text-amber-100 overflow-hidden"
                    style={{ left: `${Math.min(96, leftPct)}%`, width: `${Math.min(100 - leftPct, widthPct)}%` }}
                    title={`${cam?.name ?? cut.cameraNodeId}: ${cut.startFrame}–${cut.endFrame}`}
                  >
                    <span className="truncate">{cam?.name ?? 'Cam'}</span>
                    {!readOnly ? (
                      <button
                        type="button"
                        aria-label="Remove camera cut"
                        onClick={() => onDeleteCameraCut(cut.id)}
                        className="ml-1 hover:text-white cursor-pointer"
                      >
                        ×
                      </button>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </div>
        ) : null}

        {/* Audio Tracks */}
        {audioTracks.map((track) => (
          <div
            key={track.id}
            className="h-6 rounded px-2 flex items-center gap-3 bg-cyan-500/10 border border-cyan-500/30"
          >
            <span className="w-32 shrink-0 truncate text-[11px] text-cyan-200 flex items-center gap-1">
              <Music className="w-3 h-3 shrink-0" aria-hidden="true" />
              {track.name}
            </span>
            <div className="relative flex-1 h-3 rounded bg-[var(--bg-app)] border border-[var(--border)] flex items-center px-2 text-[9px] text-cyan-300">
              {track.proceduralImpactFrames?.length
                ? `Auto Impact SFX (${track.proceduralImpactFrames.length} hits)`
                : `Audio Track @ frame ${track.startFrame}`}
            </div>
            {!readOnly ? (
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  aria-label={track.muted ? 'Unmute track' : 'Mute track'}
                  onClick={() => onToggleAudioMute(track.id)}
                  className="text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                >
                  {track.muted ? (
                    <VolumeX className="w-3 h-3" aria-hidden="true" />
                  ) : (
                    <Volume2 className="w-3 h-3" aria-hidden="true" />
                  )}
                </button>
                <button
                  type="button"
                  aria-label="Delete audio track"
                  onClick={() => onDeleteAudioTrack(track.id)}
                  className="text-[var(--text-secondary)] hover:text-rose-400 cursor-pointer"
                >
                  <Trash2 className="w-3 h-3" aria-hidden="true" />
                </button>
              </div>
            ) : null}
          </div>
        ))}

        {/* Scene Object Keyframe Tracks */}
        {nodes.length === 0 ? (
          <p className="text-[11px] text-[var(--text-secondary)] py-2">
            No 3D objects in scene yet. Add primitives, 3D text, upload .glb, or ask the AI Director.
          </p>
        ) : (
          nodes.map((node) => {
            const isSelected = node.id === selectedId;
            return (
              <div
                key={node.id}
                onClick={() => onSelectNode(node.id)}
                className={`h-6 rounded px-2 flex items-center gap-3 cursor-pointer transition-colors ${
                  isSelected
                    ? 'bg-[var(--accent)]/15 border border-[var(--accent)]/40'
                    : 'hover:bg-[var(--bg-hover)]'
                }`}
              >
                <span className="w-32 shrink-0 truncate text-[11px] text-[var(--text-primary)]">
                  {node.name}
                </span>
                <div className="relative flex-1 h-3 rounded bg-[var(--bg-app)] border border-[var(--border)]">
                  <div
                    className="absolute top-0 bottom-0 w-px bg-[var(--accent-2)]"
                    style={{
                      left: `${Math.min(100, (currentFrame / Math.max(1, environment.durationFrames)) * 100)}%`,
                    }}
                  />
                  {(node.keyframes ?? []).map((kf) => (
                    <button
                      key={kf.frame}
                      type="button"
                      title={`Frame ${kf.frame} (${kf.easing ?? 'linear'})`}
                      onClick={(e) => {
                        e.stopPropagation();
                        onSelectNode(node.id);
                        onFrameChange(kf.frame);
                      }}
                      className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-2 h-2 rotate-45 bg-[var(--accent)] border border-white/60 hover:scale-125 cursor-pointer"
                      style={{
                        left: `${Math.min(100, (kf.frame / Math.max(1, environment.durationFrames)) * 100)}%`,
                      }}
                    />
                  ))}
                </div>
              </div>
            );
          })
        )}
      </div>
    </section>
  );
}
