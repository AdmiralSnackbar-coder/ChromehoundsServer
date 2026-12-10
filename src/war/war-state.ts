import { existsSync, readFileSync, writeFileSync, renameSync, unlinkSync } from 'fs';
import { join } from 'path';
import { MAPS } from '../data/maps';
import { humanBaselineStrength, randomFactionBuild, resolveBattle } from './combat';

// =============================================================================
// Chrome Hounds persistent-war state (WAR-BACKEND.md §2 / §5 / §6).
//
// Every struct below is the BYTE-ACCURATE wire layout from the client binary
// (PROTOCOL.md §7.5/§7.6 — verified live, smoke 34/34):
//   - FactionData  stride 0x3c, little-endian
//   - areas        0x1c records ([id][faction char][flag][points u32]...)
//   - squad body   0x4e0 (C20 name, 11 ints, C20 name2, 2 ints,
//                  16 x "S4,C3" emblem slots, 20 x [u64 XUID][C37 name][flag])
//
// Persistence: JSON file (env WAR_STATE_FILE, default ./war-state.json).
// Zero new dependencies; swap for Mongo later by re-implementing load/save.
// =============================================================================

export type FactionCode = 'A' | 'B' | 'C';
export const FACTION_CODES: FactionCode[] = ['A', 'B', 'C'];

export interface FactionData {
  countryCode: FactionCode;
  total_revenue: number;
  fixedIncome: number;
  numAreas: number; // computed from areas
  price_index: number; // f32
  exchange_rate: number;
  population: number;
  troop_strength: number;
  players: number; // computed from registered players
  research_level: number; // u16
  research_budget: number;
  maintenance_budget: number;
  military_budget: number;
  developGrowth: number; // f32
  president_id: number; // u8
  dead: number; // u8
}

export interface WarArea {
  areaId: number; // 1..22
  owner: FactionCode;
  capital: boolean; // areas 1/2/3 are the faction capitals
  points: number; // garrison points shown at +4 and in the owner slot
}

export interface WarMember {
  xuidHex: string; // 16 hex chars, as the envelope carries it
  name: string; // C37
  flag: number;
}

export interface WarSquad {
  teamName: string; // C20 @ +0x00
  ints: number[]; // 11 u32 LE @ +0x14
  name2: string; // C20 @ +0x40
  ints2: number[]; // 2 u32 LE @ +0x54
  emblem: Array<{ shorts: number[]; chars: string }>; // 16 x "S4,C3" @ +0x5c
  members: WarMember[]; // max 20 @ +0x120
}

export interface WarPlayer {
  xuidHex: string;
  gamertag: string;
  faction: FactionCode;
  squad: string; // team key or ''
}

export interface WarSeason {
  season: number; // NeroStatus season u32
  maintenanceStart: string | null; // ISO — NeroStatus @48 window
  maintenanceEnd: string | null; // ISO — NeroStatus @56 window
  serverDown: number; // NeroStatus @63
}

export interface BattleRecord {
  at: string;
  areaId: number;
  winner: FactionCode;
  delta: number;
  flipped: boolean;
  note?: string;
  // combat model (P5) — present when the fight was resolved by combat.ts (bot battle)
  mode?: string; // 'bot' | 'score' | 'admin'
  kills?: number;
  damage?: number;
  durationSec?: number;
  buildStrength?: { real: number; bot: number };
}

export interface BridgeBattleRecord {
  at: string;
  areaId: number;
  winner: FactionCode;
  delta: number;
  mode: string; // 'score' | 'admin' | 'bot'
  flipped: boolean;
  // combat model (P5) — present when the fight was resolved by combat.ts
  kills?: number;
  damage?: number;
  durationSec?: number;
  buildStrength?: { real: number; bot: number };
}

export interface ContributionRecord {
  battles: number;
  wins: number;
}

export interface SeasonHistoryRecord {
  season: number;
  winner: FactionCode | 'none';
  endedAt: string;
  areasOwned: Record<string, number>;
}

export interface WarStateData {
  version: number;
  factions: FactionData[];
  areas: WarArea[];
  squads: Record<string, WarSquad>; // key: uppercase teamName
  players: Record<string, WarPlayer>; // key: gamertag (or xuid when no tag)
  season: WarSeason;
  battles: BattleRecord[];
  // --- P3 bridge fields (WAR-BACKEND.md §5) ---
  sortieTargets: Record<string, number>; // player key or 'SQUAD:<TEAM>' -> areaId
  processedBattles: Record<string, BridgeBattleRecord>; // XWS sessionId -> applied result
  // --- P4 fields (WAR-BACKEND.md §6/§7) ---
  contributions: Record<string, ContributionRecord>; // gamertag -> battles/wins
  warHistory: SeasonHistoryRecord[]; // completed seasons
  // --- bot simulation (P5) ---
  botsEnabled: boolean; // when true, lone real players face AI opponents
  // --- roster-fill (Phase 1) ---
  rosterFillEnabled: boolean; // when true, both squads show a full 6-bot roster (display only)
}

