import {
  evaluateNodeAtFrame,
  resolveActiveCameraAtFrame,
  type Scene3DEditor,
} from '@nova/scene3d-core';
import type { HdriPreset, Scene3DEnvironment, Scene3DNode, Vec3 } from '@nova/shared';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { TransformControls } from 'three/examples/jsm/controls/TransformControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import type { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { createCinematicGradingPass } from './cinematic-post.js';
import { createCinematicSkyDome, generateSkyEnvMap } from './cinematic-sky.js';
import { RapierPhysicsRunner } from './physics-world.js';
import { createText3DMeshGroup } from './text3d-geometry.js';

export type TransformGizmoMode = 'translate' | 'rotate' | 'scale';
export type ViewportCameraMode = 'orbit' | 'active-camera';
export type ViewportShadingMode = 'pbr' | 'clay' | 'wireframe' | 'normals';

export interface Scene3DStats {
  meshes: number;
  triangles: number;
  vertices: number;
}

export interface RemoteCollaborator3D {
  userId: string;
  name: string;
  color: string;
  selectedNodeId?: string | null;
  cameraPos?: Vec3;
}

export interface ThreeSceneRendererOptions {
  readOnly?: boolean;
  resolveAssetUrl?: (assetId: string) => Promise<string | null> | string | null;
  onSelect?: (nodeId: string | null) => void;
  onPhysicsTick?: (running: boolean) => void;
  onStatsChange?: (stats: Scene3DStats) => void;
}

/** Counts total meshes, triangles, and vertices across an arbitrary Three.js object subtree. */
export function computeObjectTopologyStats(root: THREE.Object3D): Scene3DStats {
  let meshes = 0;
  let triangles = 0;
  let vertices = 0;
  root.traverse((child) => {
    if (!(child instanceof THREE.Mesh) || !child.geometry) return;
    meshes += 1;
    const posAttr = child.geometry.getAttribute('position');
    if (posAttr) {
      vertices += posAttr.count;
    }
    const indexAttr = child.geometry.getIndex();
    if (indexAttr) {
      triangles += Math.floor(indexAttr.count / 3);
    } else if (posAttr) {
      triangles += Math.floor(posAttr.count / 3);
    }
  });
  return { meshes, triangles, vertices };
}

function createStudioBackdropTexture(baseHex: string): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  const base = new THREE.Color(baseHex || '#0F1117');
  const center = base.clone().lerp(new THREE.Color('#27314A'), 0.45);
  const edge = base.clone().lerp(new THREE.Color('#06080D'), 0.45);

  const grad = ctx.createRadialGradient(256, 215, 24, 256, 256, 360);
  grad.addColorStop(0, `#${center.getHexString()}`);
  grad.addColorStop(0.55, `#${base.getHexString()}`);
  grad.addColorStop(1, `#${edge.getHexString()}`);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 512, 512);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

const HDRI_INTENSITY: Record<HdriPreset, { env: number; ambient: number; color: string }> = {
  studio: { env: 1.0, ambient: 0.9, color: '#E2E8F0' },
  sunset: { env: 0.95, ambient: 0.85, color: '#FDBA74' },
  night: { env: 0.35, ambient: 0.4, color: '#60A5FA' },
  warehouse: { env: 1.15, ambient: 1.0, color: '#CBD5E1' },
  none: { env: 0, ambient: 0.3, color: '#94A3B8' },
};

function createGeometryForPrimitive(node: Scene3DNode): THREE.BufferGeometry {
  const args = node.primitiveArgs ?? {};
  switch (node.primitive) {
    case 'sphere':
      return new THREE.SphereGeometry(args.radius ?? 0.5, args.segments ?? 32, args.segments ?? 24);
    case 'cylinder':
      return new THREE.CylinderGeometry(
        args.radius ?? 0.5,
        args.radius ?? 0.5,
        args.height ?? 1,
        args.segments ?? 32,
      );
    case 'cone':
      return new THREE.ConeGeometry(args.radius ?? 0.5, args.height ?? 1, args.segments ?? 32);
    case 'torus':
      return new THREE.TorusGeometry(args.radius ?? 0.45, 0.18, 24, 48);
    case 'plane':
      return new THREE.BoxGeometry(args.width ?? 1, 0.08, args.depth ?? 1);
    case 'box':
    default:
      return new THREE.BoxGeometry(args.width ?? 1, args.height ?? 1, args.depth ?? 1);
  }
}

export class ThreeSceneRenderer {
  private readonly editor: Scene3DEditor;
  private readonly options: ThreeSceneRendererOptions;

  private container: HTMLElement | null = null;
  private renderer: THREE.WebGLRenderer | null = null;
  private scene: THREE.Scene | null = null;
  private orbitCamera: THREE.PerspectiveCamera | null = null;
  private shotCamera: THREE.PerspectiveCamera | null = null;
  private cameraMode: ViewportCameraMode = 'orbit';
  private shadingMode: ViewportShadingMode = 'pbr';
  private orbit: OrbitControls | null = null;
  private transform: TransformControls | null = null;
  private grid: THREE.GridHelper | null = null;
  private shadowCatcher: THREE.Mesh | null = null;
  private studioKeyLight: THREE.DirectionalLight | null = null;
  private studioFillLight: THREE.DirectionalLight | null = null;
  private studioRimLight: THREE.DirectionalLight | null = null;
  private ambientLight: THREE.HemisphereLight | null = null;
  private envRenderTarget: THREE.WebGLRenderTarget | null = null;
  private sunsetEnvTarget: THREE.WebGLRenderTarget | null = null;
  private nightEnvTarget: THREE.WebGLRenderTarget | null = null;
  private cinematicSkyMesh: THREE.Mesh | null = null;
  private backdropTexture: THREE.CanvasTexture | null = null;
  private backdropBgColor: string | null = null;
  private composer: EffectComposer | null = null;
  private renderPass: RenderPass | null = null;
  private bloomPass: UnrealBloomPass | null = null;
  private cinematicPass: ShaderPass | null = null;
  private bloomEnabled = false;
  private vignetteEnabled = false;
  private clockStartMs = Date.now();

