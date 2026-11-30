import { z } from 'zod';

export const COMMENTS_CHANNEL_PREFIX = 'nova:comments:';

export const CreateCommentThreadSchema = z.object({
  x: z.number().finite(),
  y: z.number().finite(),
  z: z.number().finite().nullable().optional(),
  nodeId: z.string().min(1).max(64).nullable().optional(),
  body: z.string().trim().min(1).max(2000),
});

export type CreateCommentThreadDto = z.infer<typeof CreateCommentThreadSchema>;

export const ReplyCommentSchema = z.object({
  body: z.string().trim().min(1).max(2000),
});

export type ReplyCommentDto = z.infer<typeof ReplyCommentSchema>;

export const ResolveCommentSchema = z.object({
  resolved: z.boolean(),
});

export type ResolveCommentDto = z.infer<typeof ResolveCommentSchema>;

export const CommentAuthorSchema = z.object({
  id: z.string(),
  name: z.string(),
  avatarUrl: z.string().nullable(),
});

export type CommentAuthorDto = z.infer<typeof CommentAuthorSchema>;

export const CommentMessageSchema = z.object({
  id: z.string(),
  threadId: z.string(),
  author: CommentAuthorSchema,
  body: z.string(),
  createdAt: z.string(),
});

export type CommentMessageDto = z.infer<typeof CommentMessageSchema>;

export const CommentThreadSchema = z.object({
  id: z.string(),
  projectId: z.string(),
  nodeId: z.string().nullable(),
  x: z.number(),
  y: z.number(),
  z: z.number().nullable().optional(),
  resolvedAt: z.string().nullable(),
  createdById: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
  messages: z.array(CommentMessageSchema),
});

export type CommentThreadDto = z.infer<typeof CommentThreadSchema>;
