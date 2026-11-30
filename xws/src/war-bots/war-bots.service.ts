// =============================================================================
// War Bot Fill Service
// =============================================================================
// Fills a 6v6 war session with 11 bot players so the host's game spawns 12
// hound entities. The host then enables AI on the 11 bot hounds via Lua
// (RegidentFunc.lua). Bots are registered as XWS players so session details
// resolve their gamertags.
//
// Session model:
//   session.players = Map<XUID, isPrivate>
//     false = public slot (team A / friendly)
//     true  = private slot (team B / enemy)
//   6v6 = 6 public + 6 private slots
//   Host occupies 1 public slot; bots fill 5 public + 6 private.
// =============================================================================

import {
  Injectable,
  Logger,
  OnModuleInit,
  OnModuleDestroy,
  Inject,
} from '@nestjs/common';
import ISessionRepository, {
  ISessionRepositorySymbol,
} from '../domain/repositories/ISessionRepository';
import IPlayerRepository, {
  IPlayerRepositorySymbol,
} from '../domain/repositories/IPlayerRepository';
import SessionAggregate from '../domain/aggregates/Session';
import PlayerAggregate from '../domain/aggregates/Player';
import Xuid from '../domain/value-objects/Xuid';
import Gamertag from '../domain/value-objects/Gamertag';
import MacAddress from '../domain/value-objects/MacAddress';
import IpAddress from '../domain/value-objects/IpAddress';
import TitleId from '../domain/value-objects/TitleId';
import SessionId from '../domain/value-objects/SessionId';
import SyntheticIp from '../domain/value-objects/SyntheticIp';
import { XNetFakePeerService } from './xnet-fake-peer.service';

export interface BotIdentity {
  xuid: string;
  gamertag: string;
  macAddress: string;
  hostAddress: string;
  machineId: string;
}

const BOT_NAMES = [
  'BOT_Vanguard', 'BOT_Steel', 'BOT_Wraith', 'BOT_Titan', 'BOT_Falcon',
  'BOT_Shadow', 'BOT_Cobra', 'BOT_Raven', 'BOT_Talon', 'BOT_Nomad',
  'BOT_Specter', 'BOT_Hammer', 'BOT_Blitz', 'BOT_Ghost', 'BOT_Storm',
];

@Injectable()
export class WarBotFillService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('WAR_BOT_FILL');
  private timer?: NodeJS.Timeout;
  private readonly titleId = '534507D4';
  private readonly enabled = process.env.WAR_BOT_FILL_ENABLED !== 'false';
  private readonly pollMs = Number(process.env.WAR_BOT_FILL_POLL_MS || 5000);
  private processed = new Set<string>();

  constructor(
    @Inject(ISessionRepositorySymbol)
    private readonly sessions: ISessionRepository,
    @Inject(IPlayerRepositorySymbol)
    private readonly players: IPlayerRepository,
    private readonly fakePeer: XNetFakePeerService,
  ) {}

  onModuleInit(): void {
    if (!this.enabled) {
      this.logger.log('disabled (WAR_BOT_FILL_ENABLED=false)');
      return;
    }
    this.logger.log(`enabled — poll=${this.pollMs}ms, auto-filling 6v6 sessions`);
    this.timer = setInterval(() => void this.tick().catch((e) =>
      this.logger.error(`tick failed: ${e.message}`)), this.pollMs);
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  /** Generate 11 bot identities pointing at the fake-peer listener. */
  generateBots(seed = 0): BotIdentity[] {
    const bots: BotIdentity[] = [];
    const peerPort = Number(process.env.XNET_PEER_PORT || 12000);
    for (let i = 0; i < 11; i++) {
      const tag = i + 1;
      const mac = this.deriveMac(seed, tag);
      const xuid = this.deriveXuid(seed, tag);
      const gamertag = (BOT_NAMES[(seed + i) % BOT_NAMES.length] + tag).slice(0, 15);
      bots.push({
        xuid,
        gamertag,
        macAddress: mac,
        // Point at the XNet fake-peer listener so the host's Winsock
        // connects to us instead of an unreachable synthetic IP.
        hostAddress: '127.0.0.1',
        machineId: this.deriveXuid(seed + 7, tag),
      });
      // Register with the fake-peer service so it knows this identity
      this.fakePeer.registerBot({ xuid, gamertag, macAddress: mac });
    }
    return bots;
  }

  private deriveMac(seed: number, tag: number): string {
    const v = (0x020000000000n | BigInt(seed * 0x1000 + tag)).toString(16);
    return v.slice(-12).toUpperCase().padStart(12, '0');
  }

  private deriveXuid(seed: number, tag: number): string {
    const v = (0xE000000000000000n | BigInt(seed * 0x100000 + tag * 0x1000)).toString(16);
    return v.slice(-16).toUpperCase().padStart(16, '0');
  }

  /** Poll for newly-created 6v6 war sessions and fill them. */
  private async tick(): Promise<void> {
    const docs = await this.sessions.findTitleSessions(new TitleId(this.titleId));

    for (const doc of docs) {
      const id = doc.id.value;
      if (this.processed.has(id)) continue;
      // The game creates war sessions as 11 public + 1 private slots
      // (1 host + 11 guests in one visible team). Accept both 11+1 and 6+6.
      const isWarSession =
        (doc.publicSlotsCount === 11 && doc.privateSlotsCount === 1) ||
        (doc.publicSlotsCount === 6 && doc.privateSlotsCount === 6) ||
        (doc.publicSlotsCount + doc.privateSlotsCount === 12);
      if (!isWarSession) continue;

      const playerCount = doc.players.size;
      if (playerCount >= 12) continue;

      this.processed.add(id);
      try {
        const filled = await this.fillSession(id);
        this.logger.log(`session ${id}: filled ${filled} bot seats`);
      } catch (e) {
        this.logger.error(`session ${id}: fill failed: ${e.message}`);
        this.processed.delete(id);
      }
    }
  }

  /** Fill a session with 11 bots. Returns the number added. */
  async fillSession(sessionId: string, seed = 0): Promise<number> {
    const session = await this.sessions.findSession(
      new TitleId(this.titleId), new SessionId(sessionId));
    if (!session) throw new Error('session not found');

    const bots = this.generateBots(seed);
    const members = new Map<Xuid, boolean>();

    for (let i = 0; i < bots.length; i++) {
      const bot = bots[i];
      const xuid = new Xuid(bot.xuid);
      if (session.players.has(xuid.value)) continue;

      const existing = await this.players.findByXuid(xuid);
      if (!existing) {
        const player = PlayerAggregate.create({
          xuid,
          gamertag: new Gamertag(bot.gamertag),
          machineId: new Xuid(bot.machineId),
          hostAddress: new IpAddress(bot.hostAddress),
          macAddress: new MacAddress(bot.macAddress),
          settings: new Map(),
        });
        await this.players.save(player);
      }

      // The game splits 6v6 teams itself (Combas), not via public/private slots.
      // Leave one public slot open for the human host to join (observed layout:
      // 11 public + 1 private). Fill 10 public + 1 private = 11 bots.
      members.set(xuid, i >= 10);
    }

    if (members.size > 0) {
      session.join({ members });
      await this.sessions.save(session);
    }
    return members.size;
  }

  /** Clear bots from a session. */
  async clearSession(sessionId: string): Promise<number> {
    const session = await this.sessions.findSession(
      new TitleId(this.titleId), new SessionId(sessionId));
    if (!session) return 0;
    const bots = this.generateBots();
    const xuids = bots.map((b) => new Xuid(b.xuid));
    session.leave({ xuids });
    await this.sessions.save(session);
    return xuids.length;
  }
}