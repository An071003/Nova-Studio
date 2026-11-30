import type { Scene3DEnvironment, Scene3DNode } from '@nova/shared';
import * as Y from 'yjs';
import { Scene3DCommandBus } from './commands3d.js';
import {
  getScene3DRoots,
  LOCAL_ORIGIN_3D,
  readAllScene3DNodes,
  readScene3DEnvironment,
} from './doc3d.js';

export interface Scene3DEditorState {
  nodes: Scene3DNode[];
  environment: Scene3DEnvironment;
  selectedId: string | null;
  currentFrame: number;
  canUndo: boolean;
  canRedo: boolean;
}

export class Scene3DEditor {
  readonly doc: Y.Doc;
  readonly userId: string;
  readonly commands: Scene3DCommandBus;
  readonly undoManager: Y.UndoManager;

  private selectedId: string | null = null;
  private currentFrame = 0;
  private readonly listeners = new Set<(state: Scene3DEditorState) => void>();
  private readonly unsubs: Array<() => void> = [];

  constructor(opts: { doc: Y.Doc; userId: string; readOnly?: boolean }) {
    this.doc = opts.doc;
    this.userId = opts.userId;
    this.commands = new Scene3DCommandBus(opts.doc, opts.userId, { readOnly: opts.readOnly });

    const roots = getScene3DRoots(opts.doc);
    this.undoManager = new Y.UndoManager([roots.nodes, roots.env], {
      trackedOrigins: new Set([LOCAL_ORIGIN_3D]),
      captureTimeout: 400,
    });

    const onDocChange = () => this.emit();
    roots.nodes.observeDeep(onDocChange);
    roots.env.observe(onDocChange);
    this.undoManager.on('stack-item-added', onDocChange);
    this.undoManager.on('stack-item-popped', onDocChange);

    this.unsubs.push(() => {
      roots.nodes.unobserveDeep(onDocChange);
      roots.env.unobserve(onDocChange);
      this.undoManager.off('stack-item-added', onDocChange);
      this.undoManager.off('stack-item-popped', onDocChange);
    });
  }

  getState(): Scene3DEditorState {
    return {
      nodes: readAllScene3DNodes(this.doc),
      environment: readScene3DEnvironment(this.doc),
      selectedId: this.selectedId,
      currentFrame: this.currentFrame,
      canUndo: this.undoManager.canUndo(),
      canRedo: this.undoManager.canRedo(),
    };
  }

  setReadOnly(readOnly: boolean): void {
    this.commands.setReadOnly(readOnly);
  }

  select(nodeId: string | null): void {
    if (this.selectedId === nodeId) return;
    this.selectedId = nodeId;
    this.emit();
  }

  setCurrentFrame(frame: number): void {
    const next = Math.max(0, Math.round(frame));
    if (this.currentFrame === next) return;
    this.currentFrame = next;
    this.emit();
  }

  undo(): void {
    if (!this.commands.isReadOnly() && this.undoManager.canUndo()) {
      this.undoManager.undo();
      this.emit();
    }
  }

  redo(): void {
    if (!this.commands.isReadOnly() && this.undoManager.canRedo()) {
      this.undoManager.redo();
      this.emit();
    }
  }

  subscribe(cb: (state: Scene3DEditorState) => void): () => void {
    this.listeners.add(cb);
    return () => {
      this.listeners.delete(cb);
    };
  }

  destroy(): void {
    while (this.unsubs.length > 0) {
      this.unsubs.pop()!();
    }
    this.undoManager.destroy();
    this.listeners.clear();
  }

  private emit(): void {
    const snap = this.getState();
    for (const cb of this.listeners) {
      cb(snap);
    }
  }
}
