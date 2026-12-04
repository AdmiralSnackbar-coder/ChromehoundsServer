import { Module } from '@nestjs/common';
import { WarBotFillService } from './war-bots.service';
import { WarBotsController } from './war-bots.controller';
import { XNetFakePeerService } from './xnet-fake-peer.service';
import { PersistanceModule } from '../infrastructure/persistance/persistance.module';

@Module({
  imports: [PersistanceModule],
  controllers: [WarBotsController],
  providers: [WarBotFillService, XNetFakePeerService],
  exports: [WarBotFillService, XNetFakePeerService],
})
export class WarBotsModule {}