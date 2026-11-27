import { WarMember, WarSquad } from './war-state';

// Phase 1 "roster-fill": display-only squad filler.
//
// The client renders each team roster from the squad record it receives
// (own-team: the 0x20 READ reply body; opposing-team: a 0x7001 wire-record).
// The squad body carries up to 20 member slots. We fill the first `count`
// slots with stable, non-zero-XUID bots so both rosters show a full squad.
//
// Scope limit: this only populates the roster DISPLAY. It does not spawn
// entities, drive the AI, or feed the combat model. Playable bots are a
// separate phase.

/** Uniform team size across all 73 maps. */
export const TEAM_SIZE = 6;

/**
 * Fixed, deterministic bot pool. XUIDs use a high `80...` prefix so they can
 * never collide with a real player's XUID, and are stable across queries so
 * a given slot always shows the same bot. Names are short (<=37 chars, C37).
 */
export const BOT_POOL: WarMember[] = [
  { xuidHex: '8000000000000001', name: 'Neroimus I', flag: 0 },
  { xuidHex: '8000000000000002', name: 'Neroimus II', flag: 0 },
  { xuidHex: '8000000000000003', name: 'Neroimus III', flag: 0 },
  { xuidHex: '8000000000000004', name: 'Neroimus IV', flag: 0 },
  { xuidHex: '8000000000000005', name: 'Neroimus V', flag: 0 },
  { xuidHex: '8000000000000006', name: 'Neroimus VI', flag: 0 },
];

/**
 * Returns the first `count` bots from the pool (clamped to 0..TEAM_SIZE).
 * Deterministic — the same count always yields the same members in order.
 */
export function pickBots(count: number): WarMember[] {
  const n = Math.max(0, Math.min(TEAM_SIZE, count | 0));
  return BOT_POOL.slice(0, n).map((b) => ({ xuidHex: b.xuidHex, name: b.name, flag: b.flag }));
}

/**
 * Topping-up filler: preserves any existing (real) members and appends bots
 * until the roster reaches `TEAM_SIZE`. This is what the OWN team needs —
 * the caller's real squadmates stay, and the remaining slots are filled with
 * named bots so the roster display shows a full 6. For the OPPOSING side
 * (no real members) this yields exactly 6 bots.
 *
 * An optional `count` caps the total roster size (clamped to 0..TEAM_SIZE)
 * instead of filling to TEAM_SIZE. Returns the mutated squad for chaining.
 */
export function fillSquadWithBots(squad: WarSquad, count?: number): WarSquad {
  const target = count === undefined ? TEAM_SIZE : Math.max(0, Math.min(TEAM_SIZE, count | 0));
  const needed = Math.max(0, target - squad.members.length);
  for (const bot of pickBots(needed)) {
    squad.members.push(bot);
  }
  return squad;
}

/** Number of bots needed to fill a side given how many real players are on it. */
export function botsForSide(realPlayers: number): number {
  return Math.max(0, TEAM_SIZE - (realPlayers | 0));
}
