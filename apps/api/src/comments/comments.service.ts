import { Inject, Injectable, type OnModuleDestroy } from '@nestjs/common';
import {
  can,
  COMMENTS_CHANNEL_PREFIX,
  ERROR_CODES,
  NovaError,
  type CommentThreadDto,
  type CreateCommentThreadDto,
  type ReplyCommentDto,
  type ResolveCommentDto,
} from '@nova/shared';
import { Redis } from 'ioredis';
import { getApiEnv } from '../common/env';
import { PermissionService } from '../permissions/permission.service';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class CommentsService implements OnModuleDestroy {
  private readonly redis: Redis;

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(PermissionService) private readonly permissions: PermissionService,
  ) {
    const env = getApiEnv();
    this.redis = new Redis(env.redisUrl, {
      maxRetriesPerRequest: null,
      lazyConnect: true,
    });
    this.redis.on('error', () => {});
  }

  async onModuleDestroy(): Promise<void> {
    await this.redis.quit().catch(() => {});
  }

  private async publishChange(projectId: string, threadId: string): Promise<void> {
    try {
      if (this.redis.status === 'wait') {
        await this.redis.connect();
      }
      await this.redis.publish(
        `${COMMENTS_CHANNEL_PREFIX}${projectId}`,
        JSON.stringify({ projectId, threadId }),
      );
    } catch {
      // Non-fatal in dev/offline test mode
    }
  }

  private mapThread(row: {
    id: string;
    projectId: string;
    nodeId: string | null;
    x: number;
    y: number;
    z?: number | null;
    resolvedAt: Date | null;
    createdById: string;
    createdAt: Date;
    updatedAt: Date;
    messages: Array<{
      id: string;
      threadId: string;
      body: string;
      createdAt: Date;
      author: { id: string; name: string; avatarUrl: string | null };
    }>;
  }): CommentThreadDto {
    return {
      id: row.id,
      projectId: row.projectId,
      nodeId: row.nodeId,
      x: row.x,
      y: row.y,
      z: row.z ?? null,
      resolvedAt: row.resolvedAt ? row.resolvedAt.toISOString() : null,
      createdById: row.createdById,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
      messages: row.messages.map((m) => ({
        id: m.id,
        threadId: m.threadId,
        body: m.body,
        createdAt: m.createdAt.toISOString(),
        author: {
          id: m.author.id,
          name: m.author.name,
          avatarUrl: m.author.avatarUrl,
        },
      })),
    };
  }

  async listThreads(userId: string, projectId: string): Promise<{ threads: CommentThreadDto[] }> {
    await this.permissions.assertProject(userId, projectId, 'project.view');
    const rows = await this.prisma.commentThread.findMany({
      where: { projectId },
      orderBy: { createdAt: 'asc' },
      include: {
        messages: {
          orderBy: { createdAt: 'asc' },
          include: {
            author: { select: { id: true, name: true, avatarUrl: true } },
          },
        },
      },
    });
    return { threads: rows.map((r) => this.mapThread(r)) };
  }

  async createThread(
    userId: string,
    projectId: string,
    dto: CreateCommentThreadDto,
  ): Promise<{ thread: CommentThreadDto }> {
    await this.permissions.assertProject(userId, projectId, 'comment.create');
    const created = await this.prisma.commentThread.create({
      data: {
        projectId,
        nodeId: dto.nodeId ?? null,
        x: dto.x,
        y: dto.y,
        z: dto.z ?? null,
        createdById: userId,
        messages: {
          create: {
            authorId: userId,
            body: dto.body,
          },
        },
      },
      include: {
        messages: {
          orderBy: { createdAt: 'asc' },
          include: {
            author: { select: { id: true, name: true, avatarUrl: true } },
          },
        },
      },
    });
    await this.publishChange(projectId, created.id);
    return { thread: this.mapThread(created) };
  }

  async replyThread(
    userId: string,
    projectId: string,
    threadId: string,
    dto: ReplyCommentDto,
  ): Promise<{ thread: CommentThreadDto }> {
    await this.permissions.assertProject(userId, projectId, 'comment.create');
    const existing = await this.prisma.commentThread.findFirst({
      where: { id: threadId, projectId },
      select: { id: true },
    });
    if (!existing) {
      throw new NovaError(ERROR_CODES.NOT_FOUND, 'Comment thread not found');
    }

    await this.prisma.commentMessage.create({
      data: {
        threadId,
        authorId: userId,
        body: dto.body,
      },
    });

    const updated = await this.prisma.commentThread.update({
      where: { id: threadId },
      data: { updatedAt: new Date() },
      include: {
        messages: {
          orderBy: { createdAt: 'asc' },
          include: {
            author: { select: { id: true, name: true, avatarUrl: true } },
          },
        },
      },
    });
    await this.publishChange(projectId, threadId);
    return { thread: this.mapThread(updated) };
  }

  async resolveThread(
    userId: string,
    projectId: string,
    threadId: string,
    dto: ResolveCommentDto,
  ): Promise<{ thread: CommentThreadDto }> {
    const access = await this.permissions.assertProject(userId, projectId, 'project.view');
    const existing = await this.prisma.commentThread.findFirst({
      where: { id: threadId, projectId },
      select: { id: true, createdById: true },
    });
    if (!existing) {
      throw new NovaError(ERROR_CODES.NOT_FOUND, 'Comment thread not found');
    }
    if (!can(access.role, 'comment.resolve') && existing.createdById !== userId) {
      throw new NovaError(ERROR_CODES.FORBIDDEN, 'Only editors, owners, or the author can resolve comments');
    }

    const updated = await this.prisma.commentThread.update({
      where: { id: threadId },
      data: { resolvedAt: dto.resolved ? new Date() : null },
      include: {
        messages: {
          orderBy: { createdAt: 'asc' },
          include: {
            author: { select: { id: true, name: true, avatarUrl: true } },
          },
        },
      },
    });
    await this.publishChange(projectId, threadId);
    return { thread: this.mapThread(updated) };
  }

  async deleteThread(userId: string, projectId: string, threadId: string): Promise<void> {
    const access = await this.permissions.assertProject(userId, projectId, 'project.view');
    const existing = await this.prisma.commentThread.findFirst({
      where: { id: threadId, projectId },
      select: { id: true, createdById: true },
    });
    if (!existing) {
      throw new NovaError(ERROR_CODES.NOT_FOUND, 'Comment thread not found');
    }
    if (!can(access.role, 'comment.resolve') && existing.createdById !== userId) {
      throw new NovaError(ERROR_CODES.FORBIDDEN, 'Only editors, owners, or the author can delete comments');
    }

    await this.prisma.commentThread.delete({ where: { id: threadId } });
    await this.publishChange(projectId, threadId);
  }
}
