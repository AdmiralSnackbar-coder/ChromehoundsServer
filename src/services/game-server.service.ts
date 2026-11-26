import { Injectable } from '@nestjs/common';
import { BaseUdpService } from './base-udp.service';
import { RemoteInfo } from 'dgram';
import { MessageDecoder } from '../utils/message-decoder.util';
import { buildNeroStatus } from './server-status';
import { WarStateService } from '../war/war-state';

@Injectable()
export class GameServerService extends BaseUdpService {
  constructor(private readonly war: WarStateService) {
    super(1207, 'GAME_SERVER');
  }

  protected handleMessage(msg: Buffer, rinfo: RemoteInfo): void {
    const decoded = MessageDecoder.decodeMessage(msg);

    const xuidInfo = decoded.xuid ? `XUID: ${decoded.xuid}` : '';
    const playerInfo = ` | Player: ${decoded.gamertag}`;
    const factionInfo = decoded.faction ? ` | Faction: ${decoded.faction.name}` : '';
    const sequenceInfo = decoded.sequenceNumber !== 'HELLO' ? ` | Sequence: ${decoded.sequenceNumber}` : '';
    const additionalInfo = decoded.additionalInfo ? ` | ${decoded.additionalInfo}` : '';

    this.logger.log(
      `\x1b[36m${xuidInfo}${playerInfo}${factionInfo}${sequenceInfo}${additionalInfo}\x1b[0m`
    );

    this.war.registerPlayer({
      gamertag: decoded.gamertag,
      xuidHex: decoded.xuid,
      faction: decoded.faction?.code,
    });

    const response = this.createResponseBuffer();
    this.sendResponse(response, rinfo);
  }

  private createResponseBuffer(): Buffer {
    // NeroStatus now comes from the persistent season state (WAR-BACKEND.md §3):
    // season number, maintenance windows and the server-down flag are war data.
    const season = this.war.state.data.season;
    return buildNeroStatus({
      season: season.season,
      maintenanceStart: season.maintenanceStart ? new Date(season.maintenanceStart) : null,
      maintenanceEnd: season.maintenanceEnd ? new Date(season.maintenanceEnd) : null,
      serverDown: season.serverDown,
    });
  }
}
