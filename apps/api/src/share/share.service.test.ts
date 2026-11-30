import { ERROR_CODES, STARTER_TEMPLATES } from '@nova/shared';
import jwt from 'jsonwebtoken';
import { describe, expect, it, vi } from 'vitest';
import { getApiEnv } from '../common/env';
import type { PermissionService } from '../permissions/permission.service';
import type { PrismaService } from '../prisma/prisma.service';
import { ShareService } from './share.service';

describe('ShareService & Templates (unit)', () => {
  it('resolves enabled public share link into a VIEWER-only realtime ticket and rejects disabled/expired links', async () => {
    const findUnique = vi.fn();
    const prisma = {
      shareLink: { findUnique },
    } as unknown as PrismaService;
    const permissions = {
      assertProject: vi.fn(),
    } as unknown as PermissionService;

    const service = new ShareService(prisma, permissions);

    findUnique.mockResolvedValueOnce({
      id: 'sl-1',
      projectId: 'proj-1',
      token: 'tok-valid',
      enabled: true,
      expiresAt: null,
      project: { id: 'proj-1', name: 'Public Poster', updatedAt: new Date(), deletedAt: null },
    });

    const resolved = await service.resolvePublicShare('tok-valid');
    expect(resolved.project.name).toBe('Public Poster');
    const decoded = jwt.verify(resolved.realtimeTicket, getApiEnv().realtimeJwtSecret) as {
      role: string;
      projectId: string;
      sub: string;
    };
    expect(decoded.role).toBe('VIEWER');
    expect(decoded.projectId).toBe('proj-1');
    expect(decoded.sub.startsWith('guest:')).toBe(true);

    // Disabled link returns NOT_FOUND
    findUnique.mockResolvedValueOnce({
      id: 'sl-2',
      projectId: 'proj-1',
      token: 'tok-disabled',
      enabled: false,
      expiresAt: null,
      project: { id: 'proj-1', name: 'Public Poster', updatedAt: new Date(), deletedAt: null },
    });
    await expect(service.resolvePublicShare('tok-disabled')).rejects.toMatchObject({
      code: ERROR_CODES.NOT_FOUND,
    });

    // Expired link returns NOT_FOUND
    findUnique.mockResolvedValueOnce({
      id: 'sl-3',
      projectId: 'proj-1',
      token: 'tok-expired',
      enabled: true,
      expiresAt: new Date(Date.now() - 1000),
      project: { id: 'proj-1', name: 'Public Poster', updatedAt: new Date(), deletedAt: null },
    });
    await expect(service.resolvePublicShare('tok-expired')).rejects.toMatchObject({
      code: ERROR_CODES.NOT_FOUND,
    });

    // Templates catalog builds valid nodes
    const { templates } = service.listTemplates();
    expect(templates.length).toBe(STARTER_TEMPLATES.length);
    for (const tpl of STARTER_TEMPLATES) {
      if (tpl.kind === 'STUDIO_3D') {
        const built3D = tpl.buildScene3D?.('u-test');
        expect(built3D?.nodes.length).toBeGreaterThanOrEqual(3);
      } else {
        const built = tpl.buildNodes('u-test');
        expect(built.length).toBeGreaterThanOrEqual(3);
        expect(built[0]?.type).toBe('frame');
      }
    }
  });
});
