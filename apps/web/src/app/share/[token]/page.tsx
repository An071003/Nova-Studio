'use client';

import { use, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { HocuspocusProvider, HocuspocusProviderWebsocket } from '@hocuspocus/provider';
import { Eye } from 'lucide-react';
import * as Y from 'yjs';
import { DEFAULT_PAGE_ID, type ProjectKind, type ViewportState } from '@nova/shared';
import { Editor } from '@nova/editor-core';
import { Scene3DEditor } from '@nova/scene3d-core';
import type { ThreeSceneRenderer } from '@nova/editor-three';
import { Badge, Button } from '@nova/ui';
import { NovaLogo } from '../../../components/NovaLogo';
import { CanvasStage } from '../../../components/editor/CanvasStage';
import { apiClient, NovaApiError } from '../../../lib/api';

export default function PublicSharePage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = use(params);
  const [projectName, setProjectName] = useState<string | null>(null);
  const [projectKind, setProjectKind] = useState<ProjectKind>('CANVAS_2D');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [viewport, setViewport] = useState<ViewportState>({ x: 0, y: 0, zoom: 1 });
  const [editor, setEditor] = useState<Editor | null>(null);
  const stageWrapperRef = useRef<HTMLDivElement>(null);

  const doc = useMemo(() => new Y.Doc(), [token]);

  useEffect(() => {
    let cancelled = false;
    let instance: Editor | null = null;
    let scene3dEditor: Scene3DEditor | null = null;
    let threeRenderer: ThreeSceneRenderer | null = null;
    let provider: HocuspocusProvider | null = null;
    let socket: HocuspocusProviderWebsocket | null = null;

    const init = async () => {
      try {
        const resolved = await apiClient.resolvePublicShare(token);
        if (cancelled) return;
        setProjectName(resolved.project.name);
        setProjectKind(resolved.project.kind ?? 'CANVAS_2D');

        socket = new HocuspocusProviderWebsocket({
          url: resolved.realtimeUrl,
          autoConnect: false,
          minDelay: 250,
          delay: 500,
        });
        provider = new HocuspocusProvider({
          websocketProvider: socket,
          name: `project:${resolved.project.id}`,
          document: doc,
          token: resolved.realtimeTicket,
        });
        provider.attach();

        if (resolved.project.kind === 'STUDIO_3D') {
          scene3dEditor = new Scene3DEditor({
            doc,
            userId: 'guest-viewer',
            readOnly: true,
          });
          setLoading(false);
          void socket.connect();
          const mod = await import('@nova/editor-three');
          if (cancelled || !stageWrapperRef.current) return;
          threeRenderer = new mod.ThreeSceneRenderer(scene3dEditor, { readOnly: true });
          threeRenderer.mount(stageWrapperRef.current);
          return;
        }

        instance = new Editor({
          doc,
          userId: 'guest-viewer',
          userName: 'Guest',
          userColor: '#94A3B8',
          awareness: provider.awareness ?? undefined,
          readOnly: true,
          pageId: DEFAULT_PAGE_ID,
          getViewportSize: () => ({
            width: stageWrapperRef.current?.clientWidth || 1200,
            height: stageWrapperRef.current?.clientHeight || 800,
          }),
        });

        instance.subscribe('viewport', (vp) => setViewport(vp));
        provider.on('synced', () => {
          if (!instance || cancelled) return;
          const all = instance.scene.getAllNodes(DEFAULT_PAGE_ID);
          if (all.length > 0) {
            instance.viewport.fitToNodes(all, {
              width: stageWrapperRef.current?.clientWidth || 1200,
              height: stageWrapperRef.current?.clientHeight || 800,
            });
          }
        });

        setEditor(instance);
        setLoading(false);
        void socket.connect();
      } catch (err) {
        if (cancelled) return;
        setErrorMsg(
          err instanceof NovaApiError
            ? err.message
            : 'This public share link is invalid or has been disabled.',
        );
        setLoading(false);
      }
    };

    void init();

    return () => {
      cancelled = true;
      threeRenderer?.destroy();
      scene3dEditor?.destroy();
      instance?.destroy();
      provider?.destroy();
      socket?.destroy();
    };
  }, [doc, token]);

  if (loading) {
    return (
      <main className="h-screen w-screen bg-[var(--bg-app)] flex items-center justify-center text-[var(--text-secondary)]">
        <p className="text-[14px]">Opening shared design…</p>
      </main>
    );
  }

  if (errorMsg || !projectName) {
    return (
      <main className="h-screen w-screen bg-[var(--bg-app)] flex items-center justify-center p-6">
        <div className="max-w-md w-full rounded-[var(--radius-panel)] border border-[var(--border)] bg-[var(--bg-panel)] p-6 text-center">
          <h1 className="text-[18px] font-semibold text-[var(--text-primary)] m-0">
            Shared design unavailable
          </h1>
          <p className="mt-2 text-[13px] text-[var(--text-secondary)]">
            {errorMsg ?? 'This link may have expired or been turned off by the owner.'}
          </p>
          <div className="mt-4 flex justify-center">
            <Link href="/login">
              <Button variant="primary">Sign in to NOVA STUDIO</Button>
            </Link>
          </div>
        </div>
      </main>
    );
  }

  return (
    <div className="h-screen w-screen overflow-hidden flex flex-col bg-[var(--bg-app)] text-[var(--text-primary)]">
      <header className="h-12 shrink-0 border-b border-[var(--border)] bg-[var(--bg-panel)] px-4 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <NovaLogo compact />
          <span aria-hidden="true" className="text-[var(--border-strong)]">
            /
          </span>
          <h1 className="text-[13px] font-semibold text-[var(--text-primary)] truncate m-0">
            {projectName}
          </h1>
          <Badge variant="warning">
            <Eye className="w-3 h-3 mr-1 inline" aria-hidden="true" />
            Public Read-only
          </Badge>
        </div>

        <Link href="/login">
          <Button size="sm" variant="primary">
            Open in NOVA STUDIO
          </Button>
        </Link>
      </header>

      <main ref={stageWrapperRef} className="flex-1 min-w-0 min-h-0 flex">
        {projectKind === 'STUDIO_3D' ? null : editor ? (
          <CanvasStage
            editor={editor}
            zoom={viewport.zoom}
            readOnly
            onRendererReady={() => {}}
          />
        ) : null}
      </main>
    </div>
  );
}
