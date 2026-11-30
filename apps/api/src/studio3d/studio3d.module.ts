import { Module } from '@nestjs/common';
import { Studio3DAiChatService } from './studio3d-ai-chat.service';
import { Studio3DToolsService } from './studio3d-tools.service';
import { Studio3DController } from './studio3d.controller';

@Module({
  controllers: [Studio3DController],
  providers: [Studio3DToolsService, Studio3DAiChatService],
  exports: [Studio3DToolsService, Studio3DAiChatService],
})
export class Studio3DModule {}
