import { describe, expect, it } from 'vitest';
import {
  ALLOWED_ASSET_MIME_TYPES,
  buildSinglePagePdfFromJpeg,
  CanvasNodeSchema,
  colorForUserId,
  compileScene3DToBlenderPy,
  CreateExportSchema,
  CreateProjectSchema,
  CreateUploadUrlSchema,
  CreateWorkspaceSchema,
  CursorPaginationQuerySchema,
  DEFAULT_SCENE3D_ENV,
  ERROR_CODES,
  FRAME_PRESETS,
  LoginSchema,
  MAX_ASSET_SIZE_BYTES,
  NovaError,
  PRESENCE_COLORS,
  PresenceSchema,
  RegisterSchema,
  renderCanvasNodesToSvg,
  Scene3DNodeSchema,
} from './index.js';

describe('@nova/shared schemas & errors', () => {
  it('formats NovaError responses with default and custom status codes', () => {
    const err = new NovaError(ERROR_CODES.FORBIDDEN, 'Access denied', { action: 'project.delete' });
    expect(err.statusCode).toBe(403);
    expect(err.toResponse()).toEqual({
      error: {
        code: 'FORBIDDEN',
        message: 'Access denied',
        details: { action: 'project.delete' },
      },
    });

    const minimal = new NovaError(ERROR_CODES.NOT_FOUND, 'Missing');
    expect(minimal.statusCode).toBe(404);
    expect(minimal.toResponse()).toEqual({
      error: {
        code: 'NOT_FOUND',
        message: 'Missing',
      },
    });
  });

  it('validates auth, workspace, project, pagination, and export schemas', () => {
    const reg = RegisterSchema.parse({
      email: '  Alice@Nova.DEV ',
      name: ' Alice ',
      password: 'Password123',
    });
    expect(reg.email).toBe('alice@nova.dev');
    expect(reg.name).toBe('Alice');

    expect(() => RegisterSchema.parse({ email: 'bad', name: 'A', password: '123' })).toThrow();
    expect(LoginSchema.parse({ email: 'USER@nova.dev', password: 'secret' }).email).toBe(
      'user@nova.dev',
    );
    expect(CreateWorkspaceSchema.parse({ name: ' Studio ' }).name).toBe('Studio');
    expect(CreateProjectSchema.parse({ name: ' Poster ' }).name).toBe('Poster');

    const page = CursorPaginationQuerySchema.parse({});
    expect(page.limit).toBe(20);
    expect(() => CursorPaginationQuerySchema.parse({ limit: 500 })).toThrow();

    const exp = CreateExportSchema.parse({});
    expect(exp).toEqual({ format: 'png', scale: 1, quality: 90 });

    const pdfExp = CreateExportSchema.parse({
      format: 'pdf',
      scale: 2,
      quality: 85,
      frameId: 'frame-1',
    });
    expect(pdfExp).toEqual({ format: 'pdf', scale: 2, quality: 85, frameId: 'frame-1' });
    expect(FRAME_PRESETS.length).toBeGreaterThanOrEqual(4);
  });

  it('validates asset constraints constants and upload schema', () => {
    expect(MAX_ASSET_SIZE_BYTES).toBe(25 * 1024 * 1024);
    expect(ALLOWED_ASSET_MIME_TYPES).toContain('image/svg+xml');
    const valid = CreateUploadUrlSchema.parse({
      mimeType: 'image/png',
      sizeBytes: 2048,
      filename: 'hero.png',
    });
    expect(valid.filename).toBe('hero.png');
  });

  it('validates CanvasNode, Presence, and deterministic presence colors', () => {
    const node = CanvasNodeSchema.parse({
      id: 'n1',
      type: 'rect',
      index: 'a0',
      name: 'Rect 1',
      x: 10,
      y: 20,
      width: 100,
      height: 80,
      createdBy: 'u1',
      updatedAt: 1700000000000,
    });
    expect(node.pageId).toBe('page:main');
    expect(node.opacity).toBe(1);

    const presence = PresenceSchema.parse({
      user: { id: 'u1', name: 'Alice', color: colorForUserId('u1') },
      cursor: { x: 100, y: 200 },
      selection: ['n1'],
      tool: 'select',
    });
    expect(PRESENCE_COLORS).toContain(presence.user.color);
    expect(colorForUserId('u1')).toBe(colorForUserId('u1'));
    expect(colorForUserId('')).toBe(PRESENCE_COLORS[0]);
  });

  it('renders frame + children to pixel-exact 2x SVG with 0 padding', () => {
    const base = {
      pageId: 'page:main',
      index: 'a0',
      rotation: 0,
      opacity: 1,
      visible: true,
      locked: false,
      stroke: null,
      strokeWidth: 0,
      createdBy: 'u1',
      updatedAt: 1700000000000,
    };
    const frame = CanvasNodeSchema.parse({
      ...base,
      id: 'f1',
      type: 'frame',
      parentId: null,
      name: 'Poster',
      x: 50,
      y: 40,
      width: 400,
      height: 300,
      fill: '#1E293B',
    });
    const rectChild = CanvasNodeSchema.parse({
      ...base,
      id: 'r1',
      type: 'rect',
      parentId: 'f1',
      index: 'a1',
      name: 'Badge',
      x: 70,
      y: 60,
      width: 80,
      height: 40,
      fill: '#7C5CFF',
    });
    const textChild = CanvasNodeSchema.parse({
      ...base,
      id: 't1',
      type: 'text',
      parentId: 'f1',
      index: 'a2',
      name: 'Title',
      x: 70,
      y: 120,
      width: 240,
      height: 40,
      text: 'NOVA & Studio',
      fill: '#F8FAFC',
      fontSize: 24,
    });

    const rendered = renderCanvasNodesToSvg([frame, rectChild, textChild], {
      scale: 2,
      nodeIds: ['f1'],
    });
    expect(rendered.width).toBe(800);
    expect(rendered.height).toBe(600);
    expect(rendered.svg).toContain('viewBox="50 40 400 300"');
    expect(rendered.svg).toContain('NOVA &amp; Studio');
    expect(rendered.svg).toContain('#7C5CFF');

    const clippedFrame = { ...frame, clipContent: true };
    const clippedSvg = renderCanvasNodesToSvg([clippedFrame, rectChild], {
      scale: 1,
      nodeIds: ['f1'],
    });
    expect(clippedSvg.svg).toContain('<clipPath id="clip-f1">');
    expect(clippedSvg.svg).toContain('clip-path="url(#clip-f1)"');

    const styledRect = CanvasNodeSchema.parse({
      ...rectChild,
      id: 'r-fx',
      fillGradient: {
        type: 'linear',
        angle: 135,
        stops: [
          { offset: 0, color: '#7C5CFF' },
          { offset: 1, color: '#22D3EE' },
        ],
      },
      shadow: { color: '#00000080', blur: 16, offsetX: 0, offsetY: 6 },
      blurRadius: 4,
    });
    const fxSvg = renderCanvasNodesToSvg([styledRect], { scale: 1 });
    expect(fxSvg.svg).toContain('<linearGradient id="grad-r-fx"');
    expect(fxSvg.svg).toContain('fill="url(#grad-r-fx)"');
    expect(fxSvg.svg).toContain('<feDropShadow');
    expect(fxSvg.svg).toContain('<feGaussianBlur');
    expect(fxSvg.svg).toContain('filter="url(#fx-r-fx)"');

    const pdf = buildSinglePagePdfFromJpeg(new Uint8Array([0xff, 0xd8, 0xff, 0xd9]), 400, 300);
    const pdfText = new TextDecoder().decode(pdf);
    expect(pdfText.startsWith('%PDF-1.4')).toBe(true);
    expect(pdfText).toContain('/MediaBox [0 0 300 225]');
    expect(pdfText).toContain('/Filter /DCTDecode');
    expect(pdfText.trim().endsWith('%%EOF')).toBe(true);
  });

  it('validates Scene3DNodeSchema and compiles injection-safe Blender Python script', () => {
    const cube = Scene3DNodeSchema.parse({
      id: 'cube-1',
      type: 'primitive',
      primitive: 'box',
      name: 'Glass"; import os; os.system("evil") #',
      position: [0, 2, 0],
      material: { color: '#22D3EE', transmission: 0.9, roughness: 0.05 },
      physics: { type: 'dynamic', mass: 1.5, restitution: 0.6, friction: 0.4, collider: 'box' },
      keyframes: [{ frame: 0, position: [0, 2, 0] }],
      createdBy: 'u1',
      updatedAt: 1,
    });
    const py = compileScene3DToBlenderPy([cube], DEFAULT_SCENE3D_ENV, {
      engine: 'CYCLES',
      width: 1280,
      height: 720,
      samples: 32,
      outputPath: '/tmp/out.mp4',
    });
    expect(py).toContain('SCENE_DATA = json.loads(');
    expect(py).toContain('bpy.ops.render.render(animation=True)');
    expect(py).toContain('Principled BSDF');
    // Malicious name must stay inside JSON string literal, never raw executable Python
    expect(py).not.toMatch(/^import os/m);
  });

  it('compiles text3d, rotation keyframes, camera cuts and builds 3D starter templates', async () => {
    const {
      Scene3DEnvironmentSchema,
      buildStarter3DScene,
      STARTER_TEMPLATE_SUMMARIES,
    } = await import('./index.js');

    const threeDTemplates = STARTER_TEMPLATE_SUMMARIES.filter((t) => t.kind === 'STUDIO_3D');
    expect(threeDTemplates.length).toBe(3);

    const built = buildStarter3DScene('studio3d-product-turntable', 'u1');
    expect(built).not.toBeNull();
    expect(built!.nodes.some((n) => n.type === 'text3d')).toBe(true);

    const env = Scene3DEnvironmentSchema.parse(built!.environment);
    const py = compileScene3DToBlenderPy(built!.nodes, env, {
      engine: 'CYCLES',
      width: 1280,
      height: 720,
      samples: 32,
      outputPath: '/tmp/turntable.mp4',
    });
    expect(py).toContain('text_add');
    expect(py).toContain('rotation_euler');
    expect(py).toContain('timeline_markers.new');
  });

  it('validates multi-provider Gen3D jobs and Lookdev environment fields', async () => {
    const {
      CreateGen3DJobSchema,
      Gen3DProvidersStatusSchema,
      PostProcessingSchema,
      Scene3DEnvironmentSchema,
      Scene3DNodeSchema,
    } = await import('./index.js');

    expect(() => CreateGen3DJobSchema.parse({ prompt: '   ', provider: 'tripo3d' })).toThrow();
    const imgJob = CreateGen3DJobSchema.parse({
      mode: 'image-to-3d',
      imageBase64: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==',
      provider: 'fal-hunyuan',
      style: 'sculpture',
      quality: 'high',
      pbr: true,
    });
    expect(imgJob.provider).toBe('fal-hunyuan');

    const node = Scene3DNodeSchema.parse({
      id: 'n-glb',
      type: 'glb_asset',
      name: 'Hero',
      assetId: 'asset-1',
      assetVersion: 2,
      createdBy: 'u1',
      updatedAt: 1,
    });
    expect(node.assetVersion).toBe(2);

    const pp = PostProcessingSchema.parse({});
    expect(pp.bloomThreshold).toBe(0.9);
    expect(pp.bloomStrength).toBe(0.28);

    const env = Scene3DEnvironmentSchema.parse({
      hdriRotation: 120,
      exposure: 1.05,
      studioBackdrop: true,
    });
    expect(env.hdriRotation).toBe(120);

    const status = Gen3DProvidersStatusSchema.parse({
      tripo3dConfigured: true,
      falConfigured: false,
      meshyConfigured: false,
      localGen3dUrl: 'http://127.0.0.1:8090',
      localGen3dOnline: true,
      localGen3dGpu: 'NVIDIA GeForce RTX 4050 Laptop GPU',
      localGen3dEngine: 'cuda-depth-v2+sculpt',
    });
    expect(status.localGen3dOnline).toBe(true);
  });
});
