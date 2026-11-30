import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { Editor } from '../editor.js';
import { computeMeasurements } from '../snapping/snapping.js';

describe('Frame artboards, clipping & auto-reparenting', () => {
  it('defaults clipContent=true on new frames and places children strictly above frame index', () => {
    const doc = new Y.Doc();
    const editor = new Editor({ doc, userId: 'u1' });

    const frameRes = editor.commands.execute({
      type: 'createNode',
      input: { type: 'frame', name: 'Artboard', x: 100, y: 100, width: 400, height: 300 },
    });
    const frameId = frameRes.createdIds[0]!;
    const frame = editor.scene.getNode(frameId)!;
    expect(frame.clipContent).toBe(true);

    const childRes = editor.commands.execute({
      type: 'createNode',
      input: { type: 'rect', parentId: frameId, x: 120, y: 120, width: 80, height: 60 },
    });
    const child = editor.scene.getNode(childRes.createdIds[0]!)!;
    expect(child.parentId).toBe(frameId);
    expect(child.index > frame.index).toBe(true);

    editor.destroy();
  });

  it('auto-reparents node into and out of a frame on moveNodes(autoReparent: true) and undoes atomically', () => {
    const doc = new Y.Doc();
    const editor = new Editor({ doc, userId: 'u1' });

    const rectId = editor.commands.execute({
      type: 'createNode',
      input: { type: 'rect', x: 0, y: 0, width: 60, height: 60 },
    }).createdIds[0]!;

    const frameId = editor.commands.execute({
      type: 'createNode',
      input: { type: 'frame', x: 200, y: 200, width: 300, height: 300 },
    }).createdIds[0]!;

    editor.history.stopCapturing();
    // Move rect center (30, 30) -> (280, 280), inside frame [200..500]
    editor.commands.execute({
      type: 'moveNodes',
      ids: [rectId],
      dx: 250,
      dy: 250,
      autoReparent: true,
    });
    editor.history.stopCapturing();

    const inside = editor.scene.getNode(rectId)!;
    const frame = editor.scene.getNode(frameId)!;
    expect(inside.parentId).toBe(frameId);
    expect(inside.index > frame.index).toBe(true);

    // Move rect out of frame
    editor.commands.execute({
      type: 'moveNodes',
      ids: [rectId],
      dx: 400,
      dy: 0,
      autoReparent: true,
    });
    editor.history.stopCapturing();
    expect(editor.scene.getNode(rectId)!.parentId).toBeNull();

    // Undo brings it back into frame; second undo brings it back to top-level origin
    editor.history.undo();
    expect(editor.scene.getNode(rectId)!.parentId).toBe(frameId);
    editor.history.undo();
    expect(editor.scene.getNode(rectId)!.parentId).toBeNull();
    expect(editor.scene.getNode(rectId)!.x).toBe(0);

    editor.destroy();
  });

  it('computes inner frame padding and sibling gap Smart Guide measurements on Alt', () => {
    const inner = computeMeasurements(
      { x: 120, y: 130, width: 100, height: 80 },
      { x: 100, y: 100, width: 300, height: 200 },
    );
    expect(inner.map((g) => g.distance).sort((a, b) => a - b)).toEqual([20, 30, 90, 180]);

    const gap = computeMeasurements(
      { x: 0, y: 0, width: 100, height: 50 },
      { x: 140, y: 10, width: 60, height: 50 },
    );
    expect(gap).toHaveLength(1);
    expect(gap[0]).toMatchObject({ orientation: 'horizontal', distance: 40 });

    const doc = new Y.Doc();
    const editor = new Editor({ doc, userId: 'u1' });
    const frameId = editor.commands.execute({
      type: 'createNode',
      input: { type: 'frame', x: 0, y: 0, width: 400, height: 300 },
    }).createdIds[0]!;
    const rectId = editor.commands.execute({
      type: 'createNode',
      input: { type: 'rect', parentId: frameId, x: 50, y: 40, width: 100, height: 60 },
    }).createdIds[0]!;
    editor.selection.set([rectId]);
    expect(editor.tools.getMeasurementGuides()).toHaveLength(0);
    editor.tools.handleKeyDown({ key: 'Alt', altKey: true });
    expect(editor.tools.getMeasurementGuides().length).toBe(4);
    editor.tools.handleKeyUp({ key: 'Alt', altKey: false });
    expect(editor.tools.getMeasurementGuides()).toHaveLength(0);
    editor.destroy();
  });
});
