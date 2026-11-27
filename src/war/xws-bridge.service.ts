import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Db, MongoClient } from 'mongodb';
import { WarStateService, FactionCode } from './war-state';

// =============================================================================
// XWS → War result bridge (WAR-BACKEND.md §5, P3).
//
// Watches Xenia-WebServices' MongoDB for Chrome Hounds session ARBITRATION
// reports — the durable, apply-once "a battle happened" ledger (per
// (session, view, player), 7-day TTL; sessions themselves are hard-deleted on
// close, so the ledger is the only persistent signal).
//
// For each settled session it:
//   1. resolves the TARGET AREA  — session context[WAR_AREA_CONTEXT_ID] (the
//      future fork-side convention) → the players' war-side sortie targets
//      (per player, then per squad) → env WAR_DEFAULT_AREA → skip;
//   2. resolves the WINNER — the TrueSkill arbitration payload
//      (RELATIVE_SCORE = 0x1000800a / statId 100, SESSION_TEAM = 0x1000800b /
//      statId 101): players grouped by team, the higher-scoring team wins;
//      indeterminate results are SKIPPED (defense beats bad data). Faction
//      comes from the war registry (players registered via the UDP envelopes);
//   3. applies the battle exactly once (processedBattles idempotency ledger).
//
// Enable with XWS_MONGO_URI (otherwise the bridge is a no-op).
// Tunables: XWS_BRIDGE_POLL_SECONDS (5), XWS_BRIDGE_SETTLE_SECONDS (10),
// WAR_BATTLE_DELTA (1000), WAR_WINNER_MODE ('score' — 'admin' disables the
// automatic resolution, leaving POST /war/battle as the manual path),
// WAR_AREA_CONTEXT_ID (optional context-id convention), WAR_DEFAULT_AREA,
// WAR_TITLE_ID (534507D4).
// =============================================================================

const TRUESKILL_STAT_SCORE = 100; // 0x1000800a RELATIVE_SCORE
const TRUESKILL_STAT_TEAM = 101; // 0x1000800b SESSION_TEAM

interface PendingSession {
  lastSeen: number;
}

interface CachedSession {
  context: Record<string, number>;
  players: string[]; // xuids
}

