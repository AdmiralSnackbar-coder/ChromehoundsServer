import { Module } from '@nestjs/common';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { GameServerService } from './services/game-server.service';
import { WorldServerNoUpdateService, WorldServerUpdateService, WorldServerWTFService } from './services/world-server.service';
import { ShopServerNoUpdateService, ShopServerUpdateService, ShopServerRetailService, ShopServerRetailTitleUpdateService } from './services/shop-server.service';
import { AreaServerService } from './services/area-server.service';
import { SquadServerService } from './services/squad-server.service';
import { WarModule } from './war/war.module';

@Module({
  imports: [WarModule],
  controllers: [AppController],
  providers: [
    AppService,
    GameServerService,
    WorldServerNoUpdateService,
    WorldServerUpdateService,
    WorldServerWTFService,
    ShopServerNoUpdateService,
    ShopServerUpdateService,
    ShopServerRetailService,
    ShopServerRetailTitleUpdateService,
    AreaServerService,
    SquadServerService,
  ],
})
export class AppModule {}
