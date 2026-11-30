import { Inject, Injectable, type OnModuleDestroy } from '@nestjs/common';
import {
  colorForUserId,
  DEFAULT_SCENE3D_ENV,
  ERROR_CODES,
  getStarterTemplateById,
  NovaError,
  RealtimeTicketClaimsSchema,
  RealtimeTicketResponseSchema,
  resolveEffectiveRole,
  SCENE3D_SCHEMA_VERSION,
  type CanvasNode,
  type CreateProjectDto,
  type CreateProjectFromTemplateDto,
  type CursorPaginationQuery,
  type ProjectDetailResponse,
  type ProjectKind,
  type ProjectMemberDto,
  type ProjectSummary,
  type RealtimeTicketResponse,
  type Role,
  type UpdateProjectDto,
  type UpdateProjectMemberDto,
} from '@nova/shared';
import type { Project } from '@prisma/client';
import { Redis } from 'ioredis';
import jwt from 'jsonwebtoken';
import * as Y from 'yjs';
import { getApiEnv } from '../common/env';
import { PermissionService } from '../permissions/permission.service';
import { PrismaService } from '../prisma/prisma.service';

export function createInitialProjectDocBytes(
  title: string,
  seedNodes: readonly CanvasNode[] = [],
): Uint8Array<ArrayBuffer> {
  const doc = new Y.Doc();
  doc.transact(() => {
    const meta = doc.getMap('meta');
    meta.set('schemaVersion', 1);
    meta.set('createdAt', Date.now());
    meta.set('title', title);

    const pages = doc.getMap<Y.Map<unknown>>('pages');
    const mainPage = new Y.Map<unknown>();
    mainPage.set('id', 'page:main');
    mainPage.set('name', 'Page 1');
    mainPage.set('index', 'a0');
    mainPage.set('background', '#1A1A1E');
    pages.set('page:main', mainPage);

    if (seedNodes.length > 0) {
      const nodes = doc.getMap<Y.Map<unknown>>('nodes');
      for (const node of seedNodes) {
        const nodeMap = new Y.Map<unknown>();
        nodes.set(node.id, nodeMap);
        for (const [key, val] of Object.entries(node)) {
          if (val === undefined) continue;
          if (key === 'text' && (node.type === 'text' || typeof val === 'string')) {
            const ytext = new Y.Text();
            nodeMap.set('text', ytext);
            if (typeof val === 'string' && val.length > 0) {
              ytext.insert(0, val);
            }
          } else {
            nodeMap.set(key, val);
          }
        }
      }
    }
  });
  return Uint8Array.from(Y.encodeStateAsUpdate(doc));
}

