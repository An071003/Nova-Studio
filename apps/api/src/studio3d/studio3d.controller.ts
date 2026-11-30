import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  Post,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import {
  AiChatRequestSchema,
  BridgeSnapshotTo2DSchema,
  CreateGen3DJobSchema,
  CreateRender3DJobSchema,
  ExecuteAiToolSchema,
  type AiChatRequestDto,
  type AiChatResponse,
  type Bridge2DFramesResponse,
  type BridgeSnapshotTo2DDto,
  type BridgeSnapshotTo2DResponse,
  type CreateGen3DJobDto,
  type CreateRender3DJobDto,
  type ExecuteAiToolDto,
  type ExecuteAiToolResult,
  type Gen3DJobResponse,
  type Gen3DProvidersStatus,
  type Render3DJobResponse,
} from '@nova/shared';
import { CurrentUser, type AuthUser } from '../auth/current-user.decorator';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { Studio3DAiChatService } from './studio3d-ai-chat.service';
import { Studio3DToolsService } from './studio3d-tools.service';

@Controller()
@UseGuards(JwtAuthGuard)
export class Studio3DController {
  constructor(
    @Inject(Studio3DToolsService) private readonly tools: Studio3DToolsService,
    @Inject(Studio3DAiChatService) private readonly aiChat: Studio3DAiChatService,
  ) {}

  @Post('projects/:id/ai/tool')
  @HttpCode(HttpStatus.OK)
  async executeTool(
    @CurrentUser() user: AuthUser,
    @Param('id') projectId: string,
    @Body(new ZodValidationPipe(ExecuteAiToolSchema)) dto: ExecuteAiToolDto,
  ): Promise<ExecuteAiToolResult> {
    return this.tools.executeTool(user.id, projectId, dto.name, dto.arguments);
  }

  @Post('projects/:id/ai/chat')
  @HttpCode(HttpStatus.OK)
  async chat(
    @CurrentUser() user: AuthUser,
    @Param('id') projectId: string,
    @Body(new ZodValidationPipe(AiChatRequestSchema)) dto: AiChatRequestDto,
  ): Promise<AiChatResponse> {
    return this.aiChat.chat(user.id, projectId, dto);
  }

  @Post('projects/:id/3d/generate')
  @HttpCode(HttpStatus.CREATED)
  async generate3D(
    @CurrentUser() user: AuthUser,
    @Param('id') projectId: string,
    @Body(new ZodValidationPipe(CreateGen3DJobSchema)) dto: CreateGen3DJobDto,
  ): Promise<Gen3DJobResponse> {
    return this.tools.generate3DModel(user.id, projectId, dto);
  }

  @Post('projects/:id/3d/render')
  @HttpCode(HttpStatus.CREATED)
  async render3D(
    @CurrentUser() user: AuthUser,
    @Param('id') projectId: string,
    @Body(new ZodValidationPipe(CreateRender3DJobSchema)) dto: CreateRender3DJobDto,
  ): Promise<Render3DJobResponse> {
    return this.tools.createRenderJob(user.id, projectId, dto);
  }

  @Get('projects/:id/3d/blender-script')
  async getBlenderScript(
    @CurrentUser() user: AuthUser,
    @Param('id') projectId: string,
  ): Promise<{ script: string }> {
    return this.tools.compileBlenderScript(user.id, projectId);
  }

  @Get('3d/gen3d/providers')
  async getGen3DProviders(): Promise<Gen3DProvidersStatus> {
    return this.tools.getGen3DProvidersStatus();
  }

  @Get('3d/jobs/:jobId')
  async getJobStatus(
    @CurrentUser() user: AuthUser,
    @Param('jobId') jobId: string,
  ): Promise<Gen3DJobResponse | Render3DJobResponse> {
    return this.tools.getJobStatus(user.id, jobId);
  }

  @Get('projects/:id/bridge/2d-frames')
  async listBridge2DFrames(
    @CurrentUser() user: AuthUser,
    @Param('id') projectId: string,
  ): Promise<Bridge2DFramesResponse> {
    return this.tools.listWorkspace2DFrames(user.id, projectId);
  }

  @Get('projects/:id/bridge/2d-frames/:frameId/texture')
  async getBridge2DFrameTexture(
    @CurrentUser() user: AuthUser,
    @Param('id') sourceProjectId: string,
    @Param('frameId') frameId: string,
    @Res() res: Response,
  ): Promise<void> {
    const png = await this.tools.render2DFrameTexturePng(user.id, sourceProjectId, frameId);
    res.setHeader('Content-Type', 'image/png');
    res.setHeader('Cache-Control', 'private, max-age=15');
    res.send(png);
  }

  @Post('projects/:id/bridge/snapshot-to-2d')
  @HttpCode(HttpStatus.CREATED)
  async saveSnapshotTo2D(
    @CurrentUser() user: AuthUser,
    @Param('id') projectId: string,
    @Body(new ZodValidationPipe(BridgeSnapshotTo2DSchema)) dto: BridgeSnapshotTo2DDto,
  ): Promise<BridgeSnapshotTo2DResponse> {
    return this.tools.saveSnapshotTo2DProject(user.id, projectId, dto);
  }
}
