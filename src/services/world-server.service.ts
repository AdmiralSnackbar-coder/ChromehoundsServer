import { Injectable, Logger } from '@nestjs/common';
import { BaseUdpService } from './base-udp.service';
import { RemoteInfo } from 'dgram';
import { MessageDecoder } from '../utils/message-decoder.util';
import { WarStateService, WarState, FactionData } from '../war/war-state';

// One country inside the world record. Stride is 0x3c, first country at body+0x1c.
// Multi-byte fields are little-endian; the client swaps them before display.
// Byte layout = PROTOCOL.md §7.5, now served from the persistent war state
// (WAR-BACKEND.md §3) instead of the previous hardcoded presets.
@Injectable()
export class WORLD_SERVER extends BaseUdpService {
  protected readonly logger = new Logger(WORLD_SERVER.name);

  constructor(port: number, serviceName: string, protected readonly war: WarStateService) {
    super(port, serviceName);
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

    // register/refresh the caller (faction char comes with every envelope)
    this.war.registerPlayer({
      gamertag: decoded.gamertag,
      xuidHex: decoded.xuid,
      faction: decoded.faction?.code,
    });

    const response = this.createResponseBuffer(msg);
    this.sendResponse(response, rinfo);
  }

  // Reply keeps the request header, including the sequence at offset 0x14.
  // The body is the country record: status byte 0, then three factions.
  protected createResponseBuffer(request?: Buffer): Buffer {
    if (!request) {
      // ctor smoke buffer (kept from the original implementation)
      const standalone = Buffer.alloc(0x20 + 0x21c);
      const body = standalone.subarray(0x20);
      body.write('01', 1, 'ascii');
      body.writeUInt32LE(Math.floor(Date.now() / 1000), 0x18);
      this.war.state.data.factions.forEach((faction: FactionData, index: number) =>
        WarState.packFactionData(body, 0x1c + index * 0x3c, faction));
      return standalone;
    }
    return this.buildCountryPacket(request);
  }

  private buildCountryPacket(request: Buffer): Buffer {
    const HEADER = 0x20;
    const BODY = 0x21c;
    const packet = Buffer.alloc(HEADER + BODY);
    request.copy(packet, 0, 0, Math.min(HEADER, request.length));

    const body = packet.subarray(HEADER);
    body.write('01', 1, 'ascii');
    body.writeUInt32LE(Math.floor(Date.now() / 1000), 0x18);
    this.war.state.data.factions.forEach((faction: FactionData, index: number) =>
      WarState.packFactionData(body, 0x1c + index * 0x3c, faction));
    return packet;
  }

  public getResponseBuffer(): Buffer {
    return this.createResponseBuffer();
  }
}

@Injectable()
export class WorldServerNoUpdateService extends WORLD_SERVER {
  constructor(war: WarStateService) {
    super(1215, 'WORLD_SERVER_NO_UPDATE', war);
  }
}

@Injectable()
export class WorldServerUpdateService extends WORLD_SERVER {
  constructor(war: WarStateService) {
    super(1255, 'WORLD_SERVER_UPDATE', war);
  }
}

@Injectable()
export class WorldServerWTFService extends WORLD_SERVER {
  constructor(war: WarStateService) {
    super(1395, 'WORLD_SERVER_WTF', war);
  }
}
