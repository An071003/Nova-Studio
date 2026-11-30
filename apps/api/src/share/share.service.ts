import { randomBytes, randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import {
  ERROR_CODES,
  NovaError,
  RealtimeTicketClaimsSchema,
  STARTER_TEMPLATE_SUMMARIES,
  type PublicShareResolveResponse,
  type ShareLinkDto,
  type TemplateSummaryDto,
  type UpdateShareLinkDto,
} from '@nova/shared';
import jwt from 'jsonwebtoken';
import { getApiEnv } from '../common/env';
import { PermissionService } from '../permissions/permission.service';
import { PrismaService } from '../prisma/prisma.service';

const PUBLIC_TICKET_TTL_SECONDS = 300;

@Injectable()
export class ShareService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(PermissionService) private readonly permissions: PermissionService,
  ) {}

  private mapShareLink(row: {
    id: string;
    projectId: string;
    token: string;
    enabled: boolean;
    expiresAt: Date | null;
    createdAt: Date;
    updatedAt: Date;
  }): ShareLinkDto {
    return {
      id: row.id,
      projectId: row.projectId,
      token: row.token,
      enabled: row.enabled,
      expiresAt: row.expiresAt ? row.expiresAt.toISOString() : null,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  async getProjectShareLink(
    userId: string,
    projectId: string,
  ): Promise<{ shareLink: ShareLinkDto | null }> {
    await this.permissions.assertProject(userId, projectId, 'project.view');
    const row = await this.prisma.shareLink.findUnique({ where: { projectId } });
    return { shareLink: row ? this.mapShareLink(row) : null };
  }

  async upsertProjectShareLink(
    userId: string,
    projectId: string,
    dto: UpdateShareLinkDto,
  ): Promise<{ shareLink: ShareLinkDto }> {
    await this.permissions.assertProject(userId, projectId, 'project.update');
    const existing = await this.prisma.shareLink.findUnique({ where: { projectId } });
    const nextToken =
      !existing || dto.regenerate ? randomBytes(18).toString('base64url') : existing.token;
    const expiresAt =
      dto.expiresInDays === undefined
        ? (existing?.expiresAt ?? null)
        : dto.expiresInDays === null
          ? null
          : new Date(Date.now() + dto.expiresInDays * 24 * 60 * 60 * 1000);

    const row = await this.prisma.shareLink.upsert({
      where: { projectId },
      create: {
        projectId,
        token: nextToken,
        enabled: dto.enabled,
        expiresAt,
        createdById: userId,
      },
      update: {
        token: nextToken,
        enabled: dto.enabled,
        expiresAt,
      },
    });
    return { shareLink: this.mapShareLink(row) };
  }

  async resolvePublicShare(token: string): Promise<PublicShareResolveResponse> {
    const row = await this.prisma.shareLink.findUnique({
      where: { token },
      include: {
        project: {
          select: { id: true, name: true, kind: true, updatedAt: true, deletedAt: true },
        },
      },
    });
    if (
      !row ||
      !row.enabled ||
      row.project.deletedAt !== null ||
      (row.expiresAt !== null && row.expiresAt.getTime() <= Date.now())
    ) {
      throw new NovaError(ERROR_CODES.NOT_FOUND, 'Public share link not found or expired');
    }

    const env = getApiEnv();
    const guestSub = `guest:${randomUUID().slice(0, 8)}`;
    const claims = RealtimeTicketClaimsSchema.parse({
      sub: guestSub,
      projectId: row.project.id,
      role: 'VIEWER',
      name: 'Guest Viewer',
      color: '#94A3B8',
      type: 'realtime',
    });
    const realtimeTicket = jwt.sign(claims, env.realtimeJwtSecret, {
      algorithm: 'HS256',
      expiresIn: PUBLIC_TICKET_TTL_SECONDS,
    });
    const expiresAt = new Date(Date.now() + PUBLIC_TICKET_TTL_SECONDS * 1000).toISOString();

    return {
      project: {
        id: row.project.id,
        name: row.project.name,
        kind: row.project.kind ?? 'CANVAS_2D',
        updatedAt: row.project.updatedAt.toISOString(),
      },
      realtimeTicket,
      realtimeUrl: env.realtimeUrl,
      expiresAt,
    };
  }

  listTemplates(): { templates: TemplateSummaryDto[] } {
    return { templates: [...STARTER_TEMPLATE_SUMMARIES] };
  }
}
