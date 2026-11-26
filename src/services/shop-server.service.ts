import { Injectable } from '@nestjs/common';
import { RemoteInfo } from 'dgram';
import { BaseUdpService } from './base-udp.service';
import { MessageDecoder } from '../utils/message-decoder.util';
import { buildShopResponse, currentLineup, ShopRecord } from './shop-response';
import { WarStateService } from '../war/war-state';

// Shop servers — P4 economy-driven (WAR-BACKEND.md §6):
//   price = catalog price × the caller faction's price_index (the war economy
//   lever the client renders), and when a faction is DEAD its parts move into
//   the CAPTURE LOT (section 1, flag 'D') — exactly the "capture lot" tab the
//   shop-response comments document. A living faction's own parts stay in the
//   normal Buy list (section 0, flag 'N').
@Injectable()
export abstract class ShopServer extends BaseUdpService {
  constructor(port: number, label: string, protected readonly war: WarStateService) {
    super(port, label);
  }

  protected handleMessage(msg: Buffer, rinfo: RemoteInfo): void {
    const decoded = MessageDecoder.decodeMessage(msg);
    const faction = decoded.faction?.code?.toUpperCase();
    this.logger.log(`${decoded.gamertag || 'unknown'} faction ${faction ?? 'unknown'}`);

    const warData = this.war.state.data;
    const myFaction = warData.factions.find((f) => f.countryCode === faction);

    // economy lever: price_index scales the caller's own shop prices
    const priceIndex = myFaction && !myFaction.dead ? myFaction.price_index : 1;
    const normal: ShopRecord[] = currentLineup(faction).map((record) => ({
      ...record,
      price: Math.min(0xffff, Math.round(record.price * priceIndex)),
    }));

    // capture lot: parts of DEAD factions (not the caller's own — a dead
    // faction's survivors still buy from their own list)
    const deadFactions = warData.factions
      .filter((f) => f.dead && f.countryCode !== faction)
      .map((f) => f.countryCode);
    const capture: ShopRecord[] =
      deadFactions.flatMap((fc) => currentLineup(fc).slice(0, 40));

    this.sendResponse(buildShopResponse(msg, normal, capture), rinfo);
  }
}

@Injectable()
export class ShopServerNoUpdateService extends ShopServer {
  constructor(war: WarStateService) {
    super(1208, 'SHOP_SERVER_NO_UPDATE', war);
  }
}

@Injectable()
export class ShopServerUpdateService extends ShopServer {
  constructor(war: WarStateService) {
    super(1257, 'SHOP_SERVER_UPDATE', war);
  }
}

@Injectable()
export class ShopServerRetailService extends ShopServer {
  constructor(war: WarStateService) {
    super(1388, 'SHOP_SERVER_RETAIL', war);
  }
}

@Injectable()
export class ShopServerRetailTitleUpdateService extends ShopServer {
  constructor(war: WarStateService) {
    super(1397, 'SHOP_SERVER_RETAIL_TITLE_UPDATE', war);
  }
}
