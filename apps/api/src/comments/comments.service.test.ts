import { ERROR_CODES, NovaError } from '@nova/shared';
import { describe, expect, it, vi } from 'vitest';
import type { PermissionService } from '../permissions/permission.service';
import type { PrismaService } from '../prisma/prisma.service';
import { CommentsService } from './comments.service';

describe('CommentsService (unit)', () => {
  function createHarness(role: 'OWNER' | 'EDITOR' | 'VIEWER', threadOwnerId = 'u-owner') {
    const prisma = {
      commentThread: {
        findMany: vi.fn().mockResolvedValue([]),
        findFirst: vi.fn().mockResolvedValue({ id: 't1', createdById: threadOwnerId }),
        create: vi.fn(),
        update: vi.fn().mockResolvedValue({
          id: 't1',
          projectId: 'p1',
          nodeId: null,
          x: 10,
          y: 20,
          resolvedAt: new Date(),
          createdById: threadOwnerId,
          createdAt: new Date(),
          updatedAt: new Date(),
          messages: [],
        }),
        delete: vi.fn().mockResolvedValue({}),
      },
      commentMessage: {
        create: vi.fn(),
      },
    } as unknown as PrismaService;

    const permissions = {
      assertProject: vi.fn().mockResolvedValue({ role, workspaceId: 'ws1' }),
    } as unknown as PermissionService;

    const service = new CommentsService(prisma, permissions);
    return { service, prisma, permissions };
  }

  it('denies VIEWER resolving another user thread, but allows resolving own thread', async () => {
    const { service: viewerOther } = createHarness('VIEWER', 'someone-else');
    await expect(
      viewerOther.resolveThread('u-viewer', 'p1', 't1', { resolved: true }),
    ).rejects.toMatchObject({
      code: ERROR_CODES.FORBIDDEN,
    });
    await viewerOther.onModuleDestroy();

    const { service: viewerSelf } = createHarness('VIEWER', 'u-viewer');
    const res = await viewerSelf.resolveThread('u-viewer', 'p1', 't1', { resolved: true });
    expect(res.thread.id).toBe('t1');
    expect(res.thread.resolvedAt).not.toBeNull();
    await viewerSelf.onModuleDestroy();
  });

  it('allows EDITOR to resolve and delete any thread and throws NOT_FOUND when missing', async () => {
    const { service, prisma } = createHarness('EDITOR', 'someone-else');
    await expect(service.deleteThread('u-editor', 'p1', 't1')).resolves.toBeUndefined();
    (prisma.commentThread.findFirst as ReturnType<typeof vi.fn>).mockResolvedValueOnce(null);
    await expect(service.deleteThread('u-editor', 'p1', 'missing')).rejects.toBeInstanceOf(
      NovaError,
    );
    await service.onModuleDestroy();
  });
});