// --- tunables (WAR-BACKEND.md §6) -------------------------------------------
const PER_AREA_INCOME = 1000;
const BASE_GARRISON_POINTS = 10000;
const CAPITAL_LOSS_MEANS_DEAD = true; // each faction has one capital (1A/2B/3C)
const RESEARCH_STEP = 100000; // research budget consumed per level

// Seed values = the previous static presets (baseline identical, so the
// 34-check wire regression keeps passing while the reads become dynamic).
const SEED_FACTIONS: FactionData[] = [
  {
    countryCode: 'A', total_revenue: 1000000, fixedIncome: 100, numAreas: 8,
    price_index: 1.25, exchange_rate: 1000, population: 5000000,
    troop_strength: 50000, players: 0, research_level: 10,
    research_budget: 150000, maintenance_budget: 200000, military_budget: 100000,
    developGrowth: 1, president_id: 4, dead: 0,
  },
  {
    countryCode: 'B', total_revenue: 1200000, fixedIncome: 100, numAreas: 8,
    price_index: 1.3, exchange_rate: 1100, population: 5500000,
    troop_strength: 55000, players: 0, research_level: 4,
    research_budget: 165000, maintenance_budget: 220000, military_budget: 110000,
    developGrowth: 1, president_id: 18, dead: 0,
  },
  {
    countryCode: 'C', total_revenue: 800000, fixedIncome: 100, numAreas: 6,
    price_index: 1.2, exchange_rate: 900, population: 4500000,
    troop_strength: 45000, players: 0, research_level: 8,
    research_budget: 135000, maintenance_budget: 180000, military_budget: 90000,
    developGrowth: 1, president_id: 26, dead: 0,
  },
];

function seedAreas(): WarArea[] {
  return MAPS.filter((m) => m.areaId >= 1 && m.areaId <= 22).map((m) => ({
    areaId: m.areaId,
    owner: (m.faction as FactionCode) ?? 'A',
    capital: m.areaId <= 3,
    points: BASE_GARRISON_POINTS,
  }));
}

function emptySquad(teamName = ''): WarSquad {
  return {
    teamName, ints: new Array(11).fill(0), name2: '', ints2: [0, 0],
    emblem: new Array(16).fill(0).map(() => ({ shorts: [0, 0, 0, 0], chars: '\0\0\0' })),
    members: [],
  };
}

function readCString(buf: Buffer, off: number, len: number): string {
  const slice = buf.subarray(off, off + len);
  const nul = slice.indexOf(0);
  return slice.subarray(0, nul === -1 ? len : nul).toString('ascii');
}

export class WarState {
  data: WarStateData;
  private file: string;

  constructor(file: string) {
    this.file = file;
    this.data = this.load();
    // Persist the seed on first boot so operators can inspect/edit it.
    if (!existsSync(this.file)) this.save();
  }

  private load(): WarStateData {
    if (existsSync(this.file)) {
      try {
        const parsed = JSON.parse(readFileSync(this.file, 'utf8'));
        if (parsed && parsed.version === 1 && Array.isArray(parsed.factions)) {
          const data = parsed as WarStateData;
          // forward-compat for state files written before the bridge fields existed
          data.sortieTargets = data.sortieTargets ?? {};
          data.processedBattles = data.processedBattles ?? {};
          data.contributions = data.contributions ?? {};
          data.warHistory = data.warHistory ?? [];
          data.botsEnabled = data.botsEnabled ?? false;
          data.rosterFillEnabled = data.rosterFillEnabled ?? false;
          return data;
        }
      } catch {
        // fall through to seed
      }
    }
    const fresh = this.seedFresh();
    this.recompute(fresh);
    return fresh;
  }

