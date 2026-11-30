import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { AuthModule } from './auth/auth.module';
import { AssetsModule } from './assets/assets.module';
import { CommentsModule } from './comments/comments.module';
import { ShareModule } from './share/share.module';
import { Studio3DModule } from './studio3d/studio3d.module';
import { RedisThrottlerStorage } from './common/redis-throttler.storage';
import { ExportsModule } from './exports/exports.module';
import { HealthController } from './health/health.controller';
import { PermissionsModule } from './permissions/permission.service';
import { PrismaModule } from './prisma/prisma.service';
import { ProjectsModule } from './projects/projects.module';
import { VersionsModule } from './versions/versions.module';
import { WorkspacesModule } from './workspaces/workspaces.module';

@Module({
  imports: [
    PrismaModule,
    PermissionsModule,
    ThrottlerModule.forRoot({
      throttlers: [
        {
          name: 'default',
          ttl: 60_000,
          limit: 300,
        },
      ],
      storage: new RedisThrottlerStorage(),
    }),
    AuthModule,
    WorkspacesModule,
    ProjectsModule,
    VersionsModule,
    AssetsModule,
    ExportsModule,
    CommentsModule,
    ShareModule,
    Studio3DModule,
  ],
  controllers: [HealthController],
  providers: [
    {
      provide: APP_GUARD,
      useClass: ThrottlerGuard,
    },
  ],
})
export class AppModule {}
