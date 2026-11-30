'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  ArrowLeft,
  Bot,
  Box,
  Camera,
  Download,
  Eye,
  EyeOff,
  Flame,
  FolderOpen,
  Grid3X3,
  History,
  Image as ImageIcon,
  Layers,
  Link2,
  Maximize2,
  MessageSquare,
  Move,
  Pause,
  Play,
  Redo2,
  RefreshCw,
  RotateCcw,
  RotateCw,
  Save,
  Scaling,
  Send,
  Share2,
  Sparkles,
  Sun,
  Trash2,
  Type as TypeIcon,
  Undo2,
  Upload,
  Video,
} from 'lucide-react';
import * as Y from 'yjs';
import { Scene3DEditor, type Scene3DEditorState } from '@nova/scene3d-core';
import type {
  Scene3DStats,
  ThreeSceneRenderer,
  TransformGizmoMode,
  ViewportCameraMode,
  ViewportShadingMode,
} from '@nova/editor-three';
import {
  DEFAULT_SCENE3D_ENV,
  type AiChatProvider,
  type Bridge2DFramesResponse,
  type CommentThreadDto,
  type HdriPreset,
  type KeyframeEasing,
  type PbrMaterial,
  type PhysicsBodyType,
  type PhysicsCollider,
  type PrimitiveKind,
  type Role,
  type Scene3DNode,
} from '@nova/shared';
import { Badge, Button, useToast } from '@nova/ui';
import { apiClient } from '../../lib/api';
import {
  detectLocalOllamaModels,
  parseNovaOfflineBundle,
  saveNovaOfflineBundle,
} from '../../lib/desktop-bridge';
import { NovaLogo } from '../NovaLogo';
import { Export3DDialog } from './Export3DDialog';
import { Gen3DStudioPanel } from './Gen3DStudioPanel';
import { SpatialComments3D } from './SpatialComments3D';
import { Timeline3DPanel } from './Timeline3DPanel';

export interface Studio3DWorkspaceProps {
  projectId: string;
  projectName: string;
  role: Role;
  readOnly: boolean;
  userId: string;
  doc: Y.Doc;
  connectionState: string;
  commentThreads: readonly CommentThreadDto[];
  resolveAssetUrl: (assetId: string) => Promise<string | null>;
  onOpenShare: () => void;
  onOpenVersions: () => void;
  onCreateComment: (input: {
    x: number;
    y: number;
    z?: number;
    nodeId?: string;
    body: string;
  }) => Promise<void>;
  onReplyComment: (threadId: string, body: string) => Promise<void>;
  onResolveComment: (threadId: string, resolved: boolean) => Promise<void>;
  onDeleteComment: (threadId: string) => Promise<void>;
}

interface ChatLogEntry {
  id: string;
  role: 'user' | 'assistant';
  text: string;
}

const PRIMITIVE_BUTTONS: Array<{ kind: PrimitiveKind; label: string }> = [
  { kind: 'box', label: 'Box' },
  { kind: 'sphere', label: 'Sphere' },
  { kind: 'cylinder', label: 'Cylinder' },
  { kind: 'cone', label: 'Cone' },
  { kind: 'torus', label: 'Torus' },
  { kind: 'plane', label: 'Plane' },
];

const MATERIAL_PRESETS: Array<{ label: string; patch: Partial<PbrMaterial> }> = [
  {
    label: 'Glass',
    patch: { color: '#A5F3FC', metalness: 0.05, roughness: 0.05, transmission: 0.9, ior: 1.5 },
  },
  {
    label: 'Gold',
    patch: { color: '#FACC15', metalness: 0.95, roughness: 0.18, transmission: 0, ior: 1.5 },
  },
  {
    label: 'Matte',
    patch: { color: '#7C5CFF', metalness: 0.05, roughness: 0.85, transmission: 0, ior: 1.4 },
  },
  {
    label: 'Neon',
    patch: {
      color: '#22D3EE',
      metalness: 0.1,
      roughness: 0.2,
      emissive: '#22D3EE',
      emissiveIntensity: 1.8,
      transmission: 0,
    },
  },
];

