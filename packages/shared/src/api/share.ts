import { z } from 'zod';

import { ProjectKindSchema } from './project.js';

export const UpdateShareLinkSchema = z.object({
  enabled: z.boolean(),
  regenerate: z.boolean().optional(),
  expiresInDays: z.number().int().min(1).max(365).nullable().optional(),
});
export type UpdateShareLinkDto = z.infer<typeof UpdateShareLinkSchema>;

export const ShareLinkDtoSchema = z.object({
  id: z.string(),
  projectId: z.string(),
  token: z.string(),
  enabled: z.boolean(),
  expiresAt: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type ShareLinkDto = z.infer<typeof ShareLinkDtoSchema>;

export const PublicShareResolveResponseSchema = z.object({
  project: z.object({
    id: z.string(),
    name: z.string(),
    kind: ProjectKindSchema.default('CANVAS_2D'),
    updatedAt: z.string(),
  }),
  realtimeTicket: z.string(),
  realtimeUrl: z.string(),
  expiresAt: z.string(),
});
export type PublicShareResolveResponse = z.infer<typeof PublicShareResolveResponseSchema>;

export const TemplateSummarySchema = z.object({
  id: z.string(),
  name: z.string(),
  category: z.string(),
  description: z.string(),
  kind: ProjectKindSchema.default('CANVAS_2D'),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  accentColor: z.string(),
});
export type TemplateSummaryDto = z.infer<typeof TemplateSummarySchema>;

export const CreateProjectFromTemplateSchema = z.object({
  templateId: z.string().min(1).max(64),
  name: z.string().trim().min(1).max(120).optional(),
});
export type CreateProjectFromTemplateDto = z.infer<typeof CreateProjectFromTemplateSchema>;