  private readonly objectsById = new Map<string, THREE.Object3D>();
  private readonly remoteMarkers = new Map<string, THREE.Object3D>();
  private readonly textureCache = new Map<string, THREE.Texture>();
  private readonly loadedAssets = new Set<string>();
  private readonly originalMaterials = new WeakMap<THREE.Mesh, THREE.Material | THREE.Material[]>();
  private readonly clayMaterial = new THREE.MeshStandardMaterial({
    color: '#D8D3C8',
    roughness: 0.56,
    metalness: 0.04,
  });
  private readonly wireframeMaterial = new THREE.MeshBasicMaterial({
    color: '#38BDF8',
    wireframe: true,
  });
  private readonly normalMaterial = new THREE.MeshNormalMaterial();
  private readonly gltfLoader = new GLTFLoader();
  private readonly textureLoader = new THREE.TextureLoader();
  private readonly raycaster = new THREE.Raycaster();
  private readonly pointer = new THREE.Vector2();

  private physicsRunner: RapierPhysicsRunner | null = null;
  private physicsRunning = false;
  private physicsFrameCounter = 0;
  private rafId: number | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private unsubEditor: (() => void) | null = null;
  private pointerDownPos = { x: 0, y: 0 };
  private isDraggingGizmo = false;
  private destroyed = false;

  constructor(editor: Scene3DEditor, options: ThreeSceneRendererOptions = {}) {
    this.editor = editor;
    this.options = options;
  }

  mount(el: HTMLElement): void {
    if (this.renderer) {
      this.destroy();
    }
    this.destroyed = false;
    this.container = el;

    const width = Math.max(1, el.clientWidth || 960);
    const height = Math.max(1, el.clientHeight || 600);

    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      preserveDrawingBuffer: true,
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.0;
    el.appendChild(renderer.domElement);
    this.renderer = renderer;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#0F1117');
    this.scene = scene;

    // Procedural Studio IBL for crisp metallic & ceramic PBR reflections
    const pmrem = new THREE.PMREMGenerator(renderer);
    const roomEnv = new RoomEnvironment();
    this.envRenderTarget = pmrem.fromScene(roomEnv, 0.04);
    scene.environment = this.envRenderTarget.texture;
    roomEnv.dispose();
    pmrem.dispose();

    const orbitCam = new THREE.PerspectiveCamera(45, width / height, 0.1, 1000);
    orbitCam.position.set(5.2, 3.6, 6.8);
    this.orbitCamera = orbitCam;

    const shotCam = new THREE.PerspectiveCamera(45, width / height, 0.1, 1000);
    shotCam.position.set(4.8, 3.4, 6.2);
    this.shotCamera = shotCam;

    // 3-Point Studio Lookdev Rig + Soft Contact Shadow Ground
    this.ambientLight = new THREE.HemisphereLight('#E2E8F0', '#1E293B', 0.65);
    scene.add(this.ambientLight);

    const keyLight = new THREE.DirectionalLight('#FFF8ED', 1.65);
    keyLight.position.set(5.5, 8.5, 5.5);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(2048, 2048);
    keyLight.shadow.bias = -0.0005;
    keyLight.shadow.camera.near = 0.5;
    keyLight.shadow.camera.far = 40;
    keyLight.shadow.camera.left = -8;
    keyLight.shadow.camera.right = 8;
    keyLight.shadow.camera.top = 8;
    keyLight.shadow.camera.bottom = -8;
    scene.add(keyLight);
    this.studioKeyLight = keyLight;

    const fillLight = new THREE.DirectionalLight('#BAE6FD', 0.65);
    fillLight.position.set(-6, 4.2, 3);
    scene.add(fillLight);
    this.studioFillLight = fillLight;

    const rimLight = new THREE.DirectionalLight('#C4B5FD', 0.8);
    rimLight.position.set(0, 5.5, -7);
    scene.add(rimLight);
    this.studioRimLight = rimLight;

    const shadowCatcher = new THREE.Mesh(
      new THREE.CircleGeometry(14, 64),
      new THREE.ShadowMaterial({ opacity: 0.35 }),
    );
    shadowCatcher.rotation.x = -Math.PI / 2;
    shadowCatcher.position.y = -0.002;
    shadowCatcher.receiveShadow = true;
    shadowCatcher.userData.novaHelper = true;
    scene.add(shadowCatcher);
    this.shadowCatcher = shadowCatcher;

    this.grid = new THREE.GridHelper(24, 24, '#334155', '#1E293B');
    this.grid.position.y = -0.02;
    scene.add(this.grid);

    const orbit = new OrbitControls(orbitCam, renderer.domElement);
    orbit.enableDamping = true;
    orbit.dampingFactor = 0.08;
    orbit.target.set(0, 1.1, 0);
    this.orbit = orbit;

    const transform = new TransformControls(orbitCam, renderer.domElement);
    transform.addEventListener('dragging-changed', (event) => {
      const dragging = Boolean((event as { value?: boolean }).value);
      this.isDraggingGizmo = dragging;
      orbit.enabled = !dragging && this.cameraMode === 'orbit';
      if (!dragging) {
        this.commitGizmoTransform();
      }
    });
    scene.add(transform.getHelper());
    this.transform = transform;

    // Post-processing composer (Render -> Calibrated Bloom -> Output -> Cinematic Grading)
    const composer = new EffectComposer(renderer);
    const renderPass = new RenderPass(scene, orbitCam);
    const bloomPass = new UnrealBloomPass(new THREE.Vector2(width, height), 0.28, 0.35, 0.9);
    const outputPass = new OutputPass();
    const cinematicPass = createCinematicGradingPass();
    composer.addPass(renderPass);
    composer.addPass(bloomPass);
    composer.addPass(outputPass);
    composer.addPass(cinematicPass);
    this.composer = composer;
    this.renderPass = renderPass;
    this.bloomPass = bloomPass;
    this.cinematicPass = cinematicPass;
    this.clockStartMs = Date.now();

    const onPointerDown = (e: PointerEvent) => {
      this.pointerDownPos = { x: e.clientX, y: e.clientY };
    };
    const onPointerUp = (e: PointerEvent) => {
      if (this.isDraggingGizmo) return;
      if (Math.hypot(e.clientX - this.pointerDownPos.x, e.clientY - this.pointerDownPos.y) > 5) {
        return;
      }
      this.pickAtPointer(e);
    };
    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointerup', onPointerUp);

    this.resizeObserver = new ResizeObserver(() => {
      if (!this.container || !this.renderer || !this.orbitCamera || !this.shotCamera) return;
      const w = Math.max(1, this.container.clientWidth);
      const h = Math.max(1, this.container.clientHeight);
      this.orbitCamera.aspect = w / h;
      this.orbitCamera.updateProjectionMatrix();
      this.shotCamera.aspect = w / h;
      this.shotCamera.updateProjectionMatrix();
      this.renderer.setSize(w, h);
      this.composer?.setSize(w, h);
    });
    this.resizeObserver.observe(el);

    this.syncFromEditor();
    this.unsubEditor = this.editor.subscribe(() => {
      if (!this.physicsRunning && !this.isDraggingGizmo) {
        this.syncFromEditor();
      } else {
        this.syncSelectionOnly();
      }
    });

    const tick = () => {
      if (this.destroyed) return;
      if (this.physicsRunning && this.physicsRunner) {
        const state = this.editor.getState();
        this.physicsFrameCounter += 1;
        const { updates } = this.physicsRunner.stepDetailed(
          1 / 60,
          state.environment.forces ?? [],
          this.physicsFrameCounter,
        );
        for (const [id, pose] of updates) {
          const obj = this.objectsById.get(id);
          if (obj) {
            obj.position.set(pose.position[0], pose.position[1], pose.position[2]);
            obj.rotation.set(pose.rotation[0], pose.rotation[1], pose.rotation[2]);
          }
        }
      }
      if (this.cameraMode === 'orbit') {
        this.orbit?.update();
      }
      this.renderActiveCamera();
      this.rafId = window.requestAnimationFrame(tick);
    };
    this.rafId = window.requestAnimationFrame(tick);
  }