export function Studio3DWorkspace({
  projectId,
  projectName,
  role,
  readOnly,
  userId,
  doc,
  connectionState,
  commentThreads,
  resolveAssetUrl,
  onOpenShare,
  onOpenVersions,
  onCreateComment,
  onReplyComment,
  onResolveComment,
  onDeleteComment,
}: Studio3DWorkspaceProps) {
  const { pushToast } = useToast();
  const viewportRef = useRef<HTMLDivElement>(null);
  const rendererRef = useRef<ThreeSceneRenderer | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const novaFileInputRef = useRef<HTMLInputElement>(null);

  const editor = useMemo(() => {
    return new Scene3DEditor({ doc, userId, readOnly });
  }, [doc, userId, readOnly]);

  const [state, setState] = useState<Scene3DEditorState>(() => editor.getState());
  const [gizmoMode, setGizmoMode] = useState<TransformGizmoMode>('translate');
  const [cameraMode, setCameraMode] = useState<ViewportCameraMode>('orbit');
  const [shadingMode, setShadingMode] = useState<ViewportShadingMode>('pbr');
  const [turntable, setTurntable] = useState(false);
  const [gridVisible, setGridVisible] = useState(true);
  const [sceneStats, setSceneStats] = useState<Scene3DStats>({ meshes: 0, triangles: 0, vertices: 0 });
  const [physicsRunning, setPhysicsRunning] = useState(false);
  const [bakingPhysics, setBakingPhysics] = useState(false);
  const [lastBakedCollisions, setLastBakedCollisions] = useState<number[]>([]);
  const [isPlayingTimeline, setIsPlayingTimeline] = useState(false);
  const [keyframeEasing, setKeyframeEasing] = useState<KeyframeEasing>('easeInOut');
  const [rightTab, setRightTab] = useState<'inspector' | 'gen3d' | 'ai'>('inspector');
  const [exportOpen, setExportOpen] = useState(false);
  const [commentsOpen, setCommentsOpen] = useState(false);

  // 2D -> 3D Bridge State
  const [bridgeProjects, setBridgeProjects] = useState<Bridge2DFramesResponse['projects']>([]);
  const [selected2DProject, setSelected2DProject] = useState('');
  const [selected2DFrame, setSelected2DFrame] = useState('');
  const [applyingTexture, setApplyingTexture] = useState(false);

  // AI Director Chat State
  const [aiProvider, setAiProvider] = useState<AiChatProvider>('builtin');
  const [aiModel, setAiModel] = useState('');
  const [aiBaseUrl, setAiBaseUrl] = useState('http://127.0.0.1:11434/v1');
  const [aiApiKey, setAiApiKey] = useState('');
  const [ollamaModels, setOllamaModels] = useState<string[]>([]);
  const [aiPrompt, setAiPrompt] = useState('');
  const [aiBusy, setAiBusy] = useState(false);
  const [chatLog, setChatLog] = useState<ChatLogEntry[]>([
    {
      id: 'welcome',
      role: 'assistant',
      text: 'AI 3D Film Director ready (12 tools, multi-step). Try: "Tạo chữ 3D NOVA phát sáng neon và 2 viên bi thủy tinh rơi vật lý".',
    },
  ]);

  useEffect(() => {
    editor.setReadOnly(readOnly);
  }, [editor, readOnly]);

  useEffect(() => {
    setState(editor.getState());
    const unsub = editor.subscribe((next) => setState(next));
    return () => {
      unsub();
      editor.destroy();
    };
  }, [editor]);

  useEffect(() => {
    void apiClient
      .listBridge2DFrames(projectId)
      .then((res) => {
        setBridgeProjects(res.projects);
        const withFrames = res.projects.find((p) => p.frames.length > 0) ?? res.projects[0];
        if (withFrames) {
          setSelected2DProject(withFrames.projectId);
          if (withFrames.frames[0]) setSelected2DFrame(withFrames.frames[0].id);
        }
      })
      .catch(() => {});
  }, [projectId]);

  useEffect(() => {
    let cancelled = false;
    let instance: ThreeSceneRenderer | null = null;

    const mountThree = async () => {
      const container = viewportRef.current;
      if (!container) return;
      const mod = await import('@nova/editor-three');
      if (cancelled || !viewportRef.current) return;

      instance = new mod.ThreeSceneRenderer(editor, {
        readOnly,
        resolveAssetUrl,
        onPhysicsTick: (running) => setPhysicsRunning(running),
        onStatsChange: (stats) => setSceneStats(stats),
      });
      instance.mount(viewportRef.current);
      rendererRef.current = instance;
      setSceneStats(instance.getSceneStats());
    };

    void mountThree();

    return () => {
      cancelled = true;
      instance?.destroy();
      if (rendererRef.current === instance) {
        rendererRef.current = null;
      }
    };
  }, [editor, readOnly, resolveAssetUrl]);

  useEffect(() => {
    rendererRef.current?.setTransformMode(gizmoMode);
  }, [gizmoMode]);

  useEffect(() => {
    rendererRef.current?.setCameraMode(cameraMode);
  }, [cameraMode]);

  useEffect(() => {
    rendererRef.current?.setShadingMode(shadingMode);
  }, [shadingMode]);

  useEffect(() => {
    rendererRef.current?.setTurntable(turntable);
  }, [turntable]);

  useEffect(() => {
    rendererRef.current?.setGridVisible(gridVisible);
  }, [gridVisible]);

  useEffect(() => {
    if (!isPlayingTimeline) return;
    let raf = 0;
    let lastTs = performance.now();
    const frameDurationMs = 1000 / Math.max(1, state.environment.fps || 30);
    let current = state.currentFrame;

    const tick = (now: number) => {
      if (now - lastTs >= frameDurationMs) {
        lastTs = now;
        current = current >= state.environment.durationFrames ? 0 : current + 1;
        editor.setCurrentFrame(current);
      }
      raf = requestAnimationFrame(tick);
    };

    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [editor, isPlayingTimeline, state.currentFrame, state.environment.durationFrames, state.environment.fps]);

  const selectedNode: Scene3DNode | null =
    state.nodes.find((n) => n.id === state.selectedId) ?? null;

  const recordKeyframeAtCurrentFrame = useCallback(() => {
    if (!selectedNode || readOnly) return;
    editor.commands.execute({
      type: 'setKeyframe',
      nodeId: selectedNode.id,
      keyframe: {
        frame: state.currentFrame,
        position: selectedNode.position,
        rotation: selectedNode.rotation,
        scale: selectedNode.scale,
        easing: keyframeEasing,
        ...(keyframeEasing === 'bezier' ? { bezierHandles: [0.22, 1, 0.36, 1] as [number, number, number, number] } : {}),
      },
    });
    pushToast({
      title: 'Keyframe recorded',
      description: `${selectedNode.name} @ frame ${state.currentFrame} (${keyframeEasing})`,
      tone: 'info',
    });
  }, [editor, keyframeEasing, pushToast, readOnly, selectedNode, state.currentFrame]);

  // Pro 3D Keyboard Shortcuts (W/E/R, K, Space, C, F, Delete, Ctrl+Z/Y)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) editor.redo();
        else editor.undo();
        return;
      }

      const key = e.key.toLowerCase();
      if (key === 'w') setGizmoMode('translate');
      else if (key === 'e') setGizmoMode('rotate');
      else if (key === 'r') setGizmoMode('scale');
      else if (key === 'c') {
        setCameraMode((prev) => (prev === 'orbit' ? 'active-camera' : 'orbit'));
      } else if (key === 'f') {
        rendererRef.current?.focusSelected();
      } else if (key === 'k') {
        recordKeyframeAtCurrentFrame();
      } else if (e.code === 'Space') {
        e.preventDefault();
        setIsPlayingTimeline((v) => !v);
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && selectedNode && !readOnly) {
        editor.commands.execute({ type: 'deleteObjects', ids: [selectedNode.id] });
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [editor, readOnly, recordKeyframeAtCurrentFrame, selectedNode]);

  const handleAddPrimitive = useCallback(
    (kind: PrimitiveKind) => {
      if (readOnly) return;
      const count = state.nodes.filter((n) => n.primitive === kind).length + 1;
      const res = editor.commands.execute({
        type: 'createObject',
        input: {
          type: 'primitive',
          primitive: kind,
          name: `${kind.toUpperCase()} ${count}`,
          position: [0, kind === 'plane' ? 0 : 1.5, 0],
          physics:
            kind === 'plane'
              ? { type: 'static', mass: 0, restitution: 0.4, friction: 0.8, collider: 'box' }
              : {
                  type: 'dynamic',
                  mass: 1,
                  restitution: 0.45,
                  friction: 0.5,
                  collider: kind === 'sphere' ? 'sphere' : 'box',
                },
        },
      });
      if (res.createdIds[0]) editor.select(res.createdIds[0]);
    },
    [editor, readOnly, state.nodes],
  );

  const handleAddText3D = useCallback(() => {
    if (readOnly) return;
    const count = state.nodes.filter((n) => n.type === 'text3d').length + 1;
    const res = editor.commands.execute({
      type: 'createObject',
      input: {
        type: 'text3d',
        name: `3D Text ${count}`,
        position: [0, 2, 0],
        text3d: { text: 'NOVA', fontSize: 1, depth: 0.3, bevelEnabled: true, bevelSize: 0.04 },
        material: {
          color: '#22D3EE',
          metalness: 0.45,
          roughness: 0.2,
          emissive: '#22D3EE',
          emissiveIntensity: 0.4,
        },
      },
    });
    if (res.createdIds[0]) editor.select(res.createdIds[0]);
  }, [editor, readOnly, state.nodes]);

  const handleAddCamera = useCallback(() => {
    if (readOnly) return;
    const count = state.nodes.filter((n) => n.type === 'camera').length + 1;
    const res = editor.commands.execute({
      type: 'createObject',
      input: {
        type: 'camera',
        name: `Camera ${count}`,
        position: [4, 3.2, 6],
        rotation: [-0.25, 0.5, 0],
        camera: { fov: 45, near: 0.1, far: 500, isActive: count === 1 },
      },
    });
    if (res.createdIds[0]) editor.select(res.createdIds[0]);
  }, [editor, readOnly, state.nodes]);

  const handleAddLight = useCallback(() => {
    if (readOnly) return;
    const res = editor.commands.execute({
      type: 'createObject',
      input: {
        type: 'light',
        name: 'Key Light',
        position: [4, 7, 5],
        light: { kind: 'directional', color: '#FFFFFF', intensity: 2.5, castShadow: true },
      },
    });
    if (res.createdIds[0]) editor.select(res.createdIds[0]);
  }, [editor, readOnly]);

  const handleSaveNovaFile = useCallback(async () => {
    try {
      const update = Y.encodeStateAsUpdate(doc);
      let bin = '';
      for (let i = 0; i < update.length; i += 1) {
        bin += String.fromCharCode(update[i]!);
      }
      const savedPath = await saveNovaOfflineBundle({
        format: 'nova-studio-v1',
        kind: 'STUDIO_3D',
        name: projectName,
        exportedAt: new Date().toISOString(),
        docStateBase64: btoa(bin),
      });
      pushToast({
        title: 'Saved .nova offline project',
        description: savedPath,
        tone: 'success',
      });
    } catch (err) {
      pushToast({
        title: 'Failed to save .nova file',
        description: err instanceof Error ? err.message : 'Save error',
        tone: 'danger',
      });
    }
  }, [doc, projectName, pushToast]);

  const handleOpenNovaFile = useCallback(
    async (file: File) => {
      if (readOnly) return;
      try {
        const raw = await file.text();
        const bundle = parseNovaOfflineBundle(raw);
        const bin = atob(bundle.docStateBase64);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i += 1) {
          bytes[i] = bin.charCodeAt(i);
        }
        Y.applyUpdate(doc, bytes, 'nova-offline-import');
        pushToast({
          title: 'Loaded .nova offline file',
          description: bundle.name,
          tone: 'success',
        });
      } catch (err) {
        pushToast({
          title: 'Failed to load .nova file',
          description: err instanceof Error ? err.message : 'Invalid file',
          tone: 'danger',
        });
      }
    },
    [doc, pushToast, readOnly],
  );

  const handleGlbUpload = useCallback(
    async (file: File) => {
      if (readOnly) return;
      try {
        const mimeType = file.name.toLowerCase().endsWith('.gltf')
          ? 'model/gltf+json'
          : 'model/gltf-binary';
        const upload = await apiClient.createAssetUploadUrl(projectId, {
          filename: file.name,
          mimeType,
          sizeBytes: file.size,
        });
        await fetch(upload.putUrl, {
          method: 'PUT',
          headers: { 'Content-Type': mimeType },
          body: file,
        });
        await apiClient.confirmAsset(upload.assetId);
        const res = editor.commands.execute({
          type: 'createObject',
          input: {
            type: 'glb_asset',
            name: file.name.replace(/\.(glb|gltf)$/i, ''),
            assetId: upload.assetId,
            position: [0, 1, 0],
            physics: { type: 'dynamic', mass: 1, restitution: 0.35, friction: 0.5, collider: 'box' },
          },
        });
        if (res.createdIds[0]) editor.select(res.createdIds[0]);
        pushToast({ title: '3D model imported', description: file.name, tone: 'success' });
      } catch (err) {
        pushToast({
          title: 'Failed to import .glb/.gltf',
          description: err instanceof Error ? err.message : 'Upload failed',
          tone: 'danger',
        });
      }
    },
    [editor, projectId, pushToast, readOnly],
  );

  const handleAudioUpload = useCallback(
    async (file: File) => {
      if (readOnly) return;
      try {
        const mimeType = file.type || 'audio/mpeg';
        const upload = await apiClient.createAssetUploadUrl(projectId, {
          filename: file.name,
          mimeType,
          sizeBytes: file.size,
        });
        await fetch(upload.putUrl, {
          method: 'PUT',
          headers: { 'Content-Type': mimeType },
          body: file,
        });
        await apiClient.confirmAsset(upload.assetId);
        const prev = state.environment.audioTracks ?? [];
        editor.commands.execute({
          type: 'setAudioTracks',
          audioTracks: [
            ...prev,
            {
              id: `aud-${Date.now().toString(36)}`,
              name: file.name.slice(0, 32),
              assetId: upload.assetId,
              kind: 'music',
              startFrame: state.currentFrame,
              volume: 0.9,
              muted: false,
            },
          ],
        });
        pushToast({ title: 'Audio track attached', description: file.name, tone: 'success' });
      } catch (err) {
        pushToast({
          title: 'Audio upload failed',
          description: err instanceof Error ? err.message : 'Invalid audio file',
          tone: 'danger',
        });
      }
    },
    [editor, projectId, pushToast, readOnly, state.currentFrame, state.environment.audioTracks],
  );

  const handleBakePhysics = useCallback(async () => {
    if (readOnly || bakingPhysics) return;
    setBakingPhysics(true);
    try {
      const mod = await import('@nova/editor-three');
      const res = await mod.bakePhysicsSimulationDetailed(state.nodes, state.environment, 2);
      editor.commands.execute({ type: 'setBakedKeyframes', tracks: res.tracks });
      setLastBakedCollisions(res.collisionFrames);
      pushToast({
        title: 'Physics baked to Timeline',
        description: `${res.tracks.length} track(s) & ${res.collisionFrames.length} collision hit(s) detected.`,
        tone: 'success',
      });
    } catch (err) {
      pushToast({
        title: 'Physics bake failed',
        description: err instanceof Error ? err.message : 'Simulation error',
        tone: 'danger',
      });
    } finally {
      setBakingPhysics(false);
    }
  }, [bakingPhysics, editor, pushToast, readOnly, state.environment, state.nodes]);

  const handleApply2DTexture = useCallback(async () => {
    if (!selectedNode || !selected2DProject || !selected2DFrame || readOnly || applyingTexture) return;
    setApplyingTexture(true);
    try {
      const dataUrl = await apiClient.fetchBridge2DFrameTextureDataUrl(
        selected2DProject,
        selected2DFrame,
      );
      editor.commands.execute({
        type: 'setMaterial',
        nodeId: selectedNode.id,
        material: {
          textureBinding: {
            sourceProjectId: selected2DProject,
            frameNodeId: selected2DFrame,
            dataUrl,
            updatedAt: Date.now(),
          },
        },
      });
      pushToast({ title: '2D Frame applied as 3D PBR texture', tone: 'success' });
    } catch (err) {
      pushToast({
        title: 'Failed to sync 2D texture',
        description: err instanceof Error ? err.message : 'Texture bridge error',
        tone: 'danger',
      });
    } finally {
      setApplyingTexture(false);
    }
  }, [applyingTexture, editor, pushToast, readOnly, selected2DFrame, selected2DProject, selectedNode]);

  const handleSendAiChat = useCallback(async () => {
    const prompt = aiPrompt.trim();
    if (!prompt || aiBusy || readOnly) return;
    setAiBusy(true);
    setAiPrompt('');
    setChatLog((prev) => [...prev, { id: `u-${Date.now()}`, role: 'user', text: prompt }]);
    try {
      const res = await apiClient.sendAiChat(projectId, {
        prompt,
        provider: aiProvider,
        ...(aiModel.trim() ? { model: aiModel.trim() } : {}),
        ...(aiBaseUrl.trim() && (aiProvider === 'ollama' || aiProvider === 'openai')
          ? { baseUrl: aiBaseUrl.trim() }
          : {}),
        ...(aiApiKey.trim() ? { apiKey: aiApiKey.trim() } : {}),
      });
      setChatLog((prev) => [
        ...prev,
        { id: `a-${Date.now()}`, role: 'assistant', text: res.reply },
      ]);
    } catch (err) {
      setChatLog((prev) => [
        ...prev,
        {
          id: `e-${Date.now()}`,
          role: 'assistant',
          text: `Error: ${err instanceof Error ? err.message : 'AI request failed'}`,
        },
      ]);
    } finally {
      setAiBusy(false);
    }
  }, [aiApiKey, aiBaseUrl, aiBusy, aiModel, aiPrompt, aiProvider, projectId, readOnly]);

  const active2DProjectObj = bridgeProjects.find((p) => p.projectId === selected2DProject);
  const dynamicNodes = state.nodes.filter((n) => n.physics?.type && n.physics.type !== 'none');

  return (
    <div className="h-screen w-screen overflow-hidden flex flex-col bg-[var(--bg-app)] text-[var(--text-primary)]">
      {/* Top Studio Header */}
      <header className="h-12 shrink-0 border-b border-[var(--border)] bg-[var(--bg-panel)] px-3 flex items-center justify-between gap-2 overflow-x-auto">
        <div className="flex items-center gap-2 min-w-0 shrink-0">
          <Link href="/dashboard" aria-label="Back to dashboard">
            <Button size="sm" variant="ghost">
              <ArrowLeft className="w-4 h-4" aria-hidden="true" />
            </Button>
          </Link>
          <NovaLogo compact />
          <span aria-hidden="true" className="text-[var(--border-strong)]">
            /
          </span>
          <h1 className="text-[13px] font-semibold truncate m-0 max-w-32">{projectName}</h1>
          <Badge variant="accent">3D Studio</Badge>
          <Badge variant="neutral">{role}</Badge>
          <span className="text-[11px] text-[var(--text-secondary)]">
            {connectionState === 'synced' ? 'Live' : connectionState}
          </span>
        </div>

        {/* Transform, Camera & Physics Controls */}
        <div className="flex items-center gap-1.5 shrink-0">
          {!readOnly ? (
            <>
              <Button
                size="sm"
                variant="ghost"
                disabled={!state.canUndo}
                onClick={() => editor.undo()}
                aria-label="Undo (Ctrl+Z)"
              >
                <Undo2 className="w-3.5 h-3.5" aria-hidden="true" />
              </Button>
              <Button
                size="sm"
                variant="ghost"
                disabled={!state.canRedo}
                onClick={() => editor.redo()}
                aria-label="Redo (Ctrl+Shift+Z)"
              >
                <Redo2 className="w-3.5 h-3.5" aria-hidden="true" />
              </Button>
              <div className="w-px h-5 bg-[var(--border)] mx-0.5" />
              <Button
                size="sm"
                variant={gizmoMode === 'translate' ? 'primary' : 'secondary'}
                onClick={() => setGizmoMode('translate')}
                title="Move (W)"
              >
                <Move className="w-3.5 h-3.5" aria-hidden="true" />
              </Button>
              <Button
                size="sm"
                variant={gizmoMode === 'rotate' ? 'primary' : 'secondary'}
                onClick={() => setGizmoMode('rotate')}
                title="Rotate (E)"
              >
                <RotateCw className="w-3.5 h-3.5" aria-hidden="true" />
              </Button>
              <Button
                size="sm"
                variant={gizmoMode === 'scale' ? 'primary' : 'secondary'}
                onClick={() => setGizmoMode('scale')}
                title="Scale (R)"
              >
                <Scaling className="w-3.5 h-3.5" aria-hidden="true" />
              </Button>
              <div className="w-px h-5 bg-[var(--border)] mx-0.5" />
            </>
          ) : null}

          <Button
            size="sm"
            variant={cameraMode === 'active-camera' ? 'primary' : 'secondary'}
            onClick={() =>
              setCameraMode((prev) => (prev === 'orbit' ? 'active-camera' : 'orbit'))
            }
            title="Toggle Orbit vs Active Camera View (C)"
          >
            <Video className="w-3.5 h-3.5 2xl:mr-1" aria-hidden="true" />
            <span className="hidden 2xl:inline">
              {cameraMode === 'active-camera' ? 'Shot Cam' : 'Orbit'}
            </span>
          </Button>

          <Button
            size="sm"
            variant={physicsRunning ? 'primary' : 'secondary'}
            onClick={() => {
              if (physicsRunning) rendererRef.current?.pausePhysics();
              else void rendererRef.current?.startPhysics();
            }}
            title={physicsRunning ? 'Pause Physics' : 'Run Physics'}
          >
            {physicsRunning ? (
              <Pause className="w-3.5 h-3.5 2xl:mr-1" aria-hidden="true" />
            ) : (
              <Play className="w-3.5 h-3.5 2xl:mr-1" aria-hidden="true" />
            )}
            <span className="hidden 2xl:inline">{physicsRunning ? 'Pause' : 'Physics'}</span>
          </Button>
          <Button
            size="sm"
            variant="secondary"
            onClick={() => rendererRef.current?.resetPhysics()}
            title="Reset physics"
          >
            <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
          </Button>
          {!readOnly ? (
            <Button
              size="sm"
              variant="secondary"
              loading={bakingPhysics}
              onClick={() => void handleBakePhysics()}
              title="Bake Physics to Timeline"
            >
              <Flame className="w-3.5 h-3.5 2xl:mr-1 text-[var(--accent)]" aria-hidden="true" />
              <span className="hidden 2xl:inline">Bake</span>
            </Button>
          ) : null}
        </div>

        {/* Comments / Save .nova / Export / Share / Versions */}
        <div className="flex items-center gap-1 shrink-0">
          <Button
            size="sm"
            variant="secondary"
            onClick={() => void handleSaveNovaFile()}
            title="Save portable .nova project file (Desktop/Web offline)"
          >
            <Save className="w-3.5 h-3.5 2xl:mr-1" aria-hidden="true" />
            <span className="hidden 2xl:inline">.nova</span>
          </Button>
          {!readOnly ? (
            <Button
              size="sm"
              variant="secondary"
              onClick={() => novaFileInputRef.current?.click()}
              title="Open portable .nova file"
            >
              <FolderOpen className="w-3.5 h-3.5" aria-hidden="true" />
            </Button>
          ) : null}
          <input
            ref={novaFileInputRef}
            type="file"
            accept=".nova,.json"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void handleOpenNovaFile(f);
              e.target.value = '';
            }}
          />
          <Button
            size="sm"
            variant={commentsOpen ? 'primary' : 'secondary'}
            onClick={() => setCommentsOpen((v) => !v)}
            title="3D Spatial Comments"
          >
            <MessageSquare className="w-3.5 h-3.5 mr-1" aria-hidden="true" />
            {commentThreads.length}
          </Button>
          <Button size="sm" variant="secondary" onClick={() => setExportOpen(true)}>
            <Download className="w-3.5 h-3.5 mr-1" aria-hidden="true" />
            Export
          </Button>
          <Button size="sm" variant="secondary" onClick={onOpenVersions} aria-label="Versions">
            <History className="w-3.5 h-3.5" aria-hidden="true" />
          </Button>
          <Button size="sm" variant="primary" onClick={onOpenShare}>
            <Share2 className="w-3.5 h-3.5 mr-1" aria-hidden="true" />
            Share
          </Button>
        </div>
      </header>

      {/* Main 3D Workspace */}
      <div className="flex-1 min-h-0 flex">
        {/* Left Scene Outliner */}
        <aside className="w-60 shrink-0 border-r border-[var(--border)] bg-[var(--bg-panel)] flex flex-col">
          <div className="p-2.5 border-b border-[var(--border)] space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-secondary)] flex items-center gap-1.5">
                <Layers className="w-3.5 h-3.5" aria-hidden="true" />
                Scene 3D
              </span>
              {!readOnly ? (
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="text-[11px] text-[var(--accent-2)] hover:underline flex items-center gap-1 cursor-pointer"
                >
                  <Upload className="w-3 h-3" aria-hidden="true" />
                  .glb
                </button>
              ) : null}
              <input
                ref={fileInputRef}
                type="file"
                accept=".glb,.gltf,model/gltf-binary,model/gltf+json"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void handleGlbUpload(file);
                  e.target.value = '';
                }}
              />
            </div>

            {!readOnly ? (
              <div className="grid grid-cols-3 gap-1">
                {PRIMITIVE_BUTTONS.map((b) => (
                  <button
                    key={b.kind}
                    type="button"
                    onClick={() => handleAddPrimitive(b.kind)}
                    className="h-7 rounded border border-[var(--border)] bg-[var(--bg-app)] hover:border-[var(--accent)] text-[11px] flex items-center justify-center gap-1 cursor-pointer"
                  >
                    <Box className="w-3 h-3 text-[var(--accent)]" aria-hidden="true" />
                    {b.label}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={handleAddText3D}
                  className="h-7 rounded border border-[var(--border)] bg-[var(--bg-app)] hover:border-[var(--accent)] text-[11px] flex items-center justify-center gap-1 cursor-pointer"
                >
                  <TypeIcon className="w-3 h-3 text-[var(--accent-2)]" aria-hidden="true" />
                  3D Text
                </button>
                <button
                  type="button"
                  onClick={handleAddLight}
                  className="h-7 rounded border border-[var(--border)] bg-[var(--bg-app)] hover:border-[var(--accent)] text-[11px] flex items-center justify-center gap-1 cursor-pointer"
                >
                  <Sun className="w-3 h-3 text-amber-400" aria-hidden="true" />
                  Light
                </button>
                <button
                  type="button"
                  onClick={handleAddCamera}
                  className="h-7 rounded border border-[var(--border)] bg-[var(--bg-app)] hover:border-[var(--accent)] text-[11px] flex items-center justify-center gap-1 cursor-pointer"
                >
                  <Camera className="w-3 h-3 text-emerald-400" aria-hidden="true" />
                  Cam
                </button>
              </div>
            ) : null}

            {!readOnly ? (
              <div className="pt-1 border-t border-[var(--border)]">
                <Button
                  size="sm"
                  variant={rightTab === 'gen3d' ? 'primary' : 'secondary'}
                  className="w-full"
                  onClick={() => setRightTab('gen3d')}
                >
                  <Sparkles className="w-3.5 h-3.5 mr-1.5 text-[var(--accent-2)]" aria-hidden="true" />
                  AI 3D Studio (Tripo / GPU)
                </Button>
              </div>
            ) : null}
          </div>

          <div className="flex-1 overflow-y-auto p-1.5 space-y-0.5">
            {state.nodes.map((node) => {
              const selected = node.id === state.selectedId;
              return (
                <div
                  key={node.id}
                  onClick={() => editor.select(node.id)}
                  className={`group h-8 px-2 rounded flex items-center justify-between gap-2 cursor-pointer text-[12px] ${
                    selected
                      ? 'bg-[var(--accent)]/20 text-[var(--text-primary)] border border-[var(--accent)]/50'
                      : 'text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]'
                  }`}
                >
                  <span className="truncate flex-1">{node.name}</span>
                  {!readOnly ? (
                    <div className="flex items-center gap-1 opacity-70 group-hover:opacity-100">
                      <button
                        type="button"
                        aria-label={node.visible ? 'Hide object' : 'Show object'}
                        onClick={(e) => {
                          e.stopPropagation();
                          editor.commands.execute({
                            type: 'updateObjects',
                            patches: [{ id: node.id, patch: { visible: !node.visible } }],
                          });
                        }}
                        className="p-0.5 hover:text-[var(--text-primary)] cursor-pointer"
                      >
                        {node.visible ? (
                          <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                        ) : (
                          <EyeOff className="w-3.5 h-3.5" aria-hidden="true" />
                        )}
                      </button>
                      <button
                        type="button"
                        aria-label="Delete object"
                        onClick={(e) => {
                          e.stopPropagation();
                          editor.commands.execute({ type: 'deleteObjects', ids: [node.id] });
                        }}
                        className="p-0.5 hover:text-rose-400 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        </aside>

        {/* Center 3D WebGL Viewport + Lookdev Controls + Spatial Comments */}
        <main className="relative flex-1 min-w-0 min-h-0 bg-[#0F1117]">
          <div ref={viewportRef} className="w-full h-full" />
          <div className="pointer-events-none hidden xl:flex items-center gap-1.5 absolute top-3 left-3 rounded-full bg-black/55 backdrop-blur px-2.5 py-1 text-[10px] text-white/75 border border-white/10">
            <span>W/E/R Gizmo</span>
            <span>·</span>
            <span>C Cam</span>
            <span>·</span>
            <span>K Key</span>
            <span>·</span>
            <span>F Focus</span>
          </div>

          {/* Live Mesh Topology HUD */}
          <div className="pointer-events-none absolute top-3 right-3 flex items-center gap-2 rounded-full bg-black/60 backdrop-blur px-3 py-1 text-[11px] text-white/85 border border-white/10 font-mono">
            <span>{sceneStats.meshes} meshes</span>
            <span>·</span>
            <span className="text-[var(--accent-2)]">
              {sceneStats.triangles.toLocaleString()} tris
            </span>
            <span>·</span>
            <span>{sceneStats.vertices.toLocaleString()} verts</span>
          </div>

          {/* Tripo3D-Style Lookdev Floating Toolbar */}
          <div className="absolute bottom-3 left-1/2 -translate-x-1/2 flex items-center gap-1 rounded-full bg-black/75 backdrop-blur-md px-2 py-1 border border-white/15 shadow-lg">
            {(['pbr', 'clay', 'wireframe', 'normals'] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => setShadingMode(mode)}
                className={`px-2.5 h-6 rounded-full text-[11px] font-medium cursor-pointer transition-colors ${
                  shadingMode === mode
                    ? 'bg-[var(--accent)] text-white'
                    : 'text-white/70 hover:text-white hover:bg-white/10'
                }`}
              >
                {mode === 'pbr'
                  ? 'PBR'
                  : mode === 'clay'
                    ? 'Clay'
                    : mode === 'wireframe'
                      ? 'Wire'
                      : 'Normals'}
              </button>
            ))}
            <div className="w-px h-4 bg-white/15 mx-0.5" />
            <button
              type="button"
              onClick={() => setTurntable((v) => !v)}
              title="360° Studio Turntable Spin"
              className={`px-2.5 h-6 rounded-full text-[11px] font-medium flex items-center gap-1 cursor-pointer transition-colors ${
                turntable
                  ? 'bg-[var(--accent-2)] text-slate-950 font-semibold'
                  : 'text-white/75 hover:text-white hover:bg-white/10'
              }`}
            >
              <RefreshCw className={`w-3 h-3 ${turntable ? 'animate-spin' : ''}`} />
              360°
            </button>
            <button
              type="button"
              onClick={() => setGridVisible((v) => !v)}
              title="Toggle Studio Floor Grid"
              className={`px-2 h-6 rounded-full text-[11px] flex items-center gap-1 cursor-pointer transition-colors ${
                gridVisible
                  ? 'text-[var(--accent-2)] bg-white/10'
                  : 'text-white/60 hover:text-white hover:bg-white/10'
              }`}
            >
              <Grid3X3 className="w-3 h-3" />
              Grid
            </button>
            <button
              type="button"
              onClick={() => rendererRef.current?.frameAll()}
              title="Fit All Objects to Frame"
              className="px-2 h-6 rounded-full text-[11px] text-white/75 hover:text-white hover:bg-white/10 flex items-center gap-1 cursor-pointer"
            >
              <Maximize2 className="w-3 h-3" />
              Fit
            </button>
          </div>

          <SpatialComments3D
            threads={commentThreads}
            nodes={state.nodes}
            selectedId={state.selectedId}
            role={role}
            currentUserId={userId}
            renderer={rendererRef.current}
            drawerOpen={commentsOpen}
            onCloseDrawer={() => setCommentsOpen(false)}
            onCreateThread={onCreateComment}
            onReplyThread={onReplyComment}
            onResolveThread={onResolveComment}
            onDeleteThread={onDeleteComment}
          />
        </main>

        {/* Right Inspector / AI 3D Studio / AI Director Panel */}
        <aside className="w-80 shrink-0 border-l border-[var(--border)] bg-[var(--bg-panel)] flex flex-col">
          <div className="h-10 shrink-0 border-b border-[var(--border)] grid grid-cols-3">
            <button
              type="button"
              onClick={() => setRightTab('inspector')}
              className={`text-[11px] font-medium border-b-2 cursor-pointer ${
                rightTab === 'inspector'
                  ? 'border-[var(--accent)] text-[var(--text-primary)]'
                  : 'border-transparent text-[var(--text-secondary)]'
              }`}
            >
              Inspector
            </button>
            <button
              type="button"
              onClick={() => setRightTab('gen3d')}
              className={`text-[11px] font-medium border-b-2 flex items-center justify-center gap-1 cursor-pointer ${
                rightTab === 'gen3d'
                  ? 'border-[var(--accent-2)] text-[var(--text-primary)]'
                  : 'border-transparent text-[var(--text-secondary)]'
              }`}
            >
              <Sparkles className="w-3 h-3 text-[var(--accent-2)]" aria-hidden="true" />
              AI 3D
            </button>
            <button
              type="button"
              onClick={() => setRightTab('ai')}
              className={`text-[11px] font-medium border-b-2 flex items-center justify-center gap-1 cursor-pointer ${
                rightTab === 'ai'
                  ? 'border-[var(--accent)] text-[var(--text-primary)]'
                  : 'border-transparent text-[var(--text-secondary)]'
              }`}
            >
              <Bot className="w-3 h-3 text-[var(--accent)]" aria-hidden="true" />
              Director
            </button>
          </div>

          {rightTab === 'gen3d' ? (
            <Gen3DStudioPanel
              projectId={projectId}
              readOnly={readOnly}
              bridgeProjects={bridgeProjects}
              onModelReady={(nodeId) => {
                if (nodeId) {
                  editor.select(nodeId);
                  rendererRef.current?.reloadAsset(nodeId);
                  window.setTimeout(() => rendererRef.current?.focusSelected(), 350);
                }
              }}
              onFocusNode={(nodeId) => {
                editor.select(nodeId);
                rendererRef.current?.focusSelected();
              }}
            />
          ) : rightTab === 'inspector' ? (
            <div className="flex-1 overflow-y-auto p-3 space-y-4 text-[12px]">
              {selectedNode ? (
                <>
                  {selectedNode.type === 'text3d' && selectedNode.text3d ? (
                    <section className="space-y-1.5">
                      <h2 className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-secondary)] m-0">
                        3D Extruded Text
                      </h2>
                      <input
                        type="text"
                        disabled={readOnly}
                        value={selectedNode.text3d.text}
                        onChange={(e) =>
                          editor.commands.execute({
                            type: 'updateObjects',
                            patches: [
                              {
                                id: selectedNode.id,
                                patch: {
                                  text3d: { ...selectedNode.text3d!, text: e.target.value || 'NOVA' },
                                },
                              },
                            ],
                          })
                        }
                        className="w-full h-7 px-2 rounded border border-[var(--border)] bg-[var(--bg-app)] text-[11px]"
                      />
                    </section>
                  ) : null}

                  <section className="space-y-2">
                    <h2 className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-secondary)] m-0">
                      Transform — {selectedNode.name}
                    </h2>
                    {(['position', 'rotation', 'scale'] as const).map((field) => (
                      <div key={field} className="grid grid-cols-4 items-center gap-1">
                        <span className="text-[11px] text-[var(--text-secondary)] capitalize">
                          {field}
                        </span>
                        {[0, 1, 2].map((axis) => (
                          <input
                            key={axis}
                            type="number"
                            step={field === 'rotation' ? 0.1 : 0.25}
                            disabled={readOnly}
                            value={Number(selectedNode[field][axis]?.toFixed(2) ?? 0)}
                            onChange={(e) => {
                              const nextVec: [number, number, number] = [
                                selectedNode[field][0],
                                selectedNode[field][1],
                                selectedNode[field][2],
                              ];
                              nextVec[axis] = Number(e.target.value) || 0;
                              editor.commands.execute({
                                type: 'updateObjects',
                                patches: [{ id: selectedNode.id, patch: { [field]: nextVec } }],
                              });
                            }}
                            className="h-7 px-1.5 rounded border border-[var(--border)] bg-[var(--bg-app)] text-[11px]"
                          />
                        ))}
                      </div>
                    ))}
                  </section>

                  {selectedNode.type !== 'light' && selectedNode.type !== 'camera' ? (
                    <section className="space-y-2 pt-3 border-t border-[var(--border)]">
                      <div className="flex items-center justify-between">
                        <h2 className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-secondary)] m-0">
                          PBR Material
                        </h2>
                        {!readOnly ? (
                          <div className="flex gap-1">
                            {MATERIAL_PRESETS.map((preset) => (
                              <button
                                key={preset.label}
                                type="button"
                                onClick={() =>
                                  editor.commands.execute({
                                    type: 'setMaterial',
                                    nodeId: selectedNode.id,
                                    material: preset.patch,
                                  })
                                }
                                className="px-1.5 py-0.5 rounded border border-[var(--border)] bg-[var(--bg-app)] hover:border-[var(--accent)] text-[10px] cursor-pointer"
                              >
                                {preset.label}
                              </button>
                            ))}
                          </div>
                        ) : null}
                      </div>
                      <label className="flex items-center justify-between">
                        <span className="text-[11px] text-[var(--text-secondary)]">Color</span>
                        <input
                          type="color"
                          disabled={readOnly}
                          value={selectedNode.material?.color ?? '#7C5CFF'}
                          onChange={(e) =>
                            editor.commands.execute({
                              type: 'setMaterial',
                              nodeId: selectedNode.id,
                              material: { color: e.target.value },
                            })
                          }
                          className="w-10 h-6 bg-transparent cursor-pointer"
                        />
                      </label>
                      {(['metalness', 'roughness', 'transmission', 'emissiveIntensity'] as const).map(
                        (prop) => (
                          <label key={prop} className="block space-y-0.5">
                            <div className="flex justify-between text-[11px] text-[var(--text-secondary)]">
                              <span className="capitalize">{prop}</span>
                              <span>{(selectedNode.material?.[prop] ?? 0).toFixed(2)}</span>
                            </div>
                            <input
                              type="range"
                              min={0}
                              max={prop === 'emissiveIntensity' ? 5 : 1}
                              step={0.05}
                              disabled={readOnly}
                              value={selectedNode.material?.[prop] ?? 0}
                              onChange={(e) =>
                                editor.commands.execute({
                                  type: 'setMaterial',
                                  nodeId: selectedNode.id,
                                  material: { [prop]: Number(e.target.value) },
                                })
                              }
                              className="w-full accent-[var(--accent)]"
                            />
                          </label>
                        ),
                      )}

                      {/* Live 2D -> 3D Frame Texture Bridge */}
                      {!readOnly ? (
                        <div className="pt-2 border-t border-[var(--border)] space-y-1.5">
                          <span className="text-[11px] font-semibold text-[var(--text-secondary)] flex items-center gap-1">
                            <ImageIcon className="w-3 h-3 text-[var(--accent-2)]" aria-hidden="true" />
                            2D Frame → 3D Texture
                          </span>
                          {bridgeProjects.length > 0 ? (
                            <div className="space-y-1">
                              <select
                                value={selected2DProject}
                                onChange={(e) => {
                                  setSelected2DProject(e.target.value);
                                  const proj = bridgeProjects.find((p) => p.projectId === e.target.value);
                                  setSelected2DFrame(proj?.frames[0]?.id ?? '');
                                }}
                                className="w-full h-7 rounded border border-[var(--border)] bg-[var(--bg-app)] px-1.5 text-[11px]"
                              >
                                {bridgeProjects.map((p) => (
                                  <option key={p.projectId} value={p.projectId}>
                                    {p.projectName}
                                  </option>
                                ))}
                              </select>
                              <div className="flex gap-1">
                                <select
                                  value={selected2DFrame}
                                  onChange={(e) => setSelected2DFrame(e.target.value)}
                                  className="flex-1 min-w-0 h-7 rounded border border-[var(--border)] bg-[var(--bg-app)] px-1.5 text-[11px]"
                                >
                                  {(active2DProjectObj?.frames ?? []).map((f) => (
                                    <option key={f.id} value={f.id}>
                                      {f.name} ({f.width}×{f.height})
                                    </option>
                                  ))}
                                </select>
                                <Button
                                  size="sm"
                                  variant="secondary"
                                  disabled={!selected2DFrame}
                                  loading={applyingTexture}
                                  onClick={() => void handleApply2DTexture()}
                                  title="Apply / Refresh live 2D Frame texture"
                                >
                                  <RefreshCw className="w-3 h-3" aria-hidden="true" />
                                </Button>
                              </div>
                            </div>
                          ) : (
                            <p className="text-[10px] text-[var(--text-secondary)] m-0">
                              No 2D Frames available in workspace yet.
                            </p>
                          )}
                        </div>
                      ) : null}
                    </section>
                  ) : null}

                  <section className="space-y-2 pt-3 border-t border-[var(--border)]">
                    <h2 className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-secondary)] m-0">
                      Rapier3D Physics
                    </h2>
                    <label className="flex items-center justify-between gap-2">
                      <span className="text-[11px] text-[var(--text-secondary)]">Body Type</span>
                      <select
                        disabled={readOnly}
                        value={selectedNode.physics?.type ?? 'none'}
                        onChange={(e) =>
                          editor.commands.execute({
                            type: 'setPhysics',
                            nodeId: selectedNode.id,
                            physics: { type: e.target.value as PhysicsBodyType },
                          })
                        }
                        className="h-7 rounded border border-[var(--border)] bg-[var(--bg-app)] px-2 text-[11px]"
                      >
                        <option value="none">None</option>
                        <option value="dynamic">Dynamic (Falls)</option>
                        <option value="static">Static (Floor/Wall)</option>
                        <option value="kinematic">Kinematic</option>
                      </select>
                    </label>
                    <label className="flex items-center justify-between gap-2">
                      <span className="text-[11px] text-[var(--text-secondary)]">Collider</span>
                      <select
                        disabled={readOnly}
                        value={selectedNode.physics?.collider ?? 'box'}
                        onChange={(e) =>
                          editor.commands.execute({
                            type: 'setPhysics',
                            nodeId: selectedNode.id,
                            physics: { collider: e.target.value as PhysicsCollider },
                          })
                        }
                        className="h-7 rounded border border-[var(--border)] bg-[var(--bg-app)] px-2 text-[11px]"
                      >
                        <option value="box">Box</option>
                        <option value="sphere">Sphere</option>
                        <option value="hull">Convex Hull</option>
                        <option value="trimesh">TriMesh</option>
                      </select>
                    </label>
                    {!readOnly && dynamicNodes.length >= 2 ? (
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => {
                          const other = dynamicNodes.find((n) => n.id !== selectedNode.id);
                          if (!other) return;
                          editor.commands.execute({
                            type: 'setJoints',
                            joints: [
                              ...(state.environment.joints ?? []),
                              {
                                id: `j-${Date.now().toString(36)}`,
                                kind: 'revolute',
                                bodyA: selectedNode.id,
                                bodyB: other.id,
                                anchorA: [0, 0, 0],
                                anchorB: [0, 1, 0],
                              },
                            ],
                          });
                          pushToast({
                            title: 'Revolute Joint linked',
                            description: `${selectedNode.name} ↔ ${other.name}`,
                            tone: 'info',
                          });
                        }}
                      >
                        <Link2 className="w-3 h-3 mr-1" aria-hidden="true" />
                        Link Hinge Joint
                      </Button>
                    ) : null}
                  </section>
                </>
              ) : (
                <div className="space-y-3">
                  <p className="text-[12px] text-[var(--text-secondary)] m-0">
                    Select any 3D object or adjust World Lighting, HDRI &amp; Post-FX below.
                  </p>
                  <section className="space-y-2 pt-3 border-t border-[var(--border)]">
                    <h2 className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-secondary)] m-0">
                      Environment, IBL &amp; Bloom FX
                    </h2>
                    <label className="flex items-center justify-between gap-2">
                      <span className="text-[11px] text-[var(--text-secondary)]">HDRI Lighting</span>
                      <select
                        disabled={readOnly}
                        value={state.environment.hdriPreset}
                        onChange={(e) =>
                          editor.commands.execute({
                            type: 'updateEnvironment',
                            patch: { hdriPreset: e.target.value as HdriPreset },
                          })
                        }
                        className="h-7 rounded border border-[var(--border)] bg-[var(--bg-app)] px-2 text-[11px]"
                      >
                        <option value="studio">Studio Softbox</option>
                        <option value="sunset">Golden Sunset</option>
                        <option value="night">Sci-Fi Night</option>
                        <option value="warehouse">Warehouse</option>
                        <option value="none">Off</option>
                      </select>
                    </label>
                    <label className="flex items-center justify-between">
                      <span className="text-[11px] text-[var(--text-secondary)]">Sky Color</span>
                      <input
                        type="color"
                        disabled={readOnly}
                        value={state.environment.backgroundColor ?? DEFAULT_SCENE3D_ENV.backgroundColor}
                        onChange={(e) =>
                          editor.commands.execute({
                            type: 'updateEnvironment',
                            patch: { backgroundColor: e.target.value },
                          })
                        }
                        className="w-10 h-6 bg-transparent cursor-pointer"
                      />
                    </label>
                    <label className="flex items-center justify-between gap-2">
                      <span className="text-[11px] text-[var(--text-secondary)]">Studio Backdrop</span>
                      <input
                        type="checkbox"
                        disabled={readOnly}
                        checked={state.environment.studioBackdrop !== false}
                        onChange={(e) =>
                          editor.commands.execute({
                            type: 'updateEnvironment',
                            patch: { studioBackdrop: e.target.checked },
                          })
                        }
                        className="accent-[var(--accent)]"
                      />
                    </label>
                    <label className="block space-y-0.5">
                      <div className="flex justify-between text-[11px] text-[var(--text-secondary)]">
                        <span>HDRI Rotation</span>
                        <span>{Math.round(state.environment.hdriRotation ?? 0)}°</span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={360}
                        step={5}
                        disabled={readOnly}
                        value={state.environment.hdriRotation ?? 0}
                        onChange={(e) =>
                          editor.commands.execute({
                            type: 'updateEnvironment',
                            patch: { hdriRotation: Number(e.target.value) },
                          })
                        }
                        className="w-full accent-[var(--accent)]"
                      />
                    </label>
                    <label className="block space-y-0.5">
                      <div className="flex justify-between text-[11px] text-[var(--text-secondary)]">
                        <span>Exposure</span>
                        <span>{(state.environment.exposure ?? 1.0).toFixed(2)}</span>
                      </div>
                      <input
                        type="range"
                        min={0.5}
                        max={1.8}
                        step={0.05}
                        disabled={readOnly}
                        value={state.environment.exposure ?? 1.0}
                        onChange={(e) =>
                          editor.commands.execute({
                            type: 'updateEnvironment',
                            patch: { exposure: Number(e.target.value) },
                          })
                        }
                        className="w-full accent-[var(--accent)]"
                      />
                    </label>
                    <label className="flex items-center justify-between gap-2">
                      <span className="text-[11px] text-[var(--text-secondary)]">Bloom Glow</span>
                      <input
                        type="checkbox"
                        disabled={readOnly}
                        checked={Boolean(state.environment.postProcessing?.bloomEnabled)}
                        onChange={(e) =>
                          editor.commands.execute({
                            type: 'setPostProcessing',
                            postProcessing: {
                              bloomEnabled: e.target.checked,
                              bloomStrength: state.environment.postProcessing?.bloomStrength ?? 0.28,
                              bloomThreshold: state.environment.postProcessing?.bloomThreshold ?? 0.9,
                              dofEnabled: false,
                              focusDistance: 8,
                              vignette: false,
                            },
                          })
                        }
                        className="accent-[var(--accent)]"
                      />
                    </label>
                    {state.environment.postProcessing?.bloomEnabled ? (
                      <>
                        <label className="block space-y-0.5">
                          <div className="flex justify-between text-[11px] text-[var(--text-secondary)]">
                            <span>Bloom Strength</span>
                            <span>
                              {(state.environment.postProcessing?.bloomStrength ?? 0.28).toFixed(2)}
                            </span>
                          </div>
                          <input
                            type="range"
                            min={0}
                            max={1.5}
                            step={0.02}
                            disabled={readOnly}
                            value={state.environment.postProcessing?.bloomStrength ?? 0.28}
                            onChange={(e) =>
                              editor.commands.execute({
                                type: 'setPostProcessing',
                                postProcessing: {
                                  bloomEnabled: true,
                                  bloomStrength: Number(e.target.value),
                                  bloomThreshold:
                                    state.environment.postProcessing?.bloomThreshold ?? 0.9,
                                  dofEnabled: false,
                                  focusDistance: 8,
                                  vignette: false,
                                },
                              })
                            }
                            className="w-full accent-[var(--accent)]"
                          />
                        </label>
                        <label className="block space-y-0.5">
                          <div className="flex justify-between text-[11px] text-[var(--text-secondary)]">
                            <span>Bloom Threshold</span>
                            <span>
                              {(state.environment.postProcessing?.bloomThreshold ?? 0.9).toFixed(2)}
                            </span>
                          </div>
                          <input
                            type="range"
                            min={0.5}
                            max={1.4}
                            step={0.02}
                            disabled={readOnly}
                            value={state.environment.postProcessing?.bloomThreshold ?? 0.9}
                            onChange={(e) =>
                              editor.commands.execute({
                                type: 'setPostProcessing',
                                postProcessing: {
                                  bloomEnabled: true,
                                  bloomStrength:
                                    state.environment.postProcessing?.bloomStrength ?? 0.28,
                                  bloomThreshold: Number(e.target.value),
                                  dofEnabled: false,
                                  focusDistance: 8,
                                  vignette: false,
                                },
                              })
                            }
                            className="w-full accent-[var(--accent)]"
                          />
                        </label>
                      </>
                    ) : null}
                    {!readOnly ? (
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => {
                          editor.commands.execute({
                            type: 'setForces',
                            forces: [
                              {
                                id: `exp-${Date.now().toString(36)}`,
                                kind: 'explosion',
                                position: [0, 0.5, 0],
                                strength: 10,
                                radius: 10,
                                triggerFrame: 3,
                              },
                            ],
                          });
                          pushToast({
                            title: 'Added Radial Explosion Impulse',
                            description: 'Fires at physics frame 3.',
                            tone: 'info',
                          });
                        }}
                      >
                        <Flame className="w-3 h-3 mr-1 text-amber-400" aria-hidden="true" />
                        Add Explosion Force
                      </Button>
                    ) : null}
                  </section>
                </div>
              )}
            </div>
          ) : (
            /* AI Director Chat Tab */
            <div className="flex-1 min-h-0 flex flex-col p-2.5 gap-2">
              <div className="space-y-1.5 text-[11px]">
                <label className="flex items-center justify-between gap-2">
                  <span className="text-[var(--text-secondary)]">Provider</span>
                  <select
                    value={aiProvider}
                    onChange={(e) => setAiProvider(e.target.value as AiChatProvider)}
                    className="h-7 rounded border border-[var(--border)] bg-[var(--bg-app)] px-2 text-[11px]"
                  >
                    <option value="builtin">Built-in Director (No Key)</option>
                    <option value="ollama">Local Ollama / LM Studio</option>
                    <option value="openai">OpenAI (GPT)</option>
                    <option value="gemini">Google Gemini</option>
                  </select>
                </label>

                {aiProvider !== 'builtin' ? (
                  <div className="grid grid-cols-1 gap-1">
                    <input
                      type="text"
                      placeholder="Model (e.g. qwen2.5:14b, gpt-4o-mini, gemini-2.5-flash)"
                      value={aiModel}
                      onChange={(e) => setAiModel(e.target.value)}
                      className="h-7 px-2 rounded border border-[var(--border)] bg-[var(--bg-app)] text-[11px]"
                    />
                    {aiProvider === 'ollama' || aiProvider === 'openai' ? (
                      <div className="flex gap-1">
                        <input
                          type="url"
                          placeholder="Base URL (http://127.0.0.1:11434/v1)"
                          value={aiBaseUrl}
                          onChange={(e) => setAiBaseUrl(e.target.value)}
                          className="flex-1 min-w-0 h-7 px-2 rounded border border-[var(--border)] bg-[var(--bg-app)] text-[11px]"
                        />
                        {aiProvider === 'ollama' ? (
                          <button
                            type="button"
                            onClick={() =>
                              void detectLocalOllamaModels(aiBaseUrl).then((models) => {
                                setOllamaModels(models);
                                if (models[0] && !aiModel) setAiModel(models[0]);
                                pushToast({
                                  title: models.length
                                    ? `Detected ${models.length} local Ollama model(s)`
                                    : 'No local Ollama models detected',
                                  tone: models.length ? 'success' : 'info',
                                });
                              })
                            }
                            className="px-2 h-7 rounded border border-[var(--border)] bg-[var(--bg-app)] hover:border-[var(--accent)] text-[10px] cursor-pointer"
                            title="Detect local Ollama models via Desktop/Web"
                          >
                            Scan
                          </button>
                        ) : null}
                      </div>
                    ) : null}
                    {aiProvider === 'ollama' && ollamaModels.length > 0 ? (
                      <select
                        value={aiModel}
                        onChange={(e) => setAiModel(e.target.value)}
                        className="h-7 px-2 rounded border border-[var(--border)] bg-[var(--bg-app)] text-[11px]"
                      >
                        {ollamaModels.map((m) => (
                          <option key={m} value={m}>
                            {m}
                          </option>
                        ))}
                      </select>
                    ) : null}
                    {aiProvider !== 'ollama' ? (
                      <input
                        type="password"
                        placeholder="API Key (optional if set on server)"
                        value={aiApiKey}
                        onChange={(e) => setAiApiKey(e.target.value)}
                        className="h-7 px-2 rounded border border-[var(--border)] bg-[var(--bg-app)] text-[11px]"
                      />
                    ) : null}
                  </div>
                ) : null}
              </div>

              <div className="flex-1 overflow-y-auto space-y-2 rounded border border-[var(--border)] bg-[var(--bg-app)] p-2">
                {chatLog.map((msg) => (
                  <div
                    key={msg.id}
                    className={`rounded p-2 text-[11px] whitespace-pre-wrap ${
                      msg.role === 'user'
                        ? 'bg-[var(--accent)]/20 text-[var(--text-primary)] ml-4'
                        : 'bg-[var(--bg-panel)] text-[var(--text-secondary)] mr-2 border border-[var(--border)]'
                    }`}
                  >
                    {msg.text}
                  </div>
                ))}
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void handleSendAiChat();
                }}
                className="flex gap-1.5"
              >
                <input
                  type="text"
                  disabled={readOnly || aiBusy}
                  placeholder='vd: Tạo chữ 3D "NOVA" & domino...'
                  value={aiPrompt}
                  onChange={(e) => setAiPrompt(e.target.value)}
                  className="flex-1 min-w-0 h-8 px-2.5 rounded border border-[var(--border)] bg-[var(--bg-app)] text-[12px]"
                />
                <Button
                  type="submit"
                  size="sm"
                  variant="primary"
                  loading={aiBusy}
                  disabled={readOnly || !aiPrompt.trim()}
                >
                  <Send className="w-3.5 h-3.5" aria-hidden="true" />
                </Button>
              </form>
            </div>
          )}
        </aside>
      </div>

      {/* Bottom Film & Audio Timeline */}
      <Timeline3DPanel
        nodes={state.nodes}
        selectedId={state.selectedId}
        environment={state.environment}
        currentFrame={state.currentFrame}
        isPlaying={isPlayingTimeline}
        readOnly={readOnly}
        keyframeEasing={keyframeEasing}
        lastBakedCollisions={lastBakedCollisions}
        onKeyframeEasingChange={setKeyframeEasing}
        onSelectNode={(id) => editor.select(id)}
        onFrameChange={(f) => editor.setCurrentFrame(f)}
        onTogglePlay={() => setIsPlayingTimeline((v) => !v)}
        onAddKeyframe={recordKeyframeAtCurrentFrame}
        onUpdateEnvironment={(patch) =>
          editor.commands.execute({ type: 'updateEnvironment', patch })
        }
        onAddCameraCut={(cameraNodeId) => {
          const prev = state.environment.cameraCuts ?? [];
          editor.commands.execute({
            type: 'setCameraCuts',
            cameraCuts: [
              ...prev,
              {
                id: `cut-${Date.now().toString(36)}`,
                startFrame: state.currentFrame,
                endFrame: Math.min(state.environment.durationFrames, state.currentFrame + 45),
                cameraNodeId,
              },
            ],
          });
        }}
        onDeleteCameraCut={(cutId) => {
          const prev = state.environment.cameraCuts ?? [];
          editor.commands.execute({
            type: 'setCameraCuts',
            cameraCuts: prev.filter((c) => c.id !== cutId),
          });
        }}
        onAddImpactAudioTrack={() => {
          const prev = state.environment.audioTracks ?? [];
          const impacts = lastBakedCollisions.length > 0 ? lastBakedCollisions : [12, 36];
          editor.commands.execute({
            type: 'setAudioTracks',
            audioTracks: [
              ...prev,
              {
                id: `sfx-${Date.now().toString(36)}`,
                name: 'Impact SFX',
                kind: 'sfx',
                startFrame: 0,
                volume: 0.9,
                muted: false,
                proceduralImpactFrames: impacts,
              },
            ],
          });
          pushToast({
            title: 'Added Impact SFX Audio Track',
            description: `${impacts.length} synthesized collision sound(s) ready for MP4 muxing.`,
            tone: 'success',
          });
        }}
        onUploadAudioFile={(file) => void handleAudioUpload(file)}
        onToggleAudioMute={(trackId) => {
          const prev = state.environment.audioTracks ?? [];
          editor.commands.execute({
            type: 'setAudioTracks',
            audioTracks: prev.map((t) => (t.id === trackId ? { ...t, muted: !t.muted } : t)),
          });
        }}
        onDeleteAudioTrack={(trackId) => {
          const prev = state.environment.audioTracks ?? [];
          editor.commands.execute({
            type: 'setAudioTracks',
            audioTracks: prev.filter((t) => t.id !== trackId),
          });
        }}
      />

      <Export3DDialog
        open={exportOpen}
        onClose={() => setExportOpen(false)}
        projectId={projectId}
        projectName={projectName}
        environment={state.environment}
        renderer={rendererRef.current}
      />
    </div>
  );
}