@Injectable()
export class XwsBridgeService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('XWS_BRIDGE');
  private client?: MongoClient;
  private timer?: NodeJS.Timeout;
  private lastReportAt = new Date();
  private pending = new Map<string, PendingSession>();
  private sessionCache = new Map<string, CachedSession>();

  private readonly titleId = (process.env.WAR_TITLE_ID || '534507D4').toUpperCase();
  private readonly pollMs = Number(process.env.XWS_BRIDGE_POLL_SECONDS || 5) * 1000;
  private readonly settleMs = Number(process.env.XWS_BRIDGE_SETTLE_SECONDS || 10) * 1000;
  private readonly delta = Number(process.env.WAR_BATTLE_DELTA || 1000);
  private readonly winnerMode = process.env.WAR_WINNER_MODE || 'score';
  private readonly areaContextId = process.env.WAR_AREA_CONTEXT_ID || '';
  private readonly defaultArea = Number(process.env.WAR_DEFAULT_AREA || 0);

  constructor(private readonly war: WarStateService) {}

  async onModuleInit(): Promise<void> {
    const uri = process.env.XWS_MONGO_URI;
    if (!uri) {
      this.logger.log('disabled — set XWS_MONGO_URI to enable the XWS result bridge');
      return;
    }
    try {
      this.client = new MongoClient(uri);
      await this.client.connect();
      this.logger.log(
        `connected to XWS Mongo — poll=${this.pollMs / 1000}s settle=${this.settleMs / 1000}s ` +
        `winnerMode=${this.winnerMode} delta=${this.delta}`);
      this.timer = setInterval(() => void this.poll().catch((e) =>
        this.logger.error(`poll failed: ${e.message}`)), this.pollMs);
    } catch (err) {
      this.logger.error(`XWS Mongo connect failed: ${err.message} — bridge disabled`);
      this.client = undefined;
    }
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
    if (this.client) void this.client.close();
  }

  private async poll(): Promise<void> {
    const db = this.client!.db();

    // 1. Cache live CH sessions (context + members) while they still exist —
    //    sessions are hard-deleted on close, so the cache preserves the area
    //    binding for the arbitration window.
    const sessions = await db
      .collection('sessions')
      .find({ titleId: this.titleId, deleted: { $ne: true } })
      .toArray();
    for (const s of sessions) {
      this.sessionCache.set(String(s.id), {
        context: (s.context ?? {}) as Record<string, number>,
        players: Object.keys((s.players ?? {}) as Record<string, unknown>),
      });
    }

    // 2. New arbitration reports -> pending sessions (debounced by settle).
    const reports = await db
      .collection('arbitrationreports')
      .find({ titleId: this.titleId, createdAt: { $gt: this.lastReportAt } })
      .sort({ createdAt: 1 })
      .limit(500)
      .toArray();
    for (const r of reports) {
      const sid = String(r.sessionId);
      const at = new Date(r.createdAt);
      if (at > this.lastReportAt) this.lastReportAt = at;
      this.pending.set(sid, { lastSeen: Date.now() });
    }

    // 3. Process sessions whose reports stopped arriving.
    const now = Date.now();
    for (const [sid, p] of this.pending) {
      if (now - p.lastSeen < this.settleMs) continue;
      this.pending.delete(sid);
      try {
        await this.processSession(db, sid);
      } catch (e) {
        this.logger.error(`session ${sid}: ${e.message}`);
      }
    }
  }

  private async processSession(db: Db, sessionId: string): Promise<void> {
    const war = this.war.state;

    if (war.data.processedBattles[sessionId]) {
      return; // already applied
    }

    const reports = await db
      .collection('arbitrationreports')
      .find({ sessionId, titleId: this.titleId })
      .toArray();
    if (!reports.length) return;

    // ---- gather per-player arbitration views (score/team per player) ------
    const views = new Map<string, { score?: number; team?: number }>();
    for (const r of reports) {
      const stats = (r.stats ?? {}) as Record<string, { value?: number }>;
      const score = this.pickStat(stats, TRUESKILL_STAT_SCORE);
      const team = this.pickStat(stats, TRUESKILL_STAT_TEAM);
      const player = String(r.player).toUpperCase();
      const v = views.get(player) ?? {};
      if (score != null) v.score = score;
      if (team != null) v.team = team;
      views.set(player, v);
    }
    const playerXuids = [...views.keys()];
    const cached = this.sessionCache.get(sessionId);
    const allXuids = cached?.players?.length ? cached.players : playerXuids;

    // ---- resolve the target area -------------------------------------------
    let areaId: number | null = null;
    if (this.areaContextId && cached?.context?.[this.areaContextId] != null) {
      areaId = Number(cached.context[this.areaContextId]);
    }
    if (areaId == null) {
      for (const xuid of allXuids) {
        const target = war.getSortieTargetFor({ xuidHex: xuid });
        if (target != null) {
          areaId = target;
          break;
        }
      }
    }
    if (areaId == null && this.defaultArea > 0) areaId = this.defaultArea;
    if (areaId == null) {
      this.logger.warn(
        `session ${sessionId}: no target area (no context '${this.areaContextId || '-'}', ` +
        `no sortie targets for [${allXuids.join(', ')}], no WAR_DEFAULT_AREA) — skipped`);
      return;
    }

    // ---- resolve the winner ---------------------------------------------------
    if (this.winnerMode !== 'score') {
      this.logger.log(`session ${sessionId}: WAR_WINNER_MODE=${this.winnerMode} — leaving the result to the admin API`);
      return;
    }

    const teams = new Map<number, { players: string[]; scoreSum: number; scoreN: number }>();
    for (const [xuid, v] of views) {
      if (v.team == null) continue;
      const t = teams.get(v.team) ?? { players: [], scoreSum: 0, scoreN: 0 };
      t.players.push(xuid);
      if (v.score != null) {
        t.scoreSum += v.score;
        t.scoreN += 1;
      }
      teams.set(v.team, t);
    }
    if (teams.size < 2) {
      const registered = allXuids.filter((xuid) => war.playerByXuid(xuid) != null);
      const minPlayers = Number(process.env.WAR_BOTS_MIN_PLAYERS) || 2;
      if (
        registered.length >= Math.max(1, minPlayers) &&
        war.data.botsEnabled
      ) {
        const rec = war.simulateBotBattle(areaId, registered, sessionId);
        if (rec) {
          this.logger.log(
            `session ${sessionId}: BOTS filled ${teams.size} team(s) — winner ${rec.winner} ` +
            `on area ${areaId}` + (rec.flipped ? ' — AREA FLIPPED' : ''));
          return;
        }
      }
      this.logger.warn(
        `session ${sessionId}: only ${teams.size} arbitration team(s) — indeterminate, skipped`);
      return;
    }
    let bestTeam = -1;
    let bestScore = -Infinity;
    let runnerUp = -Infinity;
    for (const [team, t] of teams) {
      const avg = t.scoreN ? t.scoreSum / t.scoreN : 0;
      if (avg > bestScore) {
        runnerUp = bestScore;
        bestScore = avg;
        bestTeam = team;
      } else if (avg > runnerUp) {
        runnerUp = avg;
      }
    }
    if (bestScore === runnerUp) {
      this.logger.warn(`session ${sessionId}: arbitration scores tied — indeterminate, skipped`);
      return;
    }

    // team -> faction via the war registry (majority of the team's players)
    const best = teams.get(bestTeam)!;
    const factionVotes = new Map<FactionCode, number>();
    for (const xuid of best.players) {
      const f = war.factionByXuid(xuid);
      if (f) factionVotes.set(f, (factionVotes.get(f) ?? 0) + 1);
    }
    let winner: FactionCode | null = null;
    let winnerVotes = 0;
    for (const [f, n] of factionVotes) {
      if (n > winnerVotes) {
        winner = f;
        winnerVotes = n;
      }
    }
    if (!winner) {
      this.logger.warn(
        `session ${sessionId}: winning team [${best.players.join(', ')}] has no war-registered ` +
        `faction (players must appear in a UDP envelope first) — skipped`);
      return;
    }

    const record = war.recordBridgeBattle(sessionId, areaId, winner, this.delta, 'score');
    if (record) {
      // P4: contributions — every session member fought; winners won.
      for (const xuid of allXuids) {
        const player = war.playerByXuid(xuid);
        if (player) war.addContribution(player.gamertag, player.faction === winner);
      }
      this.logger.log(
        `session ${sessionId}: BATTLE APPLIED — winner ${winner} (team ${bestTeam}, ` +
        `score ${bestScore.toFixed(2)} vs ${runnerUp.toFixed(2)}) on area ${areaId}` +
        (record.flipped ? ' — AREA FLIPPED' : ''));
    }
  }

  /** Tolerant stat lookup: the ledger stores flat numbers keyed by statId. */
  private pickStat(stats: Record<string, unknown>, statId: number): number | null {
    const candidates = [
      String(statId), // ledger key: post-mapping statId ("100"/"101") — flat number
      '0x' + statId.toString(16), // raw property id form
    ];
    for (const k of candidates) {
      const s = stats[k];
      if (typeof s === 'number') return s;
      if (s && typeof (s as { value?: unknown }).value === 'number') {
        return (s as { value: number }).value;
      }
    }
    return null;
  }
}
