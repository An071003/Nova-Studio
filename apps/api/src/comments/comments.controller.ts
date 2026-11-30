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
  UseGuards,
} from '@nestjs/common';
import {
  CreateCommentThreadSchema,
  ReplyCommentSchema,
  ResolveCommentSchema,
  type CommentThreadDto,
  type CreateCommentThreadDto,
  type ReplyCommentDto,
  type ResolveCommentDto,
} from '@nova/shared';
import { CurrentUser, type AuthUser } from '../auth/current-user.decorator';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { CommentsService } from './comments.service';

@Controller('projects/:id/comments')
@UseGuards(JwtAuthGuard)
export class CommentsController {
  constructor(@Inject(CommentsService) private readonly comments: CommentsService) {}

  @Get()
  async list(
    @CurrentUser() user: AuthUser,
    @Param('id') projectId: string,
  ): Promise<{ threads: CommentThreadDto[] }> {
    return this.comments.listThreads(user.id, projectId);
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  async create(
    @CurrentUser() user: AuthUser,
    @Param('id') projectId: string,
    @Body(new ZodValidationPipe(CreateCommentThreadSchema)) body: CreateCommentThreadDto,
  ): Promise<{ thread: CommentThreadDto }> {
    return this.comments.createThread(user.id, projectId, body);
  }

  @Post(':threadId/replies')
  @HttpCode(HttpStatus.CREATED)
  async reply(
    @CurrentUser() user: AuthUser,
    @Param('id') projectId: string,
    @Param('threadId') threadId: string,
    @Body(new ZodValidationPipe(ReplyCommentSchema)) body: ReplyCommentDto,
  ): Promise<{ thread: CommentThreadDto }> {
    return this.comments.replyThread(user.id, projectId, threadId, body);
  }

  @Patch(':threadId')
  async resolve(
    @CurrentUser() user: AuthUser,
    @Param('id') projectId: string,
    @Param('threadId') threadId: string,
    @Body(new ZodValidationPipe(ResolveCommentSchema)) body: ResolveCommentDto,
  ): Promise<{ thread: CommentThreadDto }> {
    return this.comments.resolveThread(user.id, projectId, threadId, body);
  }

  @Delete(':threadId')
  @HttpCode(HttpStatus.NO_CONTENT)
  async remove(
    @CurrentUser() user: AuthUser,
    @Param('id') projectId: string,
    @Param('threadId') threadId: string,
  ): Promise<void> {
    await this.comments.deleteThread(user.id, projectId, threadId);
  }
}