  private getRenderCamera(): THREE.PerspectiveCamera | null {
    return this.cameraMode === 'active-camera' && this.shotCamera ? this.shotCamera : this.orbitCamera;
  }

  private renderActiveCamera(): void {
    const cam = this.getRenderCamera();
    if (!this.renderer || !this.scene || !cam) return;
    if ((this.bloomEnabled || this.vignetteEnabled) && this.composer && this.renderPass) {
      this.renderPass.camera = cam;
      if (this.bloomPass) {
        this.bloomPass.enabled = this.bloomEnabled;
      }
      if (this.cinematicPass) {
        this.cinematicPass.enabled = this.vignetteEnabled;
        if (this.cinematicPass.uniforms?.uTime) {
          this.cinematicPass.uniforms.uTime.value = (Date.now() - this.clockStartMs) / 1000;
        }
      }
      this.composer.render();
    } else {
      this.renderer.render(this.scene, cam);
    }
  }

  setCameraMode(mode: ViewportCameraMode): void {
    this.cameraMode = mode;
    if (this.orbit) {
      this.orbit.enabled = mode === 'orbit' && !this.isDraggingGizmo;
    }
    this.syncFromEditor();
  }

  getCameraMode(): ViewportCameraMode {
    return this.cameraMode;
  }

  focusSelected(): void {
    const selectedId = this.editor.getState().selectedId;
    const obj = selectedId ? this.objectsById.get(selectedId) : undefined;
    if (!obj || !this.orbit || !this.orbitCamera) {
      this.frameAll();
      return;
    }
    const box = new THREE.Box3().setFromObject(obj);
    const center = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3());
    const maxDim = Math.max(1.2, size.x, size.y, size.z);
    const dist = maxDim * 1.85;
    this.orbit.target.copy(center);
    this.orbitCamera.position.set(center.x + dist * 0.72, center.y + dist * 0.48, center.z + dist * 0.92);
    this.orbit.update();
  }

  frameAll(): void {
    if (!this.orbit || !this.orbitCamera) return;
    const box = new THREE.Box3();
    let hasContent = false;
    for (const [id, obj] of this.objectsById.entries()) {
      const node = this.editor.getState().nodes.find((n) => n.id === id);
      if (!node || !node.visible) continue;
      if (node.type === 'light' || node.type === 'camera') continue;
      box.expandByObject(obj);
      hasContent = true;
    }
    if (!hasContent || box.isEmpty()) {
      this.orbit.target.set(0, 1.0, 0);
      this.orbitCamera.position.set(5.2, 3.6, 6.8);
      this.orbit.update();
      return;
    }
    const center = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3());
    const maxDim = Math.max(1.5, size.x, size.y, size.z);
    const dist = maxDim * 1.6;
    this.orbit.target.copy(center);
    this.orbitCamera.position.set(center.x + dist * 0.65, center.y + dist * 0.42, center.z + dist * 0.95);
    this.orbit.update();
  }

  setShadingMode(mode: ViewportShadingMode): void {
    this.shadingMode = mode;
    for (const obj of this.objectsById.values()) {
      this.applyShadingToSubtree(obj);
    }
  }

  getShadingMode(): ViewportShadingMode {
    return this.shadingMode;
  }

  setTurntable(enabled: boolean, speed = 2.2): void {
    if (!this.orbit) return;
    this.orbit.autoRotate = enabled;
    this.orbit.autoRotateSpeed = speed;
  }

  setGridVisible(visible: boolean): void {
    if (this.grid) {
      this.grid.visible = visible;
    }
  }

  getSceneStats(): Scene3DStats {
    let meshes = 0;
    let triangles = 0;
    let vertices = 0;
    for (const [id, obj] of this.objectsById.entries()) {
      const node = this.editor.getState().nodes.find((n) => n.id === id);
      if (!node || !node.visible) continue;
      if (node.type === 'light' || node.type === 'camera') continue;
      const stats = computeObjectTopologyStats(obj);
      meshes += stats.meshes;
      triangles += stats.triangles;
      vertices += stats.vertices;
    }
    return { meshes, triangles, vertices };
  }

  reloadAsset(nodeId: string): void {
    const node = this.editor.getState().nodes.find((n) => n.id === nodeId);
    const obj = this.objectsById.get(nodeId);
    if (!node || !obj || node.type !== 'glb_asset' || !node.assetId) return;
    for (const key of Array.from(this.loadedAssets)) {
      if (key.startsWith(`${nodeId}:`)) {
        this.loadedAssets.delete(key);
      }
    }
    this.loadGlbIntoGroup(node, obj, true);
  }

  private emitStats(): void {
    this.options.onStatsChange?.(this.getSceneStats());
  }

  private applyShadingToSubtree(root: THREE.Object3D): void {
    root.traverse((child) => {
      if (!(child instanceof THREE.Mesh)) return;
      if (child.name === 'nova-glb-placeholder' || child.userData.novaHelper) return;
      if (!this.originalMaterials.has(child)) {
        this.originalMaterials.set(child, child.material);
      }
      if (this.shadingMode === 'pbr') {
        const orig = this.originalMaterials.get(child);
        if (orig) child.material = orig;
      } else if (this.shadingMode === 'clay') {
        child.material = this.clayMaterial;
      } else if (this.shadingMode === 'wireframe') {
        child.material = this.wireframeMaterial;
      } else if (this.shadingMode === 'normals') {
        child.material = this.normalMaterial;
      }
    });
  }

  projectWorldToScreen(point: Vec3): { x: number; y: number; visible: boolean } | null {
    const cam = this.getRenderCamera();
    if (!cam || !this.container) return null;
    const vec = new THREE.Vector3(point[0], point[1], point[2]).project(cam);
    const w = this.container.clientWidth || 960;
    const h = this.container.clientHeight || 600;
    return {
      x: (vec.x * 0.5 + 0.5) * w,
      y: (-vec.y * 0.5 + 0.5) * h,
      visible: vec.z >= -1 && vec.z <= 1,
    };
  }

  setRemoteCollaborators(remotes: readonly RemoteCollaborator3D[]): void {
    if (!this.scene) return;
    const activeIds = new Set<string>();
    for (const r of remotes) {
      activeIds.add(r.userId);
      let marker = this.remoteMarkers.get(r.userId);
      if (!marker) {
        marker = new THREE.Mesh(
          new THREE.ConeGeometry(0.18, 0.42, 4),
          new THREE.MeshBasicMaterial({ color: r.color, wireframe: true }),
        );
        marker.rotation.x = Math.PI / 2;
        marker.userData.novaHelper = true;
        this.remoteMarkers.set(r.userId, marker);
        this.scene.add(marker);
      }
      const p = r.cameraPos ?? [3, 3, 5];
      marker.position.set(p[0], p[1], p[2]);
    }
    for (const [id, marker] of this.remoteMarkers.entries()) {
      if (!activeIds.has(id)) {
        this.scene.remove(marker);
        this.remoteMarkers.delete(id);
      }
    }
  }

  setTransformMode(mode: TransformGizmoMode): void {
    this.transform?.setMode(mode);
  }

  async startPhysics(): Promise<void> {
    if (this.physicsRunning) return;
    const state = this.editor.getState();
    this.physicsFrameCounter = 0;
    this.physicsRunner = new RapierPhysicsRunner();
    await this.physicsRunner.initFromScene(
      state.nodes,
      state.environment.gravity,
      state.environment.joints ?? [],
    );
    this.physicsRunning = true;
    this.transform?.detach();
    this.options.onPhysicsTick?.(true);
  }

  pausePhysics(): void {
    this.physicsRunning = false;
    this.options.onPhysicsTick?.(false);
    this.syncSelectionOnly();
  }

  resetPhysics(): void {
    this.physicsRunning = false;
    this.physicsFrameCounter = 0;
    this.physicsRunner?.dispose();
    this.physicsRunner = null;
    this.options.onPhysicsTick?.(false);
    this.syncFromEditor();
  }

  captureFrameDataURL(): string | null {
    if (!this.renderer || !this.scene) return null;
    this.renderActiveCamera();
    return this.renderer.domElement.toDataURL('image/png');
  }

  captureTransparentPngDataURL(): string | null {
    if (!this.renderer || !this.scene || !this.getRenderCamera()) return null;
    const prevBg = this.scene.background;
    const prevGrid = this.grid?.visible ?? true;
    const hadTransform = this.transform?.object ?? null;
    this.transform?.detach();
    if (this.grid) this.grid.visible = false;
    this.scene.background = null;
    this.renderer.setClearAlpha(0);
    this.renderActiveCamera();
    const dataUrl = this.renderer.domElement.toDataURL('image/png');
    this.scene.background = prevBg;
    this.renderer.setClearAlpha(1);
    if (this.grid) this.grid.visible = prevGrid;
    if (hadTransform) this.transform?.attach(hadTransform);
    return dataUrl;
  }

  async captureTimelineFrames(opts?: {
    step?: number;
    maxFrames?: number;
    width?: number;
    height?: number;
    format?: 'png' | 'jpeg';
    onProgress?: (done: number, total: number) => void;
  }): Promise<string[]> {
    const state = this.editor.getState();
    const duration = Math.max(1, state.environment.durationFrames);
    const step = Math.max(1, opts?.step ?? Math.max(1, Math.ceil(duration / (opts?.maxFrames ?? 180))));
    const prevFrame = state.currentFrame;
    const prevMode = this.cameraMode;
    const prevGrid = this.grid?.visible ?? true;
    const hadTransform = this.transform?.object ?? null;
    const prevW = Math.max(1, this.container?.clientWidth || 960);
    const prevH = Math.max(1, this.container?.clientHeight || 600);
    const prevPixelRatio = this.renderer?.getPixelRatio() ?? 1;
    const targetW = opts?.width ?? 1280;
    const targetH = opts?.height ?? 720;

    this.transform?.detach();
    if (this.grid) this.grid.visible = false;
    const hasCam = state.nodes.some((n) => n.type === 'camera' && n.visible);
    if (hasCam) this.cameraMode = 'active-camera';

    if (this.renderer && targetW > 0 && targetH > 0) {
      this.renderer.setPixelRatio(1);
      this.renderer.setSize(targetW, targetH, false);
      this.composer?.setSize(targetW, targetH);
      this.bloomPass?.resolution.set(targetW, targetH);
      if (this.shotCamera) {
        this.shotCamera.aspect = targetW / targetH;
        this.shotCamera.updateProjectionMatrix();
      }
      if (this.orbitCamera) {
        this.orbitCamera.aspect = targetW / targetH;
        this.orbitCamera.updateProjectionMatrix();
      }
    }

    const framesToRender: number[] = [];
    for (let f = 0; f <= duration; f += step) {
      framesToRender.push(f);
    }

    const mime = opts?.format === 'png' ? 'image/png' : 'image/jpeg';
    const prefix = opts?.format === 'png' ? /^data:image\/png;base64,/ : /^data:image\/jpeg;base64,/;
    const out: string[] = [];

    try {
      for (let i = 0; i < framesToRender.length; i += 1) {
        const frame = framesToRender[i]!;
        this.editor.setCurrentFrame(frame);
        this.syncFromEditor();
        this.renderActiveCamera();
        if (this.renderer) {
          const url = this.renderer.domElement.toDataURL(mime, 0.86);
          out.push(url.replace(prefix, ''));
        }
        opts?.onProgress?.(i + 1, framesToRender.length);
        await new Promise((r) => setTimeout(r, 0));
      }
      return out;
    } finally {
      this.cameraMode = prevMode;
      if (this.grid) this.grid.visible = prevGrid;
      if (this.renderer) {
        this.renderer.setPixelRatio(prevPixelRatio);
        this.renderer.setSize(prevW, prevH, true);
        this.composer?.setSize(prevW, prevH);
        this.bloomPass?.resolution.set(prevW, prevH);
      }
      if (this.shotCamera) {
        this.shotCamera.aspect = prevW / prevH;
        this.shotCamera.updateProjectionMatrix();
      }
      if (this.orbitCamera) {
        this.orbitCamera.aspect = prevW / prevH;
        this.orbitCamera.updateProjectionMatrix();
      }
      this.editor.setCurrentFrame(prevFrame);
      this.syncFromEditor();
      if (hadTransform) this.transform?.attach(hadTransform);
    }
  }

  async exportSceneToGlb(): Promise<ArrayBuffer> {
    if (!this.scene) throw new Error('Scene is not mounted');
    const exporter = new GLTFExporter();
    const exportScene = new THREE.Scene();
    for (const [id, obj] of this.objectsById.entries()) {
      const node = this.editor.getState().nodes.find((n) => n.id === id);
      if (!node || !node.visible) continue;
      if (node.type === 'primitive' || node.type === 'text3d' || node.type === 'glb_asset') {
        exportScene.add(obj.clone(true));
      }
    }
    return new Promise<ArrayBuffer>((resolve, reject) => {
      exporter.parse(
        exportScene,
        (res) => {
          if (res instanceof ArrayBuffer) resolve(res);
          else reject(new Error('Expected binary GLB ArrayBuffer'));
        },
        (err) => reject(err instanceof Error ? err : new Error('GLTF export failed')),
        { binary: true },
      );
    });
  }

  private pickAtPointer(e: PointerEvent): void {
    const cam = this.getRenderCamera();
    if (!this.renderer || !cam || !this.scene) return;
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    this.pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointer, cam);

    const pickables = Array.from(this.objectsById.values());
    const hits = this.raycaster.intersectObjects(pickables, true);
    let foundId: string | null = null;
    for (const hit of hits) {
      let cur: THREE.Object3D | null = hit.object;
      while (cur) {
        if (typeof cur.userData?.novaNodeId === 'string') {
          foundId = cur.userData.novaNodeId as string;
          break;
        }
        cur = cur.parent;
      }
      if (foundId) break;
    }
    this.editor.select(foundId);
    this.options.onSelect?.(foundId);
  }

  private commitGizmoTransform(): void {
    const attached = this.transform?.object;
    const nodeId = attached?.userData?.novaNodeId as string | undefined;
    if (!attached || !nodeId || this.editor.commands.isReadOnly()) return;

    const round = (v: number) => Math.round(v * 1000) / 1000;
    const pos: Vec3 = [round(attached.position.x), round(attached.position.y), round(attached.position.z)];
    const rot: Vec3 = [round(attached.rotation.x), round(attached.rotation.y), round(attached.rotation.z)];
    const scl: Vec3 = [round(attached.scale.x), round(attached.scale.y), round(attached.scale.z)];
    this.editor.commands.execute({
      type: 'updateObjects',
      patches: [{ id: nodeId, patch: { position: pos, rotation: rot, scale: scl } }],
    });
  }

  private applyEnvironmentState(env: Scene3DEnvironment, userLightCount = 0): void {
    if (!this.scene) return;
    const isSunset = env.hdriPreset === 'sunset';
    const isNight = env.hdriPreset === 'night';

    if (isSunset || isNight) {
      if (!this.cinematicSkyMesh) {
        this.cinematicSkyMesh = createCinematicSkyDome(isNight ? 'night' : 'sunset');
        this.scene.add(this.cinematicSkyMesh);
      }
      this.cinematicSkyMesh.visible = true;
      const mat = this.cinematicSkyMesh.material;
      if (mat instanceof THREE.ShaderMaterial && mat.uniforms.uIsNight) {
        mat.uniforms.uIsNight.value = isNight ? 1.0 : 0.0;
      }
      this.scene.background = null;
      this.scene.fog = new THREE.FogExp2(isNight ? '#070A16' : '#341836', isNight ? 0.0085 : 0.0040);
      if (this.shadowCatcher) this.shadowCatcher.visible = false;

      if (this.renderer) {
        if (isSunset && !this.sunsetEnvTarget) {
          this.sunsetEnvTarget = generateSkyEnvMap(this.renderer, 'sunset');
        }
        if (isNight && !this.nightEnvTarget) {
          this.nightEnvTarget = generateSkyEnvMap(this.renderer, 'night');
        }
      }
      const chosenTarget = isNight ? this.nightEnvTarget : this.sunsetEnvTarget;
      this.scene.environment = chosenTarget?.texture ?? this.envRenderTarget?.texture ?? null;
    } else {
      if (this.cinematicSkyMesh) this.cinematicSkyMesh.visible = false;
      this.scene.fog = null;
      if (this.shadowCatcher) this.shadowCatcher.visible = true;

      const useBackdrop = env.studioBackdrop !== false;
      if (useBackdrop) {
        if (!this.backdropTexture || this.backdropBgColor !== env.backgroundColor) {
          this.backdropTexture?.dispose();
          this.backdropTexture = createStudioBackdropTexture(env.backgroundColor);
          this.backdropBgColor = env.backgroundColor;
        }
        this.scene.background = this.backdropTexture ?? new THREE.Color(env.backgroundColor);
      } else {
        this.scene.background = new THREE.Color(env.backgroundColor);
      }

      const hdri = HDRI_INTENSITY[env.hdriPreset] ?? HDRI_INTENSITY.studio;
      this.scene.environment = hdri.env > 0 && this.envRenderTarget ? this.envRenderTarget.texture : null;
    }

    const hdri = HDRI_INTENSITY[env.hdriPreset] ?? HDRI_INTENSITY.studio;
    this.scene.environmentIntensity = isSunset ? 1.25 : isNight ? 0.9 : hdri.env;
    if (this.scene.environmentRotation) {
      this.scene.environmentRotation.y = ((env.hdriRotation ?? 0) * Math.PI) / 180;
    }

    const rigScale = userLightCount >= 3 ? 0.55 : userLightCount >= 2 ? 0.72 : 1.0;
    if (this.ambientLight) {
      this.ambientLight.color.set(isSunset ? '#FF9D6C' : hdri.color);
      this.ambientLight.groundColor.set(isSunset ? '#1D1135' : '#1E293B');
      this.ambientLight.intensity = (isSunset ? 0.85 : hdri.ambient * 0.72) * rigScale;
    }
    if (this.studioKeyLight) {
      if (isSunset) {
        this.studioKeyLight.color.set('#FFA45B');
        this.studioKeyLight.position.set(4, 15, -45);
        this.studioKeyLight.intensity = 2.4 * rigScale;
        this.studioKeyLight.shadow.camera.left = -35;
        this.studioKeyLight.shadow.camera.right = 35;
        this.studioKeyLight.shadow.camera.top = 35;
        this.studioKeyLight.shadow.camera.bottom = -35;
        this.studioKeyLight.shadow.camera.far = 140;
        this.studioKeyLight.shadow.camera.updateProjectionMatrix();
      } else {
        this.studioKeyLight.color.set('#FFF8ED');
        this.studioKeyLight.position.set(5.5, 8.5, 5.5);
        this.studioKeyLight.intensity = 1.65 * rigScale;
      }
    }
    if (this.studioFillLight) {
      this.studioFillLight.color.set(isSunset ? '#FF3B9A' : '#BAE6FD');
      this.studioFillLight.intensity = (isSunset ? 0.85 : 0.65) * rigScale;
    }
    if (this.studioRimLight) {
      this.studioRimLight.color.set(isSunset ? '#22D3EE' : '#C4B5FD');
      this.studioRimLight.intensity = (isSunset ? 0.95 : 0.8) * rigScale;
    }

    if (this.renderer) {
      this.renderer.toneMappingExposure = env.exposure ?? 1.0;
    }

    const pp = env.postProcessing;
    this.bloomEnabled = Boolean(pp?.bloomEnabled);
    this.vignetteEnabled = Boolean(pp?.vignette);
    if (this.bloomPass && pp) {
      this.bloomPass.strength = pp.bloomStrength;
      this.bloomPass.threshold = pp.bloomThreshold;
    }
  }

  private createMaterialForNode(node: Scene3DNode): THREE.MeshPhysicalMaterial {
    const m = node.material;
    let map: THREE.Texture | null = null;
    const texDataUrl = m?.textureBinding?.dataUrl;
    if (texDataUrl) {
      const cached = this.textureCache.get(texDataUrl);
      if (cached) {
        map = cached;
      } else {
        const tex = this.textureLoader.load(texDataUrl);
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.needsUpdate = true;
        this.textureCache.set(texDataUrl, tex);
        map = tex;
      }
    }

    return new THREE.MeshPhysicalMaterial({
      color: new THREE.Color(texDataUrl ? '#FFFFFF' : (m?.color ?? '#7C5CFF')),
      map,
      metalness: m?.metalness ?? 0.15,
      roughness: m?.roughness ?? 0.45,
      opacity: m?.opacity ?? 1,
      transparent: (m?.opacity ?? 1) < 1 || (m?.transmission ?? 0) > 0,
      transmission: m?.transmission ?? 0,
      ior: m?.ior ?? 1.5,
      emissive: new THREE.Color(m?.emissive ?? '#000000'),
      emissiveIntensity: m?.emissiveIntensity ?? 0,
      wireframe: Boolean(m?.wireframe),
    });
  }

  syncFromEditor(): void {
    if (!this.scene) return;
    const state = this.editor.getState();
    const userLights = state.nodes.filter((n) => n.type === 'light' && n.visible).length;
    this.applyEnvironmentState(state.environment, userLights);

    const seenIds = new Set<string>();
    for (const node of state.nodes) {
      seenIds.add(node.id);
      const pose = evaluateNodeAtFrame(node, state.currentFrame);
      let obj: THREE.Object3D | undefined = this.objectsById.get(node.id);

      if (!obj) {
        const created = this.createThreeObject(node);
        if (!created) continue;
        obj = created;
        obj.userData.novaNodeId = node.id;
        this.objectsById.set(node.id, obj);
        this.scene.add(obj);
      } else if (node.type === 'primitive' && obj instanceof THREE.Mesh) {
        if (obj.userData.primitive !== node.primitive) {
          obj.geometry.dispose();
          obj.geometry = createGeometryForPrimitive(node);
          obj.userData.primitive = node.primitive;
        }
        const prevOrig = this.originalMaterials.get(obj);
        if (prevOrig instanceof THREE.Material) prevOrig.dispose();
        const freshMat = this.createMaterialForNode(node);
        this.originalMaterials.set(obj, freshMat);
        obj.material = freshMat;
      } else if (node.type === 'text3d' && obj instanceof THREE.Group && node.text3d) {
        const nextSig = JSON.stringify(node.text3d);
        const nextMat = this.createMaterialForNode(node);
        if (obj.userData.novaTextSignature !== nextSig) {
          this.scene.remove(obj);
          const rebuilt = createText3DMeshGroup(node.text3d, nextMat, node.id);
          rebuilt.userData.novaNodeId = node.id;
          this.objectsById.set(node.id, rebuilt);
          this.scene.add(rebuilt);
          obj = rebuilt;
        } else {
          obj.traverse((child) => {
            if (child instanceof THREE.Mesh) {
              this.originalMaterials.set(child, nextMat);
              child.material = nextMat;
            }
          });
        }
      } else if (node.type === 'light' && obj instanceof THREE.Light && node.light) {
        obj.color.set(node.light.color);
        obj.intensity =
          node.light.kind === 'directional' ? node.light.intensity : node.light.intensity * 10;
      }

      if (node.type === 'glb_asset' && node.assetId) {
        const cacheKey = `${node.id}:${node.assetId}:v${node.assetVersion ?? 0}`;
        if (!this.loadedAssets.has(cacheKey)) {
          this.loadGlbIntoGroup(node, obj, (node.assetVersion ?? 0) > 0);
        }
      }

      this.applyShadingToSubtree(obj);

      obj.visible =
        node.type === 'camera' && this.cameraMode === 'active-camera' ? false : node.visible;
      obj.position.set(pose.position[0], pose.position[1], pose.position[2]);
      obj.rotation.set(pose.rotation[0], pose.rotation[1], pose.rotation[2]);
      obj.scale.set(pose.scale[0], pose.scale[1], pose.scale[2]);
    }

    // Update Shot Camera from timeline cut / active camera
    const activeCamNode = resolveActiveCameraAtFrame(
      state.nodes,
      state.environment,
      state.currentFrame,
    );
    if (activeCamNode && this.shotCamera) {
      const camPose = evaluateNodeAtFrame(activeCamNode, state.currentFrame);
      this.shotCamera.position.set(camPose.position[0], camPose.position[1], camPose.position[2]);
      if (camPose.fov && this.shotCamera.fov !== camPose.fov) {
        this.shotCamera.fov = camPose.fov;
        this.shotCamera.updateProjectionMatrix();
      }
      if (camPose.lookAt) {
        this.shotCamera.lookAt(camPose.lookAt[0], camPose.lookAt[1], camPose.lookAt[2]);
      } else {
        this.shotCamera.rotation.set(camPose.rotation[0], camPose.rotation[1], camPose.rotation[2]);
      }
    }

    for (const [id, obj] of Array.from(this.objectsById.entries())) {
      if (!seenIds.has(id)) {
        if (this.transform?.object === obj) {
          this.transform.detach();
        }
        this.scene.remove(obj);
        this.objectsById.delete(id);
      }
    }

    this.syncSelectionOnly();
    this.emitStats();
  }

  private syncSelectionOnly(): void {
    if (!this.transform) return;
    if (
      this.options.readOnly ||
      this.editor.commands.isReadOnly() ||
      this.physicsRunning ||
      this.cameraMode === 'active-camera'
    ) {
      this.transform.detach();
      return;
    }
    const selectedId = this.editor.getState().selectedId;
    const obj = selectedId ? this.objectsById.get(selectedId) : undefined;
    if (obj) {
      this.transform.attach(obj);
    } else {
      this.transform.detach();
    }
  }

  private createThreeObject(node: Scene3DNode): THREE.Object3D | null {
    if (node.type === 'primitive') {
      const mesh = new THREE.Mesh(
        createGeometryForPrimitive(node),
        this.createMaterialForNode(node),
      );
      mesh.castShadow = node.primitive !== 'plane';
      mesh.receiveShadow = true;
      mesh.userData.primitive = node.primitive;
      return mesh;
    }
    if (node.type === 'text3d') {
      const cfg = node.text3d ?? {
        text: 'NOVA',
        fontSize: 1,
        depth: 0.28,
        bevelEnabled: true,
        bevelSize: 0.04,
      };
      return createText3DMeshGroup(cfg, this.createMaterialForNode(node), node.id);
    }
    if (node.type === 'glb_asset') {
      const group = new THREE.Group();
      const placeholder = new THREE.Mesh(
        new THREE.BoxGeometry(0.8, 0.8, 0.8),
        new THREE.MeshBasicMaterial({ color: '#22D3EE', wireframe: true }),
      );
      placeholder.name = 'nova-glb-placeholder';
      group.add(placeholder);
      return group;
    }
    if (node.type === 'light') {
      const cfg = node.light ?? {
        kind: 'directional',
        color: '#FFFFFF',
        intensity: 2.5,
        castShadow: true,
      };
      if (cfg.kind === 'point') {
        const l = new THREE.PointLight(cfg.color, cfg.intensity * 10);
        l.castShadow = cfg.castShadow;
        return l;
      }
      if (cfg.kind === 'spot') {
        const l = new THREE.SpotLight(cfg.color, cfg.intensity * 10);
        l.castShadow = cfg.castShadow;
        return l;
      }
      const l = new THREE.DirectionalLight(cfg.color, cfg.intensity);
      l.castShadow = cfg.castShadow;
      l.shadow.mapSize.set(1024, 1024);
      return l;
    }
    if (node.type === 'camera') {
      const marker = new THREE.Mesh(
        new THREE.ConeGeometry(0.25, 0.5, 4),
        new THREE.MeshBasicMaterial({ color: '#FACC15', wireframe: true }),
      );
      marker.rotation.x = Math.PI / 2;
      return marker;
    }
    return new THREE.Group();
  }

  private loadGlbIntoGroup(node: Scene3DNode, container: THREE.Object3D, cacheBust = false): void {
    const assetId = node.assetId;
    const resolver = this.options.resolveAssetUrl;
    if (!assetId || !resolver) return;
    const cacheKey = `${node.id}:${assetId}:v${node.assetVersion ?? 0}`;
    this.loadedAssets.add(cacheKey);

    void Promise.resolve(resolver(assetId)).then((url) => {
      if (this.destroyed || !url) return;
      const isPresigned = /[?&]X-Amz-Signature=/i.test(url);
      const finalUrl =
        cacheBust && !isPresigned
          ? `${url}${url.includes('?') ? '&' : '?'}v=${node.assetVersion ?? Date.now()}`
          : url;

      this.gltfLoader.load(
        finalUrl,
        (gltf) => {
          if (this.destroyed) return;
          const placeholder = container.getObjectByName('nova-glb-placeholder');
          if (placeholder) container.remove(placeholder);
          const prevContent = container.getObjectByName('nova-glb-content');
          if (prevContent) container.remove(prevContent);

          const wrapper = new THREE.Group();
          wrapper.name = 'nova-glb-content';

          gltf.scene.traverse((child) => {
            child.userData.novaNodeId = node.id;
            if (child instanceof THREE.Mesh) {
              child.castShadow = true;
              child.receiveShadow = true;
              const mats = Array.isArray(child.material) ? child.material : [child.material];
              for (const mat of mats) {
                if (mat instanceof THREE.MeshStandardMaterial || mat instanceof THREE.MeshPhysicalMaterial) {
                  mat.envMapIntensity = Math.max(1.35, mat.envMapIntensity ?? 1);
                }
              }
              this.originalMaterials.set(child, child.material);
            }
          });

          if (!node.preserveScale) {
            // Auto-center X/Z, sit on ground (min.y = 0), and normalize extreme scales to ~2.4 studio units
            const rawBox = new THREE.Box3().setFromObject(gltf.scene);
            if (!rawBox.isEmpty()) {
              const size = rawBox.getSize(new THREE.Vector3());
              const maxDim = Math.max(size.x, size.y, size.z);
              if (maxDim > 0) {
                const normScale = 2.4 / maxDim;
                gltf.scene.scale.multiplyScalar(normScale);
                gltf.scene.updateMatrixWorld(true);
              }
              const scaledBox = new THREE.Box3().setFromObject(gltf.scene);
              const center = scaledBox.getCenter(new THREE.Vector3());
              gltf.scene.position.x -= center.x;
              gltf.scene.position.z -= center.z;
              gltf.scene.position.y -= scaledBox.min.y;
            }
          }

          wrapper.add(gltf.scene);
          wrapper.userData.novaNodeId = node.id;
          container.add(wrapper);
          this.applyShadingToSubtree(wrapper);
          this.emitStats();
        },
        undefined,
        () => {
          // Leave wireframe placeholder on load failure
        },
      );
    });
  }

  destroy(): void {
    this.destroyed = true;
    this.physicsRunning = false;
    this.physicsRunner?.dispose();
    this.physicsRunner = null;
    if (this.rafId !== null) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.unsubEditor?.();
    this.unsubEditor = null;
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    this.transform?.dispose();
    this.orbit?.dispose();
    this.composer?.dispose();
    this.envRenderTarget?.dispose();
    this.sunsetEnvTarget?.dispose();
    this.nightEnvTarget?.dispose();
    this.sunsetEnvTarget = null;
    this.nightEnvTarget = null;
    if (this.cinematicSkyMesh) {
      this.cinematicSkyMesh.geometry.dispose();
      if (this.cinematicSkyMesh.material instanceof THREE.Material) {
        this.cinematicSkyMesh.material.dispose();
      }
      this.cinematicSkyMesh = null;
    }
    this.backdropTexture?.dispose();
    this.backdropTexture = null;
    this.clayMaterial.dispose();
    this.wireframeMaterial.dispose();
    this.normalMaterial.dispose();
    if (this.shadowCatcher) {
      this.shadowCatcher.geometry.dispose();
      if (this.shadowCatcher.material instanceof THREE.Material) {
        this.shadowCatcher.material.dispose();
      }
      this.shadowCatcher = null;
    }
    for (const tex of this.textureCache.values()) {
      tex.dispose();
    }
    this.textureCache.clear();
    this.remoteMarkers.clear();
    if (this.renderer) {
      this.renderer.dispose();
      this.renderer.domElement.remove();
      this.renderer = null;
    }
    this.objectsById.clear();
    this.scene = null;
    this.orbitCamera = null;
    this.shotCamera = null;
    this.container = null;
  }
}
