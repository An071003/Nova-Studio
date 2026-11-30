import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { REALTIME_SERVICE_VERSION } from './index.js';
import { reconcileDocToSnapshot } from './restore.js';

describe('realtime', () => {
  it('exposes realtime service version', () => {
    expect(REALTIME_SERVICE_VERSION).toBe(1);
  });

  it('reconciles Studio 3D roots (scene3dNodes and scene3dEnv) inside reconcileDocToSnapshot', () => {
    const liveDoc = new Y.Doc();
    const targetDoc = new Y.Doc();

    const oldNode = new Y.Map<unknown>();
    oldNode.set('id', 'old-1');
    oldNode.set('assetId', 'old-asset');
    liveDoc.getMap('scene3dNodes').set('old-1', oldNode);
    liveDoc.getMap('scene3dEnv').set('exposure', 1.4);

    const nextNode = new Y.Map<unknown>();
    nextNode.set('id', 'new-1');
    nextNode.set('assetId', 'new-triposr-asset');
    nextNode.set('assetVersion', 1);
    targetDoc.getMap('scene3dNodes').set('new-1', nextNode);
    targetDoc.getMap('scene3dEnv').set('exposure', 1.0);
    targetDoc.getMap('scene3dEnv').set('studioBackdrop', true);

    const snap = Y.encodeStateAsUpdate(targetDoc);
    reconcileDocToSnapshot(liveDoc, snap);

    const reconciledNodes = liveDoc.getMap<Y.Map<unknown>>('scene3dNodes');
    expect(reconciledNodes.has('old-1')).toBe(false);
    expect(reconciledNodes.get('new-1')?.get('assetId')).toBe('new-triposr-asset');
    expect(reconciledNodes.get('new-1')?.get('assetVersion')).toBe(1);
    expect(liveDoc.getMap('scene3dEnv').get('exposure')).toBe(1.0);
    expect(liveDoc.getMap('scene3dEnv').get('studioBackdrop')).toBe(true);

    liveDoc.destroy();
    targetDoc.destroy();
  });
});
