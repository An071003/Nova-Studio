import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  Patch,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  CreateProjectFromTemplateSchema,
  CreateProjectSchema,
  CursorPaginationQuerySchema,
  UpdateProjectMemberSchema,
  UpdateProjectSchema,
  type CreateProjectDto,
  type CreateProjectFromTemplateDto,
  type CursorPaginationQuery,
  type ProjectDetailResponse,
  type ProjectMemberDto,
  type ProjectSummary,
  type RealtimeTicketResponse,
  type UpdateProjectDto,
  type UpdateProjectMemberDto,
} from '@nova/shared';
import { CurrentUser, type AuthUser } from '../auth/current-user.decorator';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { ProjectsService } from './projects.service';

@Controller()
@UseGuards(JwtAuthGuard)
export class ProjectsController {
  constructor(@Inject(ProjectsService) private readonly projects: ProjectsService) {}

  @Get('workspaces/:id/projects')
  async listInWorkspace(
    @CurrentUser() user: AuthUser,
    @Param('id') workspaceId: string,
    @Query(new ZodValidationPipe(CursorPaginationQuerySchema)) query: CursorPaginationQuery,
  ): Promise<{ projects: ProjectSummary[]; nextCursor: string | null }> {
    return this.projects.listInWorkspace(user.id, workspaceId, query);
  }

  @Post('workspaces/:id/projects')
  async create(
    @CurrentUser() user: AuthUser,
    @Param('id') workspaceId: string,
    @Body(new ZodValidationPipe(CreateProjectSchema)) dto: CreateProjectDto,
  ): Promise<ProjectDetailResponse> {
    return this.projects.create(user.id, workspaceId, dto);
  }

  @Post('workspaces/:id/projects/from-template')
  async createFromTemplate(
    @CurrentUser() user: AuthUser,
    @Param('id') workspaceId: string,
    @Body(new ZodValidationPipe(CreateProjectFromTemplateSchema)) dto: CreateProjectFromTemplateDto,
  ): Promise<ProjectDetailResponse> {
    return this.projects.createFromTemplate(user.id, workspaceId, dto);
  }

  @Get('projects/:id')
  async getOne(
    @CurrentUser() user: AuthUser,
    @Param('id') projectId: string,
  ): Promise<ProjectDetailResponse> {
    return this.projects.getById(user.id, projectId);
  }

  @Patch('projects/:id')
  async update(
    @CurrentUser() user: AuthUser,
    @Param('id') projectId: string,
    @Body(new ZodValidationPipe(UpdateProjectSchema)) dto: UpdateProjectDto,
  ): Promise<ProjectDetailResponse> {
    return this.projects.update(user.id, projectId, dto);
  }

  @Delete('projects/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  async remove(
    @CurrentUser() user: AuthUser,
    @Param('id') projectId: string,
  ): Promise<void> {
    await this.projects.remove(user.id, projectId);
  }

  @Post('projects/:id/duplicate')
  async duplicate(
    @CurrentUser() user: AuthUser,
    @Param('id') projectId: string,
  ): Promise<ProjectDetailResponse> {
    return this.projects.duplicate(user.id, projectId);
  }

  @Post('projects/:id/realtime-ticket')
  @HttpCode(HttpStatus.OK)
  async issueRealtimeTicket(
    @CurrentUser() user: AuthUser,
    @Param('id') projectId: string,
  ): Promise<RealtimeTicketResponse> {
    return this.projects.issueRealtimeTicket(user.id, projectId);
  }

  @Get('projects/:id/members')
  async listMembers(
    @CurrentUser() user: AuthUser,
    @Param('id') projectId: string,
  ): Promise<ProjectMemberDto[]> {
    return this.projects.listProjectMembers(user.id, projectId);
  }

  @Put('projects/:id/members/:userId')
  async setMemberRole(
    @CurrentUser() user: AuthUser,
    @Param('id') projectId: string,
    @Param('userId') targetUserId: string,
    @Body(new ZodValidationPipe(UpdateProjectMemberSchema)) body: UpdateProjectMemberDto,
  ): Promise<ProjectMemberDto> {
    return this.projects.setProjectMemberRole(user.id, projectId, targetUserId, body);
  }

  @Delete('projects/:id/members/:userId')
  @HttpCode(HttpStatus.NO_CONTENT)
  async clearMemberOverride(
    @CurrentUser() user: AuthUser,
    @Param('id') projectId: string,
    @Param('userId') targetUserId: string,
  ): Promise<void> {
    await this.projects.removeProjectMemberOverride(user.id, projectId, targetUserId);
  }
}
