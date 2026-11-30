import {
  Body,
  Controller,
  Get,
  Inject,
  Param,
  Put,
  UseGuards,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import {
  UpdateShareLinkSchema,
  type PublicShareResolveResponse,
  type ShareLinkDto,
  type TemplateSummaryDto,
  type UpdateShareLinkDto,
} from '@nova/shared';
import { CurrentUser, type AuthUser } from '../auth/current-user.decorator';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { ShareService } from './share.service';

@Controller()
export class ShareController {
  constructor(@Inject(ShareService) private readonly shareService: ShareService) {}

  @Get('projects/:id/share-link')
  @UseGuards(JwtAuthGuard)
  async getShareLink(
    @CurrentUser() user: AuthUser,
    @Param('id') projectId: string,
  ): Promise<{ shareLink: ShareLinkDto | null }> {
    return this.shareService.getProjectShareLink(user.id, projectId);
  }

  @Put('projects/:id/share-link')
  @UseGuards(JwtAuthGuard)
  async updateShareLink(
    @CurrentUser() user: AuthUser,
    @Param('id') projectId: string,
    @Body(new ZodValidationPipe(UpdateShareLinkSchema)) dto: UpdateShareLinkDto,
  ): Promise<{ shareLink: ShareLinkDto }> {
    return this.shareService.upsertProjectShareLink(user.id, projectId, dto);
  }

  @Get('share/:token')
  @Throttle({ default: { ttl: 60_000, limit: 60 } })
  async resolvePublicShare(@Param('token') token: string): Promise<PublicShareResolveResponse> {
    return this.shareService.resolvePublicShare(token);
  }

  @Get('templates')
  @UseGuards(JwtAuthGuard)
  listTemplates(): { templates: TemplateSummaryDto[] } {
    return this.shareService.listTemplates();
  }
}
