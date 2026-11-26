import { Module } from '@nestjs/common';
import { WarStateService } from './war-state';
import { WarAdminController } from './war-admin.controller';
import { XwsBridgeService } from './xws-bridge.service';

@Module({
  providers: [WarStateService, XwsBridgeService],
  controllers: [WarAdminController],
  exports: [WarStateService],
})
export class WarModule {}