export function createInitial3DProjectDocBytes(
  title: string,
  createdBy: string,
): Uint8Array<ArrayBuffer> {
  const doc = new Y.Doc();
  doc.transact(() => {
    const meta = doc.getMap('meta');
    meta.set('schemaVersion', 1);
    meta.set('scene3dSchemaVersion', SCENE3D_SCHEMA_VERSION);
    meta.set('createdAt', Date.now());
    meta.set('title', title);

    const env = doc.getMap<unknown>('scene3dEnv');
    env.set('backgroundColor', DEFAULT_SCENE3D_ENV.backgroundColor);
    env.set('hdriPreset', DEFAULT_SCENE3D_ENV.hdriPreset);
    env.set('gravity', [...DEFAULT_SCENE3D_ENV.gravity]);
    env.set('fps', DEFAULT_SCENE3D_ENV.fps);
    env.set('durationFrames', DEFAULT_SCENE3D_ENV.durationFrames);

    const nodes = doc.getMap<Y.Map<unknown>>('scene3dNodes');
    const now = Date.now();
    const seeds: Array<Record<string, unknown>> = [
      {
        id: 'studio-floor',
        type: 'primitive',
        primitive: 'plane',
        parentId: null,
        name: 'Studio Floor',
        visible: true,
        locked: false,
        position: [0, 0, 0],
        rotation: [0, 0, 0],
        scale: [12, 1, 12],
        primitiveArgs: { width: 1, depth: 1 },
        material: {
          color: '#1E222D',
          metalness: 0.05,
          roughness: 0.85,
          opacity: 1,
          transmission: 0,
          ior: 1.5,
          emissive: '#000000',
          emissiveIntensity: 0,
        },
        physics: { type: 'static', mass: 0, restitution: 0.4, friction: 0.6, collider: 'box' },
        createdBy,
        updatedAt: now,
      },
      {
        id: 'hero-cube',
        type: 'primitive',
        primitive: 'box',
        parentId: null,
        name: 'Hero Cube',
        visible: true,
        locked: false,
        position: [0, 2.5, 0],
        rotation: [0.2, 0.5, 0],
        scale: [1, 1, 1],
        material: {
          color: '#7C5CFF',
          metalness: 0.35,
          roughness: 0.25,
          opacity: 1,
          transmission: 0,
          ior: 1.5,
          emissive: '#000000',
          emissiveIntensity: 0,
        },
        physics: { type: 'dynamic', mass: 1, restitution: 0.45, friction: 0.5, collider: 'box' },
        createdBy,
        updatedAt: now,
      },
      {
        id: 'key-light',
        type: 'light',
        parentId: null,
        name: 'Key Light',
        visible: true,
        locked: false,
        position: [5, 8, 5],
        rotation: [0, 0, 0],
        scale: [1, 1, 1],
        light: { kind: 'directional', color: '#FFFFFF', intensity: 2.8, castShadow: true },
        createdBy,
        updatedAt: now,
      },
      {
        id: 'main-camera',
        type: 'camera',
        parentId: null,
        name: 'Main Camera',
        visible: true,
        locked: false,
        position: [5, 4, 7],
        rotation: [-0.35, 0.58, 0],
        scale: [1, 1, 1],
        camera: { fov: 50, near: 0.1, far: 500, isActive: true },
        keyframes: [
          { frame: 0, position: [5, 4, 7] },
          { frame: 120, position: [-5, 4.5, 7], easing: 'easeInOut' },
        ],
        createdBy,
        updatedAt: now,
      },
    ];

    for (const item of seeds) {
      const m = new Y.Map<unknown>();
      nodes.set(String(item.id), m);
      for (const [k, v] of Object.entries(item)) {
        m.set(k, v);
      }
    }
  });
  return Uint8Array.from(Y.encodeStateAsUpdate(doc));
}

function toProjectSummary(p: Project): ProjectSummary {
  return {
    id: p.id,
    workspaceId: p.workspaceId,
    name: p.name,
    kind: (p.kind ?? 'CANVAS_2D') as ProjectKind,
    thumbnailUrl: p.thumbnailKey ? `/api/v1/projects/${p.id}/thumbnail` : null,
    createdById: p.createdById,
    createdAt: p.createdAt.toISOString(),
    updatedAt: p.updatedAt.toISOString(),
  };
}

