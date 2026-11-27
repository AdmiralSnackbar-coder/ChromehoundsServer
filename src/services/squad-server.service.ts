import { Injectable, Logger } from '@nestjs/common';
import { RemoteInfo } from 'dgram';
import { BaseUdpService } from './base-udp.service';
import { MessageDecoder } from '../utils/message-decoder.util';
import { WarStateService, WarState, WarSquad } from '../war/war-state';
import { fillSquadWithBots, TEAM_SIZE } from '../war/roster-fill';

const HEADER = 0x20;
const SQUAD_BODY = 0x4e0;

// Squad server — PERSISTENT (WAR-BACKEND.md §4, the P2 write path).
//
// WRITE: a packet whose trailing 0x4e0 bytes are a squad body (the client's
// "squad create/update push", §7.7 type 0xb8 — [C20 teamName][11 ints][C20
// name2][2 ints][16 emblem slots][20 members]) is parsed and UPSERTED into
// the war state. The reply to a write is the stored squad — it doubles as
// the client's write ACK (its reply parser, sub_8234af00, expects exactly
// this record).
//
// READ: the caller's squad (matched via the envelope's gamertag/xuid), or
// the single status byte 1 = EMPTY TEAM when they are in no squad. A real
// team reply carries status byte 0 + the full 0x4e0 body (LE), which is
// what the original LIVE squad service served.
//
// NOTE (provisional, WAR-BACKEND.md §4): the push is detected by size
// (trailing 0x4e0) rather than the record's type byte — the exact wire
// position of the 0xb8 type id is still being pinned down. The client's
// canonical full-body push is what this handles.
@Injectable()
export class SquadServerService extends BaseUdpService {
  constructor(private readonly war: WarStateService) {
    super(1204, 'SQUAD_SERVER');
  }

  protected handleMessage(msg: Buffer, rinfo: RemoteInfo): void {
    const decoded = MessageDecoder.decodeMessage(msg);

    const xuidInfo = decoded.xuid ? `XUID: ${decoded.xuid}` : '';
    const playerInfo = ` | Player: ${decoded.gamertag}`;
    const factionInfo = decoded.faction ? ` | Faction: ${decoded.faction.name}` : '';
    const sequenceInfo = ` | Sequence: ${decoded.sequenceNumber}`;
    const additionalInfo = decoded.additionalInfo ? ` | ${decoded.additionalInfo}` : '';

    this.logger.log(
      `\x1b[36m${xuidInfo}${playerInfo}${factionInfo}${sequenceInfo}${additionalInfo}\x1b[0m`
    );

    this.war.registerPlayer({
      gamertag: decoded.gamertag,
      xuidHex: decoded.xuid,
      faction: decoded.faction?.code,
    });

    // ---- WRITE path: squad create/update push ------------------------------
    if (msg.length >= HEADER + SQUAD_BODY + 2) {
      const body = msg.subarray(msg.length - SQUAD_BODY);
      const squad = this.war.upsertSquad(body, {
        gamertag: decoded.gamertag,
        xuidHex: decoded.xuid,
      });
      if (squad) {
        this.logger.log(
          `squad UPSERT '${squad.teamName}' (${squad.members.length} members) by ${decoded.gamertag}`
        );
      }
    }

    // ---- READ path: the caller's squad, or the empty-team status byte -------
    const response = Buffer.alloc(HEADER + SQUAD_BODY);
    msg.copy(response, 0, 0, Math.min(HEADER, msg.length));
    const squad = this.war.findSquadFor(decoded);
    if (squad) {
      response.writeUInt8(0, HEADER); // status 0 = real team
      // Phase 1 roster-fill: top up the caller's own roster to a full 6 so the
      // client's own-team display shows a complete squad (real members kept).
      // CLONE first — findSquadFor returns the live stored squad, and we must
      // not push bots into war-state (which would persist them on save()).
      const toSend: WarSquad = this.war.rosterFillEnabled
        ? { ...squad, members: squad.members.map((m) => ({ ...m })) }
        : squad;
      if (this.war.rosterFillEnabled) fillSquadWithBots(toSend);
      WarState.packSquad(response, HEADER, toSend);
    } else {
      response.writeUInt8(1, HEADER); // status 1 = empty team
    }
    this.sendResponse(response, rinfo);

    // ---- OPPOSING team: 0x7001 wire-record push (Phase 1 roster-fill) -------
    // When roster-fill is on, push a synthetic opposing-team record so the
    // client's ENEMY roster shows 6 named bots. Display only — no entities.
    if (this.war.rosterFillEnabled) {
      let destXuid = 0n;
      if (decoded.xuid) {
        try {
          destXuid = BigInt('0x' + decoded.xuid);
        } catch {
          destXuid = 0n;
        }
      }
      this.sendResponse(this.buildOpposingFrame(destXuid), rinfo);
    }
  }

  /** Builds a 0x7001 wire-record frame carrying a full 6-bot opposing roster.
   *  Frame = [8B 8B-prefix][u64 dest][u32 0x7001][u16 size=0x4f8][u16 0]
   *        + [0x4e0 squad body][13B gamertag][4B 0]  → 0x510 bytes total. */
  private buildOpposingFrame(destXuid: bigint): Buffer {
    const frame = Buffer.alloc(0x510);
    // 8B prefix: type byte @+2 = 7 (normal record).
    frame.writeUInt8(7, 2);
    frame.writeBigUInt64LE(destXuid, 0x08);
    frame.writeUInt32LE(0x7001, 0x10);
    frame.writeUInt16LE(0x4f8, 0x14); // payload size
    frame.writeUInt16LE(0x00, 0x16); // flags

    const bodyOff = 0x18;
    // 0x4e0 squad body, status 0 (real team) at the first body byte.
    frame.writeUInt8(0, bodyOff);
    const opposing: WarSquad = {
      teamName: '',
      ints: new Array(11).fill(0),
      name2: '',
      ints2: [0, 0],
      emblem: new Array(16).fill(0).map(() => ({ shorts: [0, 0, 0, 0], chars: '\0\0\0' })),
      members: [],
    };
    fillSquadWithBots(opposing, TEAM_SIZE); // 0 real → 6 bots
    WarState.packSquad(frame, bodyOff, opposing);

    // 13B gamertag field (body + 0x4f0) and the trailing 4B are left zero —
    // already zero from Buffer.alloc.
    return frame;
  }
}
