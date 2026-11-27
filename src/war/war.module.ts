import { Module } from '@nestjs/common';
import { WarStateService } from './war-state';
import { WarAdminController } from './war-admin.controller';
import { AdminAuthGuard } from './admin-auth.guard';
import { XwsBridgeService } from './xws-bridge.service';
import { WarBotsService } from './war-bots.service';

@Module({
  providers: [WarStateService, XwsBridgeService, WarBotsService, AdminAuthGuard],
  controllers: [WarAdminController],
  exports: [WarStateService],
})
export class WarModule {}