@Injectable()
export class ProjectsService implements OnModuleDestroy {
  private readonly redis: Redis;

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(PermissionService) private readonly permissions: PermissionService,
  ) {
    this.redis = new Redis(getApiEnv().redisUrl, {
      lazyConnect: true,
      maxRetriesPerRequest: null,
    });
    this.redis.on('error', () => {
      // Avoid unhandled error events during tests or transient Redis disconnects
    });
  }

  async onModuleDestroy(): Promise<void> {
    try {
      await this.redis.quit();
    } catch {
      this.redis.disconnect();
    }
  }

  private async publishProjectRoleChange(payload: {
    userId: string;
    workspaceId: string;
    projectId: string;
    role: Role;
  }): Promise<void> {
    try {
      if (this.redis.status === 'wait') {
        await this.redis.connect();
      }
      await this.redis.publish(
        `nova:role-change:${payload.workspaceId}`,
        JSON.stringify(payload),
      );
    } catch {
      // Best-effort notification; Postgres remains authoritative on reconnect
    }
  }

  async listInWorkspace(
    userId: string,
    workspaceId: string,
    query: CursorPaginationQuery,
  ): Promise<{ projects: ProjectSummary[]; nextCursor: string | null }> {
    await this.permissions.assertWorkspace(userId, workspaceId, 'project.view');

    const rows = await this.prisma.project.findMany({
      where: { workspaceId, deletedAt: null },
      orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
      take: query.limit + 1,
      ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
    });

    const hasMore = rows.length > query.limit;
    const items = hasMore ? rows.slice(0, query.limit) : rows;
    const nextCursor = hasMore ? (items[items.length - 1]?.id ?? null) : null;
    return {
      projects: items.map(toProjectSummary),
      nextCursor,
    };
  }

  async create(
    userId: string,
    workspaceId: string,
    dto: CreateProjectDto,
  ): Promise<ProjectDetailResponse> {
    const { role } = await this.permissions.assertWorkspace(userId, workspaceId, 'project.create');
    const kind: ProjectKind = dto.kind ?? 'CANVAS_2D';
    const initialBytes =
      kind === 'STUDIO_3D'
        ? createInitial3DProjectDocBytes(dto.name, userId)
        : createInitialProjectDocBytes(dto.name);

    const project = await this.prisma.$transaction(async (tx) => {
      const created = await tx.project.create({
        data: {
          workspaceId,
          name: dto.name,
          kind,
          createdById: userId,
        },
      });
      await tx.projectDocument.create({
        data: {
          projectId: created.id,
          state: initialBytes,
          schemaVersion: 1,
        },
      });
      return created;
    });

    return { project: toProjectSummary(project), role };
  }

  async createFromTemplate(
    userId: string,
    workspaceId: string,
    dto: CreateProjectFromTemplateDto,
  ): Promise<ProjectDetailResponse> {
    const { role } = await this.permissions.assertWorkspace(userId, workspaceId, 'project.create');
    const template = getStarterTemplateById(dto.templateId);
    if (!template) {
      throw new NovaError(ERROR_CODES.NOT_FOUND, `Template "${dto.templateId}" not found`);
    }

    const projectName = dto.name?.trim() || template.name;
    const is3DTemplate = template.kind === 'STUDIO_3D' && template.buildScene3D;
    let initialBytes: Uint8Array<ArrayBuffer>;
    if (is3DTemplate && template.buildScene3D) {
      const scene = template.buildScene3D(userId);
      const doc = new Y.Doc();
      doc.transact(() => {
        const meta = doc.getMap('meta');
        meta.set('schemaVersion', 1);
        meta.set('scene3dSchemaVersion', SCENE3D_SCHEMA_VERSION);
        meta.set('createdAt', Date.now());
        meta.set('title', projectName);

        const env = doc.getMap<unknown>('scene3dEnv');
        env.set('backgroundColor', scene.environment.backgroundColor);
        env.set('hdriPreset', scene.environment.hdriPreset);
        env.set('gravity', [...scene.environment.gravity]);
        env.set('fps', scene.environment.fps);
        env.set('durationFrames', scene.environment.durationFrames);
        if (scene.environment.joints) env.set('joints', scene.environment.joints);
        if (scene.environment.forces) env.set('forces', scene.environment.forces);
        if (scene.environment.cameraCuts) env.set('cameraCuts', scene.environment.cameraCuts);
        if (scene.environment.audioTracks) env.set('audioTracks', scene.environment.audioTracks);
        if (scene.environment.postProcessing) {
          env.set('postProcessing', scene.environment.postProcessing);
        }

        const nodes = doc.getMap<Y.Map<unknown>>('scene3dNodes');
        for (const item of scene.nodes) {
          const m = new Y.Map<unknown>();
          nodes.set(item.id, m);
          for (const [k, v] of Object.entries(item)) {
            if (v !== undefined) m.set(k, v);
          }
        }
      });
      initialBytes = Uint8Array.from(Y.encodeStateAsUpdate(doc));
      doc.destroy();
    } else {
      const seedNodes = template.buildNodes(userId);
      initialBytes = createInitialProjectDocBytes(projectName, seedNodes);
    }

    const project = await this.prisma.$transaction(async (tx) => {
      const created = await tx.project.create({
        data: {
          workspaceId,
          name: projectName,
          kind: is3DTemplate ? 'STUDIO_3D' : 'CANVAS_2D',
          createdById: userId,
        },
      });
      await tx.projectDocument.create({
        data: {
          projectId: created.id,
          state: initialBytes,
          schemaVersion: 1,
        },
      });
      return created;
    });

    return { project: toProjectSummary(project), role };
  }

  async getById(userId: string, projectId: string): Promise<ProjectDetailResponse> {
    const { project, role } = await this.permissions.assertProject(userId, projectId, 'project.view');
    return { project: toProjectSummary(project), role };
  }

  async update(
    userId: string,
    projectId: string,
    dto: UpdateProjectDto,
  ): Promise<ProjectDetailResponse> {
    const { role } = await this.permissions.assertProject(userId, projectId, 'project.update');
    const updated = await this.prisma.project.update({
      where: { id: projectId },
      data: { name: dto.name },
    });
    return { project: toProjectSummary(updated), role };
  }

  async remove(userId: string, projectId: string): Promise<void> {
    const { project } = await this.permissions.assertProject(userId, projectId, 'project.delete');
    await this.prisma.$transaction(async (tx) => {
      await tx.project.update({
        where: { id: projectId },
        data: { deletedAt: new Date() },
      });
      await tx.auditLog.create({
        data: {
          workspaceId: project.workspaceId,
          actorId: userId,
          action: 'project.deleted',
          targetType: 'Project',
          targetId: projectId,
          meta: { name: project.name },
        },
      });
    });
  }

  async duplicate(userId: string, projectId: string): Promise<ProjectDetailResponse> {
    const { project } = await this.permissions.assertProject(
      userId,
      projectId,
      'project.duplicate',
    );
    const sourceDoc = await this.prisma.projectDocument.findUnique({
      where: { projectId },
    });
    if (!sourceDoc) {
      throw new NovaError(ERROR_CODES.NOT_FOUND, 'Project document not found');
    }

    const copyName = `${project.name} (Copy)`.slice(0, 120);
    const created = await this.prisma.$transaction(async (tx) => {
      const copy = await tx.project.create({
        data: {
          workspaceId: project.workspaceId,
          name: copyName,
          kind: project.kind,
          createdById: userId,
        },
      });
      await tx.projectDocument.create({
        data: {
          projectId: copy.id,
          state: Uint8Array.from(sourceDoc.state),
          schemaVersion: sourceDoc.schemaVersion,
        },
      });
      return copy;
    });

    const effective = await this.permissions.assertProject(userId, created.id, 'project.view');
    return { project: toProjectSummary(created), role: effective.role as Role };
  }

  async issueRealtimeTicket(userId: string, projectId: string): Promise<RealtimeTicketResponse> {
    const { role } = await this.permissions.assertProject(
      userId,
      projectId,
      'project.realtime_connect',
    );

    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, name: true, avatarUrl: true },
    });
    if (!user) {
      throw new NovaError(ERROR_CODES.NOT_FOUND, 'User not found');
    }

    const env = getApiEnv();
    const claims = RealtimeTicketClaimsSchema.parse({
      sub: user.id,
      projectId,
      role,
      name: user.name,
      color: colorForUserId(user.id),
      ...(user.avatarUrl ? { avatarUrl: user.avatarUrl } : {}),
      type: 'realtime',
    });

    const ticket = jwt.sign(claims, env.realtimeJwtSecret, {
      algorithm: 'HS256',
      expiresIn: 60,
    });

    return RealtimeTicketResponseSchema.parse({
      ticket,
      wsUrl: env.realtimeUrl,
      role,
    });
  }

  async listProjectMembers(userId: string, projectId: string): Promise<ProjectMemberDto[]> {
    const { project } = await this.permissions.assertProject(userId, projectId, 'project.view');

    const [workspaceMembers, overrides] = await Promise.all([
      this.prisma.workspaceMember.findMany({
        where: { workspaceId: project.workspaceId },
        include: { user: true },
        orderBy: { joinedAt: 'asc' },
      }),
      this.prisma.projectMember.findMany({
        where: { projectId },
      }),
    ]);

    const overrideByUserId = new Map<string, Role>(
      overrides.map((o) => [o.userId, o.role as Role]),
    );

    return workspaceMembers.map((wm) => {
      const workspaceRole = wm.role as Role;
      const overrideRole = overrideByUserId.get(wm.userId) ?? null;
      const effectiveRole = resolveEffectiveRole(workspaceRole, overrideRole) ?? workspaceRole;
      return {
        userId: wm.userId,
        email: wm.user.email,
        name: wm.user.name,
        avatarUrl: wm.user.avatarUrl,
        workspaceRole,
        overrideRole,
        effectiveRole,
      };
    });
  }

  async setProjectMemberRole(
    actorUserId: string,
    projectId: string,
    targetUserId: string,
    dto: UpdateProjectMemberDto,
  ): Promise<ProjectMemberDto> {
    const { project } = await this.permissions.assertProject(
      actorUserId,
      projectId,
      'workspace.manage_members',
    );

    const result = await this.prisma.$transaction(async (tx) => {
      const wm = await tx.workspaceMember.findUnique({
        where: {
          workspaceId_userId: { workspaceId: project.workspaceId, userId: targetUserId },
        },
        include: { user: true },
      });
      if (!wm) {
        throw new NovaError(ERROR_CODES.NOT_FOUND, 'Workspace member not found');
      }

      const workspaceRole = wm.role as Role;
      if (workspaceRole === 'OWNER' && dto.role !== null && dto.role !== 'OWNER') {
        const ownerCount = await tx.workspaceMember.count({
          where: { workspaceId: project.workspaceId, role: 'OWNER' },
        });
        if (ownerCount <= 1) {
          throw new NovaError(
            ERROR_CODES.LAST_OWNER,
            'Workspace must retain at least one owner',
          );
        }
      }

      if (dto.role === null) {
        await tx.projectMember.deleteMany({
          where: { projectId, userId: targetUserId },
        });
      } else {
        await tx.projectMember.upsert({
          where: { projectId_userId: { projectId, userId: targetUserId } },
          create: { projectId, userId: targetUserId, role: dto.role },
          update: { role: dto.role },
        });
      }

      const overrideRole = dto.role;
      const effectiveRole = resolveEffectiveRole(workspaceRole, overrideRole) ?? workspaceRole;

      await tx.auditLog.create({
        data: {
          workspaceId: project.workspaceId,
          actorId: actorUserId,
          action:
            overrideRole === null
              ? 'project.member_override_cleared'
              : 'project.member_override_updated',
          targetType: 'project_member',
          targetId: `${projectId}:${targetUserId}`,
          meta: {
            projectId,
            userId: targetUserId,
            overrideRole,
            effectiveRole,
          },
        },
      });

      return {
        member: {
          userId: wm.userId,
          email: wm.user.email,
          name: wm.user.name,
          avatarUrl: wm.user.avatarUrl,
          workspaceRole,
          overrideRole,
          effectiveRole,
        } satisfies ProjectMemberDto,
        effectiveRole,
      };
    });

    await this.publishProjectRoleChange({
      userId: targetUserId,
      workspaceId: project.workspaceId,
      projectId,
      role: result.effectiveRole,
    });

    return result.member;
  }

  async removeProjectMemberOverride(
    actorUserId: string,
    projectId: string,
    targetUserId: string,
  ): Promise<void> {
    await this.setProjectMemberRole(actorUserId, projectId, targetUserId, { role: null });
  }
}
