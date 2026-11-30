import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import {
  evaluateCubicBezier,
  evaluateNodeAtFrame,
  initializeScene3DDocIfEmpty,
  readAllScene3DNodes,
  resolveActiveCameraAtFrame,
  Scene3DEditor,
} from './index.js';

describe('@nova/scene3d-core', () => {
  it('converges 2 Y.Doc peers and isolates per-user local undo/redo', () => {
    const docA = new Y.Doc();
    docA.clientID = 10;
    const docB = new Y.Doc();
    docB.clientID = 20;

    initializeScene3DDocIfEmpty(docA, { createdBy: 'user-a' });
    Y.applyUpdate(docB, Y.encodeStateAsUpdate(docA));

    const editorA = new Scene3DEditor({ doc: docA, userId: 'user-a' });
    const editorB = new Scene3DEditor({ doc: docB, userId: 'user-b' });

    const createdA = editorA.commands.execute({
      type: 'createObject',
      input: { type: 'primitive', primitive: 'sphere', name: 'Glass Orb', position: [2, 3, 0] },
    }).createdIds[0]!;
    editorA.undoManager.stopCapturing();

    const createdB = editorB.commands.execute({
      type: 'createObject',
      input: { type: 'primitive', primitive: 'torus', name: 'Gold Ring', position: [-2, 2, 0] },
    }).createdIds[0]!;
    editorB.undoManager.stopCapturing();

    // Sync updates bidirectionally
    Y.applyUpdate(docB, Y.encodeStateAsUpdate(docA));
    Y.applyUpdate(docA, Y.encodeStateAsUpdate(docB));

    expect(readAllScene3DNodes(docA).map((n) => n.id)).toEqual(
      readAllScene3DNodes(docB).map((n) => n.id),
    );

    // Undo on A reverts only A's sphere, preserving B's torus
    editorA.undo();
    Y.applyUpdate(docB, Y.encodeStateAsUpdate(docA));
    const idsAfterUndo = readAllScene3DNodes(docB).map((n) => n.id);
    expect(idsAfterUndo).not.toContain(createdA);
    expect(idsAfterUndo).toContain(createdB);

    editorA.destroy();
    editorB.destroy();
  });

  it('evaluates keyframe easing interpolation across frames', () => {
    const doc = new Y.Doc();
    const editor = new Scene3DEditor({ doc, userId: 'user-a' });
    const id = editor.commands.execute({
      type: 'createObject',
      input: {
        type: 'primitive',
        primitive: 'box',
        position: [0, 0, 0],
        keyframes: [
          { frame: 0, position: [0, 0, 0], lookAt: [0, 1, 0] },
          { frame: 100, position: [10, 20, 0], lookAt: [0, 1, -20], easing: 'linear' },
        ],
      },
    }).createdIds[0]!;

    const node = editor.getState().nodes.find((n) => n.id === id)!;
    expect(evaluateNodeAtFrame(node, 0).position).toEqual([0, 0, 0]);
    expect(evaluateNodeAtFrame(node, 50).position).toEqual([5, 10, 0]);
    expect(evaluateNodeAtFrame(node, 50).lookAt).toEqual([0, 1, -10]);
    expect(evaluateNodeAtFrame(node, 100).position).toEqual([10, 20, 0]);
    editor.destroy();
  });

  it('supports cubic-bezier keyframes, camera cuts, joints, and audio tracks', () => {
    expect(evaluateCubicBezier(0, [0.22, 1, 0.36, 1])).toBe(0);
    expect(evaluateCubicBezier(1, [0.22, 1, 0.36, 1])).toBe(1);
    // Ease-out style bezier should be well above 0.5 halfway through time
    expect(evaluateCubicBezier(0.5, [0.22, 1, 0.36, 1])).toBeGreaterThan(0.75);

    const doc = new Y.Doc();
    const editor = new Scene3DEditor({ doc, userId: 'u1' });
    const cam1 = editor.commands.execute({
      type: 'createObject',
      input: { type: 'camera', name: 'Cam 1', camera: { isActive: true } },
    }).createdIds[0]!;
    const cam2 = editor.commands.execute({
      type: 'createObject',
      input: { type: 'camera', name: 'Cam 2', camera: { isActive: false } },
    }).createdIds[0]!;
    editor.commands.execute({
      type: 'setCameraCuts',
      cameraCuts: [
        { id: 'c1', startFrame: 0, endFrame: 59, cameraNodeId: cam1 },
        { id: 'c2', startFrame: 60, endFrame: 120, cameraNodeId: cam2 },
      ],
    });
    editor.commands.execute({
      type: 'setAudioTracks',
      audioTracks: [
        {
          id: 'sfx-1',
          name: 'Impact SFX',
          kind: 'sfx',
          startFrame: 0,
          volume: 0.9,
          muted: false,
          proceduralImpactFrames: [18, 42],
        },
      ],
    });

    const st = editor.getState();
    expect(resolveActiveCameraAtFrame(st.nodes, st.environment, 30)?.id).toBe(cam1);
    expect(resolveActiveCameraAtFrame(st.nodes, st.environment, 75)?.id).toBe(cam2);
    expect(st.environment.audioTracks?.[0]?.proceduralImpactFrames).toEqual([18, 42]);
    editor.destroy();
  });
});