  save(): void {
    // Atomic write: dump to a temp file, then rename over the target.
    // rename() is atomic on NTFS, so a crash mid-write can never leave a
    // truncated war-state.json behind (load() falls back to a fresh seed).
    const tmp = `${this.file}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(this.data, null, 2));
    // Windows (antivirus / indexer) can transiently lock the target so the
    // rename fails with EPERM. Retry a few times with a short backoff rather
    // than dropping this state snapshot.
    let attempts = 0;
    for (;;) {
      try {
        renameSync(tmp, this.file);
        return;
      } catch (err: any) {
        attempts += 1;
        const code = err && err.code;
        if (attempts >= 5 || (code !== 'EPERM' && code !== 'EBUSY')) {
          try { if (existsSync(tmp)) unlinkSync(tmp); } catch { /* best effort */ }
          throw err;
        }
        const until = Date.now() + 50 * attempts;
        while (Date.now() < until) { /* busy-wait backoff */ }
      }
    }
  }

  reset(): void {
    this.data = this.seedFresh();
    this.save();
  }

  private seedFresh(): WarStateData {
    const fresh: WarStateData = {
      version: 1,
      factions: SEED_FACTIONS.map((f) => ({ ...f })),
      areas: seedAreas(),
      squads: {},
      players: {},
      season: { season: 1, maintenanceStart: null, maintenanceEnd: null, serverDown: 0 },
      battles: [],
      sortieTargets: {},
      processedBattles: {},
      contributions: {},
      warHistory: [],
      botsEnabled: false,
      rosterFillEnabled: false,
    };
    return fresh;
  }

  /** numAreas / players are computed, never stored as truth. */
  recompute(data: WarStateData = this.data): void {
    for (const f of data.factions) {
      f.numAreas = data.areas.filter((a) => a.owner === f.countryCode && !f.dead).length;
      f.players = Object.values(data.players).filter((p) => p.faction === f.countryCode).length;
    }
  }

  faction(code: FactionCode): FactionData {
    return this.data.factions.find((f) => f.countryCode === code)!;
  }

  // --- players / squads (P2) --------------------------------------------------

  registerPlayer(p: { gamertag?: string; xuidHex?: string; faction?: string }): void {
    const tag = (p.gamertag || p.xuidHex || '').trim();
    if (!tag) return;
    const key = tag;
    const faction = FACTION_CODES.includes(p.faction as FactionCode)
      ? (p.faction as FactionCode) : 'A';
    const existing = this.data.players[key];
    if (existing) {
      existing.faction = faction;
    } else {
      this.data.players[key] = {
        gamertag: tag,
        xuidHex: p.xuidHex || '',
        faction,
        squad: '',
      };
    }
    this.recompute();
    this.save();
  }

  upsertSquad(body: Buffer, meta: { gamertag?: string; xuidHex?: string }): WarSquad | null {
    const squad = WarState.parseSquadBody(body);
    if (!squad) return null;
    const key = squad.teamName.trim().toUpperCase();
    if (!key) return null;
    this.data.squads[key] = squad;
    for (const m of squad.members) {
      const mk = (m.name || m.xuidHex || '').trim();
      if (!mk) continue;
      const player = this.data.players[mk];
      if (player) {
        player.squad = key;
        if (m.xuidHex) player.xuidHex = m.xuidHex;
      } else {
        this.data.players[mk] = {
          gamertag: m.name || mk, xuidHex: m.xuidHex, faction: 'A', squad: key,
        };
      }
    }
    if (meta.gamertag) {
      const g = meta.gamertag.trim();
      if (g && !squad.members.some((m) => (m.name || '').trim() === g)) {
        // the pushing player is implicitly a member
        squad.members.push({ xuidHex: meta.xuidHex || '', name: g, flag: 0 });
        const player = this.data.players[g];
        if (player) player.squad = key;
        else this.data.players[g] = { gamertag: g, xuidHex: meta.xuidHex || '', faction: 'A', squad: key };
      }
    }
    this.recompute();
    this.save();
    return squad;
  }

  findSquadFor(meta: { gamertag?: string; xuidHex?: string }): WarSquad | null {
    const tag = (meta.gamertag || '').trim();
    if (tag) {
      const player = this.data.players[tag];
      const key = player?.squad;
      if (key && this.data.squads[key]) return this.data.squads[key];
      const byName = Object.values(this.data.squads).find((s) =>
        s.members.some((m) => (m.name || '').trim() === tag));
      if (byName) return byName;
    }
    if (meta.xuidHex) {
      const byXuid = Object.values(this.data.squads).find((s) =>
        s.members.some((m) => m.xuidHex === meta.xuidHex));
      if (byXuid) return byXuid;
    }
    return null;
  }

  // --- sortie targets + xuid lookups (P3 bridge, WAR-BACKEND.md §5) -----------

  /** Sets the war area a player (or a squad, key 'SQUAD:<TEAM>') sorties to. */
  setSortieTarget(key: string, areaId: number): void {
    const k = (key || '').trim();
    if (!k) throw new Error('sortie target needs a key (gamertag or SQUAD:<team>)');
    const area = this.data.areas.find((a) => a.areaId === areaId);
    if (!area) throw new Error(`unknown areaId ${areaId}`);
    this.data.sortieTargets[k] = areaId;
    this.save();
  }

  /** Resolves the sortie area for a player: player key, then their squad's. */
  getSortieTargetFor(meta: { gamertag?: string; xuidHex?: string }): number | null {
    const player = this.playerByXuid(meta.xuidHex) ||
      (meta.gamertag ? this.data.players[meta.gamertag.trim()] : undefined);
    if (!player) return null;
    if (this.data.sortieTargets[player.gamertag] != null) {
      return this.data.sortieTargets[player.gamertag];
    }
    if (player.squad && this.data.sortieTargets[`SQUAD:${player.squad}`] != null) {
      return this.data.sortieTargets[`SQUAD:${player.squad}`];
    }
    return null;
  }

  playerByXuid(xuidHex?: string): WarPlayer | null {
    if (!xuidHex) return null;
    const x = xuidHex.toUpperCase();
    return Object.values(this.data.players).find((p) => p.xuidHex?.toUpperCase() === x) || null;
  }

  factionByXuid(xuidHex?: string): FactionCode | null {
    return this.playerByXuid(xuidHex)?.faction ?? null;
  }

  // --- battle results (P3) ----------------------------------------------------

  /** Idempotent bridge battle: one XWS session applies exactly once. */
  recordBridgeBattle(
    sessionId: string,
    areaId: number,
    winner: FactionCode,
    delta = 1000,
    mode = 'score',
  ): BridgeBattleRecord | null {
    if (this.data.processedBattles[sessionId]) {
      return null; // already applied (arbitration is reported redundantly)
    }
    const applied = this.applyBattle(areaId, winner, delta, `bridge:${sessionId}`);
    const record: BridgeBattleRecord = {
      at: new Date().toISOString(), areaId, winner, delta, mode,
      flipped: applied.flipped,
    };
    this.data.processedBattles[sessionId] = record;
    this.save();
    return record;
  }

  // --- bot simulation (P5) ----------------------------------------------------

  setBotsEnabled(on: boolean): void {
    this.data.botsEnabled = !!on;
    this.save();
  }

  setRosterFillEnabled(on: boolean): void {
    this.data.rosterFillEnabled = !!on;
    this.save();
  }

  /**
   * Fills the gap left by a missing opposing team with a simulated AI battle.
   * The real players' faction is resolved by majority vote; the opponent is the
   * area owner (if different) or a random alive faction. The fight is resolved
   * by the combat model: the players are a neutral human baseline strength, the
   * bot rolls a random complete build for the opponent (price-weighted), and
   * the winner + fight stats (kills/damage/duration) are produced by
   * resolveBattle. Idempotent per session.
   */
  simulateBotBattle(
    areaId: number,
    realXuids: string[],
    sessionId: string,
  ): BridgeBattleRecord | null {
    if (this.data.processedBattles[sessionId]) return null;
    if (!this.data.botsEnabled) return null;

    const area = this.data.areas.find((a) => a.areaId === areaId);
    if (!area) return null;

    const votes: Record<string, number> = {};
    for (const xuid of realXuids) {
      const f = this.factionByXuid(xuid);
      if (f) votes[f] = (votes[f] || 0) + 1;
    }
    let realFaction: FactionCode | null = null;
    let best = 0;
    for (const [code, n] of Object.entries(votes)) {
      if (n > best) { best = n; realFaction = code as FactionCode; }
    }
    if (!realFaction) return null;

    const alive = this.data.factions
      .filter((f) => !f.dead && f.countryCode !== realFaction);
    let opponent: FactionCode;
    if (area.owner !== realFaction && alive.some((f) => f.countryCode === area.owner)) {
      opponent = area.owner;
    } else if (alive.length) {
      opponent = alive[Math.floor(Math.random() * alive.length)].countryCode;
    } else {
      opponent = realFaction; // no one left to fight; self-resolve
    }

    // Combat model (P5): the real players fight as a neutral human baseline —
    // a fixed strength independent of garrison. The bot rolls a random complete
    // build for the opponent faction; its parts' prices are its strength. A
    // strong bot build usually wins, a weak one usually loses.
    const realStrength = humanBaselineStrength();
    const botBuild = randomFactionBuild(opponent);
    const botStrength = botBuild.strength;

    const fight = resolveBattle(realStrength, botStrength);
    const winner: FactionCode = fight.winner === 'A' ? realFaction : opponent;

    // Delta scales with how decisive the win was: the winner's strength edge
    // over the loser, clamped to a sensible band around the base delta.
    const base = Number(process.env.WAR_BOTS_DELTA) || 1000;
    const winStr = fight.winner === 'A' ? realStrength : botStrength;
    const loseStr = fight.winner === 'A' ? botStrength : realStrength;
    const edge = (winStr - loseStr) / (winStr + loseStr); // -1..1
    const delta = Math.max(1, Math.round(base * (1 + edge)));

    const applied = this.applyBattle(areaId, winner, delta, `bot:${sessionId}`);
    // Surface the combat stats on the battles-ledger entry (same object reference)
    // so the admin dashboard log renders them uniformly with the rest of the war.
    applied.mode = 'bot';
    applied.kills = fight.stats.kills;
    applied.damage = fight.stats.damage;
    applied.durationSec = fight.stats.durationSec;
    applied.buildStrength = { real: realStrength, bot: botStrength };
    const record: BridgeBattleRecord = {
      at: new Date().toISOString(), areaId, winner, delta, mode: 'bot',
      flipped: applied.flipped,
      kills: fight.stats.kills,
      damage: fight.stats.damage,
      durationSec: fight.stats.durationSec,
      buildStrength: { real: realStrength, bot: botStrength },
    };
    this.data.processedBattles[sessionId] = record;

    for (const xuid of realXuids) {
      const player = this.playerByXuid(xuid);
      if (player) this.addContribution(player.gamertag, winner === realFaction);
    }
    this.save();
    return record;
  }

  /**
   * Autonomous bot-vs-bot battle (P5 scheduler).
   *
   * Unlike simulateBotBattle (a lone real player facing a bot), this pits two
   * random *alive* factions against each other on a random area, so the war
   * keeps drifting between factions even with no real players in a session.
   * Each side rolls a random complete build; the combat model resolves the
   * winner and fight stats; the delta scales with the winner's strength edge.
   * Returns the applied ledger record, or null when bots are off or fewer than
   * two factions are alive.
   */
  autoBotBattle(): BattleRecord | null {
    if (!this.data.botsEnabled) return null;
    const alive = this.data.factions.filter((f) => !f.dead);
    if (alive.length < 2 || !this.data.areas.length) return null;

    const area = this.data.areas[Math.floor(Math.random() * this.data.areas.length)];

    // Two distinct indices (alive.length >= 2 guarantees a valid partner).
    const i = Math.floor(Math.random() * alive.length);
    let j = Math.floor(Math.random() * (alive.length - 1));
    if (j >= i) j += 1;
    const factionA = alive[i].countryCode;
    const factionB = alive[j].countryCode;

    const buildA = randomFactionBuild(factionA);
    const buildB = randomFactionBuild(factionB);
    const fight = resolveBattle(buildA.strength, buildB.strength);
    const winner: FactionCode = fight.winner === 'A' ? factionA : factionB;
    const loser: FactionCode = fight.winner === 'A' ? factionB : factionA;

    const base = Number(process.env.WAR_BOTS_DELTA) || 1000;
    const winStr = fight.winner === 'A' ? buildA.strength : buildB.strength;
    const loseStr = fight.winner === 'A' ? buildB.strength : buildA.strength;
    const edge = (winStr - loseStr) / (winStr + loseStr); // -1..1
    const delta = Math.max(1, Math.round(base * (1 + edge)));

    const applied = this.applyBattle(area.areaId, winner, delta, `bot:auto:${factionA}v${factionB}`);
    applied.mode = 'bot';
    applied.kills = fight.stats.kills;
    applied.damage = fight.stats.damage;
    applied.durationSec = fight.stats.durationSec;
    applied.buildStrength = { real: winStr, bot: loseStr };
    return applied;
  }

  // --- P4: contributions / presidents / seasons / maintenance (§6) -----------

  /** Register a bot player in the war state (for bot roster integration). */
  registerBotPlayer(bot: { gamertag: string; xuidHex: string; faction: FactionCode }): void {
    const key = bot.gamertag;
    if (this.data.players[key]) return; // already registered
    this.data.players[key] = {
      gamertag: bot.gamertag,
      xuidHex: bot.xuidHex,
      faction: bot.faction,
      squad: '',
    };
    this.recompute();
    this.save();
  }

  /** Register an entire bot roster in the war state. */
  registerBotRoster(roster: Array<{ gamertag: string; xuidHex: string; faction: string }>): number {
    let registered = 0;
    for (const bot of roster) {
      const faction = FACTION_CODES.includes(bot.faction as FactionCode)
        ? (bot.faction as FactionCode)
        : 'A';
      this.registerBotPlayer({ gamertag: bot.gamertag, xuidHex: bot.xuidHex, faction });
      registered++;
    }
    return registered;
  }

  /** Bridge contribution: every session member fought; winners won. */
  addContribution(gamertag: string, won: boolean): void {
    const key = (gamertag || '').trim();
    if (!key) return;
    const c = this.data.contributions[key] ?? { battles: 0, wins: 0 };
    c.battles += 1;
    if (won) c.wins += 1;
    this.data.contributions[key] = c;
    this.save();
  }

  /**
   * Elects each faction's president for the new season.
   * PRESIDENT_RANGES from presidents.ts: A=1..13, B=14..25, C=26..35.
   * Rule (placeholder, documented as tunable — the ORIGINAL political mechanic
   * lived on SEGA's servers and is not in the binary): the faction's war
   * performance picks the president — table index = (season-1 + wins) mod count,
   * so a winning season rotates in a new head of state.
   */
  electPresidents(): void {
    const RANGES: Record<FactionCode, { start: number; count: number }> = {
      A: { start: 1, count: 13 },
      B: { start: 14, count: 12 },
      C: { start: 26, count: 10 },
    };
    for (const f of this.data.factions) {
      const r = RANGES[f.countryCode];
      const wins = Object.entries(this.data.players)
        .filter(([, p]) => p.faction === f.countryCode)
        .reduce((sum, [tag]) => sum + (this.data.contributions[tag]?.wins ?? 0), 0);
      f.president_id = r.start + ((this.data.season.season - 1 + wins) % r.count);
    }
    this.save();
  }

  /**
   * Ends the current season: records the winner, resets the map to the
   * baseline ownership, revives all factions, resets the economy to the seed
   * values, elects the new presidents, and clears the per-session battle
   * ledger. Squads/players/contributions persist (the social layer survives
   * the war). Triggers: manual (POST /war/season/roll) or automatic when only
   * one faction remains alive / one faction owns every area.
   */
  rollSeason(explicitWinner?: FactionCode): SeasonHistoryRecord {
    const areasOwned: Record<string, number> = {};
    for (const f of this.data.factions) {
      areasOwned[f.countryCode] =
        this.data.areas.filter((a) => a.owner === f.countryCode).length;
    }
    let winner: FactionCode | 'none' = explicitWinner ?? 'none';
    if (winner === 'none') {
      const alive = this.data.factions.filter((f) => !f.dead);
      if (alive.length === 1) {
        winner = alive[0].countryCode;
      } else {
        const best = Object.entries(areasOwned).sort((a, b) => b[1] - a[1])[0];
        if (best && best[1] > 0) winner = best[0] as FactionCode;
      }
    }
    const record: SeasonHistoryRecord = {
      season: this.data.season.season,
      winner,
      endedAt: new Date().toISOString(),
      areasOwned,
    };
    this.data.warHistory.push(record);

    // new season state
    this.data.season.season += 1;
    this.data.areas = seedAreas();
    this.data.factions = SEED_FACTIONS.map((f) => ({ ...f }));
    this.data.battles = [];
    this.data.processedBattles = {};
    this.electPresidents();
    this.recompute();
    this.save();
    return record;
  }

  /** NeroStatus maintenance window (the lobby's countdown/dialog driver). */
  setMaintenance(start: Date | null, end: Date | null): void {
    this.data.season.maintenanceStart = start ? start.toISOString() : null;
    this.data.season.maintenanceEnd = end ? end.toISOString() : null;
    this.save();
  }

  /** NeroStatus byte 63 — 0 = up, non-zero = down. */
  setServerDown(down: number): void {
    this.data.season.serverDown = down ? 1 : 0;
    this.save();
  }

  /** WAR-BACKEND.md §6: winner gains garrison, defender loses; <=0 flips. */
  applyBattle(areaId: number, winner: FactionCode, delta = 1000, note?: string): BattleRecord {
    const area = this.data.areas.find((a) => a.areaId === areaId);
    if (!area) throw new Error(`unknown areaId ${areaId}`);
    const record: BattleRecord = {
      at: new Date().toISOString(), areaId, winner, delta, flipped: false, note,
    };
    if (area.owner === winner) {
      area.points += delta; // successful defense reinforces the garrison
    } else {
      area.points -= delta;
      if (area.points <= 0) {
        const previous = area.owner;
        area.owner = winner;
        area.points = Math.min(delta, BASE_GARRISON_POINTS);
        record.flipped = true;
        if (CAPITAL_LOSS_MEANS_DEAD && area.capital) {
          this.faction(previous).dead = 1;
        }
      }
    }
    this.data.battles.push(record);
    if (this.data.battles.length > 500) this.data.battles.splice(0, this.data.battles.length - 500);
    this.recompute();

    // P4 auto-rollover: the war ends when one faction owns every area, or
    // when only one faction remains alive (capitals fell).
    const alive = this.data.factions.filter((f) => !f.dead);
    const totalAreas = this.data.areas.length;
    const ownsAll = this.data.areas.every((a) => a.owner === winner);
    if (alive.length <= 1 || ownsAll) {
      const ended = this.rollSeason();
      this.save();
      (record as BattleRecord & { seasonEnded?: unknown }).seasonEnded = {
        season: ended.season, winner: ended.winner,
      };
      return record;
    }

    this.save();
    return record;
  }

  /** WAR-BACKEND.md §6: economy tick (revenue -> budgets -> research). */
  tick(times = 1): void {
    for (let i = 0; i < times; i++) {
      for (const f of this.data.factions) {
        if (f.dead) continue;
        const income = f.fixedIncome + f.numAreas * PER_AREA_INCOME;
        f.total_revenue += income;
        f.research_budget += Math.floor(income * 0.3);
        f.maintenance_budget += Math.floor(income * 0.3);
        f.military_budget += income - Math.floor(income * 0.3) * 2;
        while (f.research_budget >= RESEARCH_STEP && f.research_level < 999) {
          f.research_budget -= RESEARCH_STEP;
          f.research_level += 1;
        }
      }
    }
    this.save();
  }

  snapshot(): WarStateData {
    return this.data;
  }

  // --- wire pack/parse (byte-accurate, little-endian) ------------------------

  /** §7.5 FactionData at buf+off (stride 0x3c). */
  static packFactionData(buf: Buffer, off: number, f: FactionData): void {
    buf[off] = f.countryCode.charCodeAt(0);
    buf.writeUInt32LE(f.total_revenue, off + 4);
    buf.writeUInt32LE(f.fixedIncome, off + 8);
    buf[off + 12] = f.numAreas;
    buf.writeFloatLE(f.price_index, off + 16);
    buf.writeUInt32LE(f.exchange_rate, off + 20);
    buf.writeUInt32LE(f.population, off + 24);
    buf.writeUInt32LE(f.troop_strength, off + 28);
    buf.writeUInt32LE(f.players, off + 32);
    buf.writeUInt16LE(f.research_level, off + 36);
    buf.writeUInt32LE(f.research_budget, off + 40);
    buf.writeUInt32LE(f.maintenance_budget, off + 44);
    buf.writeUInt32LE(f.military_budget, off + 48);
    buf.writeFloatLE(f.developGrowth, off + 52);
    buf[off + 56] = f.president_id;
    buf[off + 58] = f.dead;
  }

  /** §7.5 area record at buf+off (stride 0x1c). */
  static packArea(buf: Buffer, off: number, a: WarArea): void {
    buf[off] = a.areaId;
    buf[off + 1] = a.owner.charCodeAt(0);
    buf[off + 2] = a.capital ? 1 : 0;
    buf.writeUInt32LE(a.points, off + 4);
    // owner points slot: +12 (A) / +16 (B) / +20 (C)
    const ownerSlot = off + 12 + (a.owner.charCodeAt(0) - 65) * 4;
    buf.writeUInt32LE(a.points, ownerSlot);
    // capital per-faction flags at +24/+25/+26 (as the static server did)
    if (a.capital) {
      buf[off + 24 + (a.owner.charCodeAt(0) - 65)] = 1;
    }
  }

  /** §7.6 squad body (0x4e0) at buf+off.
   *  byte0 = STATUS (0 = real team, non-zero = empty team — the client's
   *  sub_8234af00 clears the record on non-zero). The C20 name field shares
   *  byte0, so a real team's name starts at +1 (19 chars max).
   *  packSquad does NOT touch byte0 — the caller writes the status. */
  static packSquad(buf: Buffer, off: number, s: WarSquad): void {
    buf.fill(0, off, off + 0x4e0);
    buf.write(s.teamName.slice(0, 19), off + 1, 'ascii');
    for (let i = 0; i < 11 && i < s.ints.length; i++) {
      buf.writeUInt32LE(s.ints[i] >>> 0, off + 0x14 + i * 4);
    }
    buf.write((s.name2 || '').slice(0, 20), off + 0x40, 'ascii');
    for (let i = 0; i < 2 && i < s.ints2.length; i++) {
      buf.writeUInt32LE(s.ints2[i] >>> 0, off + 0x54 + i * 4);
    }
    for (let i = 0; i < 16; i++) {
      const slot = s.emblem[i] || { shorts: [0, 0, 0, 0], chars: '\0\0\0' };
      const base = off + 0x5c + i * 0x0c;
      for (let k = 0; k < 4; k++) buf.writeUInt16LE((slot.shorts[k] || 0) >>> 0, base + k * 2);
      buf.write((slot.chars || '\0\0\0').slice(0, 3), base + 8, 'ascii');
    }
    for (let i = 0; i < Math.min(20, s.members.length); i++) {
      const m = s.members[i];
      const base = off + 0x120 + i * 0x30;
      try {
        buf.writeBigUInt64LE(BigInt('0x' + (m.xuidHex || '0').padStart(16, '0')), base);
      } catch {
        buf.writeBigUInt64LE(0n, base);
      }
      buf.write((m.name || '').slice(0, 37), base + 8, 'ascii');
      buf[base + 0x2c] = m.flag || 0;
    }
  }

  /** Parses a pushed 0x4e0 squad body; null when it is not a squad.
   *  Accepts the name at +0 (raw) or at +1 (status-byte convention). */
  static parseSquadBody(body: Buffer): WarSquad | null {
    if (!body || body.length < 0x4e0) return null;
    let teamName = readCString(body, 0, 20);
    if (!teamName.trim() && body.length > 1) {
      teamName = readCString(body, 1, 19);
    }
    if (!teamName.trim()) return null;
    const squad = emptySquad(teamName);
    for (let i = 0; i < 11; i++) squad.ints[i] = body.readUInt32LE(0x14 + i * 4);
    squad.name2 = readCString(body, 0x40, 20);
    for (let i = 0; i < 2; i++) squad.ints2[i] = body.readUInt32LE(0x54 + i * 4);
    for (let i = 0; i < 16; i++) {
      const base = 0x5c + i * 0x0c;
      squad.emblem[i] = {
        shorts: [0, 1, 2, 3].map((k) => body.readUInt16LE(base + k * 2)),
        chars: body.subarray(base + 8, base + 11).toString('ascii'),
      };
    }
    for (let i = 0; i < 20; i++) {
      const base = 0x120 + i * 0x30;
      const xuid = body.readBigUInt64LE(base);
      const name = readCString(body, base + 8, 37);
      const flag = body[base + 0x2c];
      if (xuid === 0n && !name) continue;
      squad.members.push({
        xuidHex: xuid.toString(16).toUpperCase().padStart(16, '0'),
        name, flag,
      });
    }
    return squad;
  }
}

// --- NestJS service wrapper ---------------------------------------------------

import { Injectable, Logger, OnModuleInit } from '@nestjs/common';

@Injectable()
export class WarStateService implements OnModuleInit {
  private readonly logger = new Logger('WAR_STATE');
  readonly state: WarState;

  constructor() {
    const file = process.env.WAR_STATE_FILE || join(process.cwd(), 'war-state.json');
    this.state = new WarState(file);
  }

  onModuleInit(): void {
    const d = this.state.data;
    this.logger.log(
      `loaded: season=${d.season.season} areas=${d.areas.length} ` +
      `squads=${Object.keys(d.squads).length} players=${Object.keys(d.players).length} ` +
      `battles=${d.battles.length} (${d.factions.map((f) => `${f.countryCode}:${f.numAreas}`).join(' ')})`);
  }

  save(): void { this.state.save(); }

  // Thin façade so services can call the war ops directly on the injected service.
  registerPlayer(p: { gamertag?: string; xuidHex?: string; faction?: string }): void {
    this.state.registerPlayer(p);
  }

  upsertSquad(body: Buffer, meta: { gamertag?: string; xuidHex?: string }) {
    return this.state.upsertSquad(body, meta);
  }

  findSquadFor(meta: { gamertag?: string; xuidHex?: string }) {
    return this.state.findSquadFor(meta);
  }

  snapshot(): unknown {
    return this.state.snapshot();
  }

  /** Replace the live state with a full WarStateData snapshot (admin import).
   *  Validates shape, applies the same forward-compat defaults load() does,
   *  recomputes derived counts, and persists to disk. */
  importState(payload: unknown): void {
    if (!payload || typeof payload !== 'object') throw new Error('body must be an object');
    const parsed = payload as Record<string, unknown>;
    if (parsed.version !== 1) throw new Error('state.version must be 1');
    if (!Array.isArray(parsed.factions)) throw new Error('state.factions must be an array');
    const data = parsed as unknown as WarStateData;
    data.sortieTargets = data.sortieTargets ?? {};
    data.processedBattles = data.processedBattles ?? {};
    data.contributions = data.contributions ?? {};
    data.warHistory = data.warHistory ?? [];
    data.botsEnabled = data.botsEnabled ?? false;
    data.rosterFillEnabled = data.rosterFillEnabled ?? false;
    this.state.data = data;
    this.state.recompute();
    this.state.save();
  }

  // Roster-fill (Phase 1) accessors for the squad server + admin controller.
  get rosterFillEnabled(): boolean {
    return this.state.data.rosterFillEnabled;
  }

  setRosterFillEnabled(on: boolean): void {
    this.state.setRosterFillEnabled(on);
  }
}
