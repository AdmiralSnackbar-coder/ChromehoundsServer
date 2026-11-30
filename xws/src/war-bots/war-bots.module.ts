import { Module } from '@nestjs/common';
import { WarBotFillService } from './war-bots.service';
import { WarBotsController } from './war-bots.controller';
import { PersistanceModule } from '../infrastructure/persistance/persistance.module';

@Module({
  imports: [PersistanceModule],
  controllers: [WarBotsController],
  providers: [WarBotFillService],
  exports: [WarBotFillService],
})
export class WarBotsModule {}