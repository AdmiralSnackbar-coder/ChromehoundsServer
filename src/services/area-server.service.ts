import { Injectable } from '@nestjs/common';
import { BaseUdpService } from './base-udp.service';
import { RemoteInfo } from 'dgram';
import { MessageDecoder } from '../utils/message-decoder.util';
import { WarStateService, WarState } from '../war/war-state';

// Area server — now serves the persistent war map (WAR-BACKEND.md §3):
// [id@+0][owner char@+1][capital flag@+2][points u32@+4][owner slot@+12/16/20]
// per the byte-verified §7.5 layout. Ownership changes live via the
// admin API /war/battle (the result bridge feeds the same call).
@Injectable()
export class AreaServerService extends BaseUdpService {
  constructor(private readonly war: WarStateService) {
    super(1216, 'AREA_SERVER');
  }

  protected handleMessage(msg: Buffer, rinfo: RemoteInfo): void {
    const decoded = MessageDecoder.decodeMessage(msg);
    const xuidInfo = decoded.xuid ? `XUID: ${decoded.xuid}` : '';
    const playerInfo = decoded.gamertag ? ` | Player: ${decoded.gamertag}` : '';
    const factionInfo = decoded.faction ? ` | Faction: ${decoded.faction.name}` : '';
    const sequenceInfo = decoded.sequenceNumber !== 'HELLO' ? ` | Sequence: ${decoded.sequenceNumber}` : '';

    this.logger.log(
      `\x1b[36m${xuidInfo}${playerInfo}${factionInfo}${sequenceInfo}\x1b[0m`
    );

    this.war.registerPlayer({
      gamertag: decoded.gamertag,
      xuidHex: decoded.xuid,
      faction: decoded.faction?.code,
    });

    const response = this.buildAreaPacket(msg);
    this.sendResponse(response, rinfo);
  }

  private buildAreaPacket(request: Buffer): Buffer {
    const HEADER = 0x20;
    const BODY = 0x2dc;
    const packet = Buffer.alloc(HEADER + BODY);
    request.copy(packet, 0, 0, Math.min(HEADER, request.length));

    const body = packet.subarray(HEADER);
    const areas = this.war.state.data.areas;
    body.write('01', 1, 'ascii');
    body.writeUInt32LE(Math.floor(Date.now() / 1000), 0x18);
    body[0x1c] = areas.length;
    areas.forEach((area, index) => WarState.packArea(body, 0x20 + index * 0x1c, area));
    return packet;
  }
}
