'use client';

import { useEffect, useState } from 'react';
import { Check, MessageSquare, Send, Trash2, X } from 'lucide-react';
import type { CommentThreadDto, Role, Scene3DNode } from '@nova/shared';
import { can } from '@nova/shared';
import { Button } from '@nova/ui';
import type { ThreeSceneRenderer } from '@nova/editor-three';

export interface SpatialComments3DProps {
  threads: readonly CommentThreadDto[];
  nodes: readonly Scene3DNode[];
  selectedId: string | null;
  role: Role;
  currentUserId?: string;
  renderer: ThreeSceneRenderer | null;
  drawerOpen: boolean;
  onCloseDrawer: () => void;
  onCreateThread: (input: {
    x: number;
    y: number;
    z?: number;
    nodeId?: string;
    body: string;
  }) => Promise<void>;
  onReplyThread: (threadId: string, body: string) => Promise<void>;
  onResolveThread: (threadId: string, resolved: boolean) => Promise<void>;
  onDeleteThread: (threadId: string) => Promise<void>;
}

interface ProjectedPin {
  thread: CommentThreadDto;
  screenX: number;
  screenY: number;
}

export function SpatialComments3D({
  threads,
  nodes,
  selectedId,
  role,
  currentUserId,
  renderer,
  drawerOpen,
  onCloseDrawer,
  onCreateThread,
  onReplyThread,
  onResolveThread,
  onDeleteThread,
}: SpatialComments3DProps) {
  const [pins, setPins] = useState<ProjectedPin[]>([]);
  const [activeThreadId, setActiveThreadId] = useState<string | null>(null);
  const [newCommentBody, setNewCommentBody] = useState('');
  const [replyDraft, setReplyDraft] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const canComment = can(role, 'comment.create');
  const canResolve = can(role, 'comment.resolve');

  // Re-project 3D pins into screen coordinates during camera motion
  useEffect(() => {
    let raf = 0;
    const spatialThreads = threads.filter((t) => t.z !== null && t.z !== undefined && !t.resolvedAt);

    const tick = () => {
      if (renderer && spatialThreads.length > 0) {
        const next: ProjectedPin[] = [];
        for (const t of spatialThreads) {
          const projected = renderer.projectWorldToScreen([t.x, t.y, t.z ?? 0]);
          if (projected && projected.visible) {
            next.push({ thread: t, screenX: projected.x, screenY: projected.y });
          }
        }
        setPins(next);
      } else {
        setPins([]);
      }
      raf = window.requestAnimationFrame(tick);
    };

    raf = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(raf);
  }, [renderer, threads]);

  const handlePinComment = async () => {
    if (!newCommentBody.trim() || !canComment || submitting) return;
    const selected = nodes.find((n) => n.id === selectedId);
    const pos = selected ? selected.position : [0, 1.5, 0];
    setSubmitting(true);
    try {
      await onCreateThread({
        x: pos[0]!,
        y: pos[1]!,
        z: pos[2]!,
        nodeId: selected?.id,
        body: newCommentBody.trim(),
      });
      setNewCommentBody('');
    } finally {
      setSubmitting(false);
    }
  };

  const activeThread = threads.find((t) => t.id === activeThreadId) ?? null;

  return (
    <>
      {/* Live 3D Projected Pins */}
      {pins.map(({ thread, screenX, screenY }, idx) => (
        <button
          key={thread.id}
          type="button"
          onClick={() => setActiveThreadId(thread.id)}
          style={{ left: `${screenX}px`, top: `${screenY}px` }}
          className="absolute -translate-x-1/2 -translate-y-1/2 z-10 w-6 h-6 rounded-full bg-[var(--accent)] text-white text-[10px] font-bold shadow-lg border border-white/70 flex items-center justify-center hover:scale-110 cursor-pointer"
          title={thread.messages[0]?.body ?? '3D Review Comment'}
        >
          {idx + 1}
        </button>
      ))}

      {/* Slide-out Spatial Comments Drawer */}
      {drawerOpen ? (
        <div className="absolute top-2 right-2 bottom-2 w-72 z-20 rounded-[var(--radius-panel)] border border-[var(--border)] bg-[var(--bg-panel)]/95 backdrop-blur shadow-2xl flex flex-col">
          <div className="h-10 px-3 border-b border-[var(--border)] flex items-center justify-between">
            <span className="text-[12px] font-semibold flex items-center gap-1.5">
              <MessageSquare className="w-3.5 h-3.5 text-[var(--accent-2)]" aria-hidden="true" />
              3D Spatial Comments ({threads.length})
            </span>
            <button
              type="button"
              aria-label="Close comments"
              onClick={onCloseDrawer}
              className="text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>

          {canComment ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void handlePinComment();
              }}
              className="p-2.5 border-b border-[var(--border)] space-y-1.5"
            >
              <p className="text-[10px] text-[var(--text-secondary)] m-0">
                Pinning on:{' '}
                <strong className="text-[var(--text-primary)]">
                  {nodes.find((n) => n.id === selectedId)?.name ?? 'Origin (0, 1.5, 0)'}
                </strong>
              </p>
              <div className="flex gap-1.5">
                <input
                  type="text"
                  placeholder="Leave 3D review note…"
                  value={newCommentBody}
                  onChange={(e) => setNewCommentBody(e.target.value)}
                  className="flex-1 min-w-0 h-7 px-2 rounded border border-[var(--border)] bg-[var(--bg-app)] text-[11px]"
                />
                <Button
                  type="submit"
                  size="sm"
                  variant="primary"
                  loading={submitting}
                  disabled={!newCommentBody.trim()}
                >
                  <Send className="w-3 h-3" aria-hidden="true" />
                </Button>
              </div>
            </form>
          ) : null}

          <div className="flex-1 overflow-y-auto p-2 space-y-2">
            {threads.length === 0 ? (
              <p className="text-[11px] text-[var(--text-secondary)] p-2">
                Select any 3D object and post a note to pin feedback in 3D space.
              </p>
            ) : (
              threads.map((t) => {
                const isSelected = activeThread?.id === t.id;
                const first = t.messages[0];
                return (
                  <div
                    key={t.id}
                    onClick={() => setActiveThreadId(t.id)}
                    className={`rounded p-2 border text-[11px] space-y-1.5 cursor-pointer ${
                      isSelected
                        ? 'border-[var(--accent)] bg-[var(--accent)]/10'
                        : 'border-[var(--border)] bg-[var(--bg-app)]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="font-semibold text-[var(--text-primary)]">
                        {first?.author.name ?? 'Collaborator'}
                      </span>
                      <div className="flex items-center gap-1">
                        {canResolve ? (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              void onResolveThread(t.id, !t.resolvedAt);
                            }}
                            title={t.resolvedAt ? 'Reopen' : 'Resolve'}
                            className="text-[var(--text-secondary)] hover:text-emerald-400 cursor-pointer"
                          >
                            <Check className="w-3 h-3" aria-hidden="true" />
                          </button>
                        ) : null}
                        {t.createdById === currentUserId || role === 'OWNER' ? (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              void onDeleteThread(t.id);
                            }}
                            title="Delete thread"
                            className="text-[var(--text-secondary)] hover:text-rose-400 cursor-pointer"
                          >
                            <Trash2 className="w-3 h-3" aria-hidden="true" />
                          </button>
                        ) : null}
                      </div>
                    </div>
                    {t.messages.map((m) => (
                      <p key={m.id} className="m-0 text-[var(--text-secondary)]">
                        {m.body}
                      </p>
                    ))}
                    {t.z !== null && t.z !== undefined ? (
                      <p className="m-0 text-[9px] font-mono text-[var(--accent-2)]">
                        ({t.x.toFixed(1)}, {t.y.toFixed(1)}, {t.z.toFixed(1)})
                      </p>
                    ) : null}
                    {isSelected && canComment ? (
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          if (!replyDraft.trim()) return;
                          void onReplyThread(t.id, replyDraft.trim()).then(() =>
                            setReplyDraft(''),
                          );
                        }}
                        className="flex gap-1 pt-1"
                      >
                        <input
                          type="text"
                          placeholder="Reply…"
                          value={replyDraft}
                          onChange={(e) => setReplyDraft(e.target.value)}
                          className="flex-1 min-w-0 h-6 px-1.5 rounded border border-[var(--border)] bg-[var(--bg-panel)] text-[11px]"
                        />
                        <Button type="submit" size="sm" variant="secondary">
                          Send
                        </Button>
                      </form>
                    ) : null}
                  </div>
                );
              })
            )}
          </div>
        </div>
      ) : null}
    </>
  );
}
