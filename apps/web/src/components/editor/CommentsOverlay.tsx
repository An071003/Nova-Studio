'use client';

import { useMemo, useState, type FormEvent, type MouseEvent } from 'react';
import { Check, MessageSquare, RotateCcw, Send, Trash2, X } from 'lucide-react';
import {
  can,
  colorForUserId,
  type CanvasNode,
  type CommentThreadDto,
  type Role,
  type ViewportState,
} from '@nova/shared';
import { Button } from '@nova/ui';

export interface CommentsOverlayProps {
  threads: CommentThreadDto[];
  nodes: CanvasNode[];
  viewport: ViewportState;
  role: Role;
  currentUserId?: string;
  commentMode: boolean;
  drawerOpen: boolean;
  onCloseDrawer: () => void;
  onExitCommentMode: () => void;
  onCreateThread: (input: { x: number; y: number; nodeId: string | null; body: string }) => Promise<void>;
  onReplyThread: (threadId: string, body: string) => Promise<void>;
  onResolveThread: (threadId: string, resolved: boolean) => Promise<void>;
  onDeleteThread: (threadId: string) => Promise<void>;
}

interface PendingPin {
  worldX: number;
  worldY: number;
  screenX: number;
  screenY: number;
  nodeId: string | null;
}

export function CommentsOverlay({
  threads,
  nodes,
  viewport,
  role,
  currentUserId,
  commentMode,
  drawerOpen,
  onCloseDrawer,
  onExitCommentMode,
  onCreateThread,
  onReplyThread,
  onResolveThread,
  onDeleteThread,
}: CommentsOverlayProps) {
  const [activeThreadId, setActiveThreadId] = useState<string | null>(null);
  const [pendingPin, setPendingPin] = useState<PendingPin | null>(null);
  const [draftBody, setDraftBody] = useState('');
  const [replyBody, setReplyBody] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [filter, setFilter] = useState<'open' | 'resolved'>('open');

  const nodeById = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);

  const resolveThreadScreenPos = (thread: CommentThreadDto): { x: number; y: number } => {
    const attachedNode = thread.nodeId ? nodeById.get(thread.nodeId) : undefined;
    const worldX = attachedNode ? attachedNode.x + thread.x : thread.x;
    const worldY = attachedNode ? attachedNode.y + thread.y : thread.y;
    return {
      x: worldX * viewport.zoom + viewport.x,
      y: worldY * viewport.zoom + viewport.y,
    };
  };

  const visiblePins = useMemo(
    () => threads.filter((t) => (filter === 'open' ? !t.resolvedAt : Boolean(t.resolvedAt))),
    [threads, filter],
  );

  const activeThread = useMemo(
    () => threads.find((t) => t.id === activeThreadId) ?? null,
    [threads, activeThreadId],
  );

  const handleCanvasClick = (e: MouseEvent<HTMLDivElement>) => {
    if (!commentMode) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const screenX = e.clientX - rect.left;
    const screenY = e.clientY - rect.top;
    const worldX = (screenX - viewport.x) / viewport.zoom;
    const worldY = (screenY - viewport.y) / viewport.zoom;

    // Attach to topmost node under pointer so pin moves with that node
    let hitNode: CanvasNode | null = null;
    for (let i = nodes.length - 1; i >= 0; i -= 1) {
      const n = nodes[i]!;
      if (!n.visible || n.type === 'group') continue;
      if (worldX >= n.x && worldX <= n.x + n.width && worldY >= n.y && worldY <= n.y + n.height) {
        hitNode = n;
        break;
      }
    }

    setActiveThreadId(null);
    setPendingPin({
      worldX: hitNode ? worldX - hitNode.x : worldX,
      worldY: hitNode ? worldY - hitNode.y : worldY,
      screenX,
      screenY,
      nodeId: hitNode?.id ?? null,
    });
    setDraftBody('');
  };

  const handleCreateSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!pendingPin || !draftBody.trim() || submitting) return;
    setSubmitting(true);
    try {
      await onCreateThread({
        x: pendingPin.worldX,
        y: pendingPin.worldY,
        nodeId: pendingPin.nodeId,
        body: draftBody.trim(),
      });
      setPendingPin(null);
      setDraftBody('');
      onExitCommentMode();
    } finally {
      setSubmitting(false);
    }
  };

  const handleReplySubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeThread || !replyBody.trim() || submitting) return;
    setSubmitting(true);
    try {
      await onReplyThread(activeThread.id, replyBody.trim());
      setReplyBody('');
    } finally {
      setSubmitting(false);
    }
  };

  const canManageThread = (thread: CommentThreadDto) =>
    can(role, 'comment.resolve') || (Boolean(currentUserId) && thread.createdById === currentUserId);

  return (
    <>
      {/* Click-capture layer only when Comment placement mode is active */}
      {commentMode ? (
        <div
          data-testid="comment-placement-layer"
          onClick={handleCanvasClick}
          className="absolute inset-0 z-20 cursor-crosshair"
        >
          <div className="pointer-events-none absolute top-3 left-1/2 -translate-x-1/2 rounded-full border border-[var(--accent)] bg-[var(--bg-panel)]/95 px-3 py-1 text-[12px] font-medium text-[var(--text-primary)] shadow-lg">
            Click anywhere on the canvas to pin a comment · Esc to exit
          </div>
        </div>
      ) : null}

      {/* Comment pins rendered over the canvas */}
      <div className="pointer-events-none absolute inset-0 z-20 overflow-hidden">
        {visiblePins.map((thread, idx) => {
          const pos = resolveThreadScreenPos(thread);
          const firstMsg = thread.messages[0];
          const pinColor = colorForUserId(thread.createdById);
          const isSelected = activeThreadId === thread.id;
          return (
            <button
              key={thread.id}
              type="button"
              data-testid={`comment-pin-${thread.id}`}
              aria-label={`Comment thread ${idx + 1}${firstMsg ? `: ${firstMsg.body}` : ''}`}
              onClick={(e) => {
                e.stopPropagation();
                setPendingPin(null);
                setActiveThreadId((prev) => (prev === thread.id ? null : thread.id));
              }}
              style={{
                left: `${pos.x}px`,
                top: `${pos.y}px`,
                backgroundColor: thread.resolvedAt ? '#64748B' : pinColor,
              }}
              className={`pointer-events-auto absolute -translate-x-1/2 -translate-y-full h-7 min-w-7 px-1.5 rounded-full rounded-bl-none text-[11px] font-bold text-[#0B0C0F] shadow-md flex items-center justify-center cursor-pointer transition-transform ${
                isSelected ? 'scale-110 ring-2 ring-white z-30' : 'hover:scale-105'
              }`}
            >
              {idx + 1}
            </button>
          );
        })}

        {/* New comment composer */}
        {pendingPin ? (
          <form
            data-testid="new-comment-popover"
            onSubmit={handleCreateSubmit}
            onClick={(e) => e.stopPropagation()}
            style={{
              left: `${Math.min(Math.max(16, pendingPin.screenX + 12), 720)}px`,
              top: `${Math.max(16, pendingPin.screenY - 12)}px`,
            }}
            className="pointer-events-auto absolute z-30 w-72 rounded-[var(--radius-panel)] border border-[var(--border-strong)] bg-[var(--bg-panel)] p-3 shadow-xl flex flex-col gap-2"
          >
            <div className="flex items-center justify-between text-[12px] font-medium text-[var(--text-primary)]">
              <span>New comment</span>
              <button
                type="button"
                aria-label="Cancel comment"
                onClick={() => setPendingPin(null)}
                className="text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
            <textarea
              autoFocus
              rows={2}
              data-testid="new-comment-input"
              placeholder="Write feedback or @mention…"
              value={draftBody}
              onChange={(e) => setDraftBody(e.target.value)}
              className="w-full rounded-[var(--radius-control)] border border-[var(--border)] bg-[var(--bg-app)] p-2 text-[12px] text-[var(--text-primary)] resize-none"
            />
            <div className="flex justify-end gap-1.5">
              <Button type="button" size="sm" variant="ghost" onClick={() => setPendingPin(null)}>
                Cancel
              </Button>
              <Button
                type="submit"
                size="sm"
                variant="primary"
                loading={submitting}
                disabled={!draftBody.trim()}
                data-testid="submit-comment-btn"
              >
                Post
              </Button>
            </div>
          </form>
        ) : null}

        {/* Active thread popover */}
        {activeThread ? (
          <div
            data-testid="comment-thread-popover"
            onClick={(e) => e.stopPropagation()}
            style={{
              left: `${Math.min(Math.max(16, resolveThreadScreenPos(activeThread).x + 18), 720)}px`,
              top: `${Math.max(16, resolveThreadScreenPos(activeThread).y - 24)}px`,
            }}
            className="pointer-events-auto absolute z-30 w-80 max-h-96 rounded-[var(--radius-panel)] border border-[var(--border-strong)] bg-[var(--bg-panel)] shadow-xl flex flex-col overflow-hidden"
          >
            <div className="flex items-center justify-between px-3 py-2 border-b border-[var(--border)]">
              <span className="text-[12px] font-semibold text-[var(--text-primary)]">
                {activeThread.resolvedAt ? 'Resolved thread' : 'Comment thread'}
              </span>
              <div className="flex items-center gap-1">
                {canManageThread(activeThread) ? (
                  <>
                    <button
                      type="button"
                      data-testid="resolve-comment-btn"
                      title={activeThread.resolvedAt ? 'Reopen thread' : 'Resolve thread'}
                      onClick={() =>
                        void onResolveThread(activeThread.id, !activeThread.resolvedAt)
                      }
                      className="h-6 w-6 inline-flex items-center justify-center rounded hover:bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                    >
                      {activeThread.resolvedAt ? (
                        <RotateCcw className="w-3.5 h-3.5" />
                      ) : (
                        <Check className="w-3.5 h-3.5" />
                      )}
                    </button>
                    <button
                      type="button"
                      data-testid="delete-comment-btn"
                      title="Delete thread"
                      onClick={() => {
                        const id = activeThread.id;
                        setActiveThreadId(null);
                        void onDeleteThread(id);
                      }}
                      className="h-6 w-6 inline-flex items-center justify-center rounded hover:bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--danger)] cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </>
                ) : null}
                <button
                  type="button"
                  aria-label="Close thread"
                  onClick={() => setActiveThreadId(null)}
                  className="h-6 w-6 inline-flex items-center justify-center rounded hover:bg-[var(--bg-elevated)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-3 flex flex-col gap-2.5">
              {activeThread.messages.map((msg) => (
                <div key={msg.id} className="flex flex-col gap-0.5 text-[12px]">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-[var(--text-primary)] truncate">
                      {msg.author.name}
                    </span>
                    <span className="text-[10px] text-[var(--text-secondary)] shrink-0">
                      {new Date(msg.createdAt).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </span>
                  </div>
                  <p className="text-[var(--text-secondary)] whitespace-pre-wrap break-words">
                    {msg.body}
                  </p>
                </div>
              ))}
            </div>

            {can(role, 'comment.create') ? (
              <form
                onSubmit={handleReplySubmit}
                className="p-2 border-t border-[var(--border)] flex items-center gap-1.5"
              >
                <input
                  type="text"
                  data-testid="reply-comment-input"
                  placeholder="Reply…"
                  value={replyBody}
                  onChange={(e) => setReplyBody(e.target.value)}
                  className="flex-1 min-w-0 h-8 px-2 rounded-[var(--radius-control)] border border-[var(--border)] bg-[var(--bg-app)] text-[12px] text-[var(--text-primary)]"
                />
                <Button
                  type="submit"
                  size="sm"
                  variant="primary"
                  loading={submitting}
                  disabled={!replyBody.trim()}
                  aria-label="Send reply"
                  className="px-2"
                >
                  <Send className="w-3.5 h-3.5" />
                </Button>
              </form>
            ) : null}
          </div>
        ) : null}
      </div>

      {/* Comments slide-over drawer */}
      {drawerOpen ? (
        <aside
          aria-label="Comments drawer"
          data-testid="comments-drawer"
          className="absolute right-0 top-0 bottom-0 z-30 w-80 border-l border-[var(--border-strong)] bg-[var(--bg-panel)] shadow-2xl flex flex-col"
        >
          <div className="h-11 px-3 border-b border-[var(--border)] flex items-center justify-between">
            <div className="flex items-center gap-1.5 text-[13px] font-semibold text-[var(--text-primary)]">
              <MessageSquare className="w-4 h-4 text-[var(--accent)]" />
              <span>Comments</span>
            </div>
            <button
              type="button"
              aria-label="Close comments drawer"
              onClick={onCloseDrawer}
              className="h-7 w-7 inline-flex items-center justify-center rounded hover:bg-[var(--bg-elevated)] text-[var(--text-secondary)] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="px-3 py-2 border-b border-[var(--border)] flex gap-1">
            {(['open', 'resolved'] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setFilter(tab)}
                className={`flex-1 h-7 rounded-[var(--radius-control)] text-[12px] font-medium capitalize cursor-pointer ${
                  filter === tab
                    ? 'bg-[var(--accent)]/15 text-[var(--text-primary)] border border-[var(--accent)]'
                    : 'text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)]'
                }`}
              >
                {tab} (
                {threads.filter((t) => (tab === 'open' ? !t.resolvedAt : Boolean(t.resolvedAt))).length}
                )
              </button>
            ))}
          </div>

          <div className="flex-1 overflow-y-auto p-3 flex flex-col gap-2">
            {visiblePins.length === 0 ? (
              <p className="text-[12px] text-[var(--text-secondary)] text-center py-8">
                No {filter} comments yet.
              </p>
            ) : (
              visiblePins.map((thread, idx) => {
                const first = thread.messages[0];
                return (
                  <button
                    key={thread.id}
                    type="button"
                    onClick={() => setActiveThreadId(thread.id)}
                    className={`w-full text-left rounded-[var(--radius-control)] border p-2.5 flex flex-col gap-1 cursor-pointer transition-colors ${
                      activeThreadId === thread.id
                        ? 'border-[var(--accent)] bg-[var(--accent)]/10'
                        : 'border-[var(--border)] bg-[var(--bg-app)] hover:border-[var(--border-strong)]'
                    }`}
                  >
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="font-semibold text-[var(--text-primary)] truncate">
                        #{idx + 1} · {first?.author.name ?? 'User'}
                      </span>
                      <span className="text-[var(--text-secondary)]">
                        {thread.messages.length} msg{thread.messages.length > 1 ? 's' : ''}
                      </span>
                    </div>
                    <p className="text-[12px] text-[var(--text-secondary)] line-clamp-2">
                      {first?.body ?? ''}
                    </p>
                  </button>
                );
              })
            )}
          </div>
        </aside>
      ) : null}
    </>
  );
}
