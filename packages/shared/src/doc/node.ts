import { z } from 'zod';

export const DOC_SCHEMA_VERSION = 1;
export const DEFAULT_PAGE_ID = 'page:main';
export const MAX_REALTIME_MESSAGE_BYTES = 1024 * 1024;

export const PRESENCE_COLORS = [
  '#F87171',
  '#FB923C',
  '#FACC15',
  '#4ADE80',
  '#2DD4BF',
  '#60A5FA',
  '#A78BFA',
  '#F472B6',
  '#E879F9',
  '#94A3B8',
] as const;

export function colorForUserId(userId: string): string {
  let hash = 0;
  for (let i = 0; i < userId.length; i += 1) {
    hash = (hash * 31 + userId.charCodeAt(i)) >>> 0;
  }
  const color = PRESENCE_COLORS[hash % PRESENCE_COLORS.length];
  return color ?? PRESENCE_COLORS[0];
}

export const NODE_TYPES = [
  'rect',
  'ellipse',
  'line',
  'text',
  'image',
  'group',
  'frame',
] as const;
export const NodeTypeSchema = z.enum(NODE_TYPES);
export type NodeType = z.infer<typeof NodeTypeSchema>;

export const TOOL_IDS = [
  'select',
  'hand',
  'rect',
  'ellipse',
  'line',
  'text',
  'image',
  'frame',
] as const;
export const ToolIdSchema = z.enum(TOOL_IDS);
export type ToolId = z.infer<typeof ToolIdSchema>;

export interface FramePreset {
  id: string;
  label: string;
  width: number;
  height: number;
}

export const FRAME_PRESETS: readonly FramePreset[] = [
  { id: 'instagram-post', label: 'Instagram Post', width: 1080, height: 1080 },
  { id: 'desktop-hd', label: 'Desktop HD', width: 1920, height: 1080 },
  { id: 'slide-16-9', label: 'Slide 16:9', width: 1280, height: 720 },
  { id: 'mobile', label: 'Mobile', width: 390, height: 844 },
  { id: 'social-banner', label: 'Social Banner', width: 1200, height: 628 },
] as const;

export const TextAlignSchema = z.enum(['left', 'center', 'right']);
export type TextAlign = z.infer<typeof TextAlignSchema>;

export const GradientStopSchema = z.object({
  offset: z.number().finite().min(0).max(1),
  color: z.string().min(1),
});
export type GradientStop = z.infer<typeof GradientStopSchema>;

export const FillGradientSchema = z.object({
  type: z.enum(['linear', 'radial']),
  angle: z.number().finite().default(90),
  stops: z.array(GradientStopSchema).min(2).max(8),
});
export type FillGradient = z.infer<typeof FillGradientSchema>;

export const DropShadowSchema = z.object({
  color: z.string().min(1).default('#00000080'),
  blur: z.number().finite().min(0).max(200).default(12),
  offsetX: z.number().finite().default(0),
  offsetY: z.number().finite().default(4),
});
export type DropShadow = z.infer<typeof DropShadowSchema>;

export const CanvasNodeSchema = z.object({
  id: z.string().min(1),
  type: NodeTypeSchema,
  pageId: z.string().min(1).default(DEFAULT_PAGE_ID),
  parentId: z.string().min(1).nullable().default(null),
  index: z.string().min(1),
  name: z.string().max(200),
  x: z.number().finite(),
  y: z.number().finite(),
  width: z.number().finite().min(0),
  height: z.number().finite().min(0),
  rotation: z.number().finite().default(0),
  opacity: z.number().finite().min(0).max(1).default(1),
  visible: z.boolean().default(true),
  locked: z.boolean().default(false),
  clipContent: z.boolean().optional(),
  fill: z.string().nullable().default('#7C5CFF'),
  fillGradient: FillGradientSchema.nullable().optional(),
  stroke: z.string().nullable().default(null),
  strokeWidth: z.number().finite().min(0).default(0),
  shadow: DropShadowSchema.nullable().optional(),
  blurRadius: z.number().finite().min(0).max(100).optional(),
  cornerRadius: z.number().finite().min(0).optional(),
  points: z.array(z.number().finite()).optional(),
  text: z.string().optional(),
  fontFamily: z.string().min(1).optional(),
  fontSize: z.number().finite().positive().optional(),
  fontWeight: z.union([z.number().int().min(100).max(900), z.string().min(1)]).optional(),
  align: TextAlignSchema.optional(),
  lineHeight: z.number().finite().positive().optional(),
  assetId: z.string().min(1).optional(),
  createdBy: z.string().min(1),
  updatedAt: z.number().finite(),
});

export type CanvasNode = z.infer<typeof CanvasNodeSchema>;

export const PresenceUserSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  color: z.string().min(1),
  avatarUrl: z.string().optional(),
});

export const PointSchema = z.object({
  x: z.number().finite(),
  y: z.number().finite(),
});

export type Point = z.infer<typeof PointSchema>;

export const ViewportStateSchema = z.object({
  x: z.number().finite(),
  y: z.number().finite(),
  zoom: z.number().finite().positive(),
});

export type ViewportState = z.infer<typeof ViewportStateSchema>;

export const PresenceSchema = z.object({
  user: PresenceUserSchema,
  cursor: PointSchema.nullable(),
  selection: z.array(z.string().min(1)),
  tool: ToolIdSchema,
  dragging: z
    .object({
      ids: z.array(z.string().min(1)),
      dx: z.number().finite(),
      dy: z.number().finite(),
    })
    .optional(),
  viewport: ViewportStateSchema.optional(),
});

export type Presence = z.infer<typeof PresenceSchema>;
