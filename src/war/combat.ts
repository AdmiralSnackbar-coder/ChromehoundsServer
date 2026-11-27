import { PARTS, Part } from '../data/parts';

// =============================================================================
// Chrome Hounds combat model (P5 — bot simulation).
//
// A "build" is one part per slot family (part_type). Because the parts catalog
// is the only quantitative data we have, a build's combat strength is the sum
// of its parts' shop prices. This is a server-side fiction: parts are never
// exposed to the client — the model only produces a winner + fight stats for
// the admin dashboard.
//
// Two entry points:
//   - resolveBattle(a, b)          — generic strength-vs-strength fight
//   - simulateFight(sideA, sideB)  — picks random faction builds, resolves
// =============================================================================

export interface Build {
  faction: string;
  partIds: string[];
  strength: number;
}

export interface FightStats {
  kills: number; // total kills landed by the winner
  damage: number; // cumulative damage dealt to the loser
  durationSec: number; // how long the fight lasted
}

export interface BattleResolution {
  winner: 'A' | 'B';
  stats: FightStats;
}

const PART_BY_ID = new Map<string, Part>(PARTS.map((p) => [p.part_id, p]));
const PART_TYPES: string[] = [...new Set(PARTS.map((p) => p.part_type))];
const PARTS_BY_FACTION_TYPE = new Map<string, Part[]>();
for (const p of PARTS) {
  const key = `${p.faction}|${p.part_type}`;
  const list = PARTS_BY_FACTION_TYPE.get(key);
  if (list) list.push(p);
  else PARTS_BY_FACTION_TYPE.set(key, [p]);
}

/** Sum of the shop prices of the given part ids (missing ids count as 0). */
export function buildStrength(partIds: string[]): number {
  let total = 0;
  for (const id of partIds) {
    const part = PART_BY_ID.get(id);
    if (part) total += part.price;
  }
  return total;
}

/**
 * A random complete build for a faction: one part per slot family (part_type).
 * Every faction covers every part_type, so a build is always full.
 */
export function randomFactionBuild(faction: string): Build {
  const partIds: string[] = [];
  let strength = 0;
  for (const type of PART_TYPES) {
    const pool = PARTS_BY_FACTION_TYPE.get(`${faction}|${type}`);
    if (!pool || !pool.length) continue;
    const pick = pool[Math.floor(Math.random() * pool.length)];
    partIds.push(pick.part_id);
    strength += pick.price;
  }
  return { faction, partIds, strength };
}

/**
 * A neutral "human pilot" baseline strength — the average price-weight of a
 * complete build across all factions. The bot's build biases the fight against
 * this constant, so a strong bot build usually wins and a weak one usually loses.
 */
export function humanBaselineStrength(): number {
  let total = 0;
  let n = 0;
  for (const part of PARTS) {
    total += part.price;
    n += 1;
  }
  const avgPart = n ? total / n : 0;
  return Math.round(avgPart * PART_TYPES.length);
}

function randInt(lo: number, hi: number): number {
  return lo + Math.floor(Math.random() * (hi - lo + 1));
}

/**
 * Resolve a fight from the two sides' strengths. The stronger side wins with a
 * probability proportional to the strength gap; a small edge never guarantees a
 * sweep, so the outcome keeps some drama. Fight stats scale with the strength
 * differential (a blowout is short and high-damage, a slugfest is long).
 */
export function resolveBattle(
  strengthA: number,
  strengthB: number,
): BattleResolution {
  const a = Math.max(1, strengthA);
  const b = Math.max(1, strengthB);
  const total = a + b;
  const pA = 0.5 + ((a - b) / total) * 0.5; // 0.5 → [0.5, ~0.95]
  const winner: 'A' | 'B' = Math.random() < pA ? 'A' : 'B';

  const winStr = winner === 'A' ? a : b;
  const loseStr = winner === 'A' ? b : a;
  const ratio = loseStr / winStr; // >1 → underdog wins (rare), <1 → clear win

  // A blowout: many kills, heavy damage, short. A close fight: fewer kills,
  // moderate damage, long.
  const closeness = Math.min(1, ratio); // 1 = evenly matched, 0 = total blowout
  const kills = randInt(1, 3) + Math.round((1 - closeness) * 6);
  const damage = Math.round(loseStr * (0.6 + closeness * 0.8));
  const durationSec = Math.round(20 + closeness * 100 + Math.random() * 20);

  return { winner, stats: { kills, damage, durationSec } };
}

/**
 * Convenience: build a random faction build for each side and resolve the fight.
 */
export function simulateFight(
  factionA: string,
  factionB: string,
): { buildA: Build; buildB: Build; result: BattleResolution } {
  const buildA = randomFactionBuild(factionA);
  const buildB = randomFactionBuild(factionB);
  const result = resolveBattle(buildA.strength, buildB.strength);
  return { buildA, buildB, result };
}
