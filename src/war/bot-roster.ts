// =============================================================================
// Chrome Hounds — Bot Roster (Phase 2 of PLAYABLE-AI-PLAN.md)
//
// Generates synthetic bot identities (XUID + gamertag + faction) for the
// 1-human + 11-bot (6v6) match setup. These are NOT real XWS players — they
// are server-side identities that the host's client treats as real players in
// the XNet session.
//
// Bot XUIDs follow the 16-hex-char format (same as WarPlayer.xuidHex).
// Bot gamertags are faction-appropriate (Tarakia/Morskoj/Sal Kar naming).
// =============================================================================

export interface BotIdentity {
  xuidHex: string;      // 16 hex chars
  gamertag: string;     // <= 15 chars
  faction: 'A' | 'B' | 'C';
  team: number;         // 0 = player's team, 1 = enemy team
  index: number;        // 0-5 within team
}

// Faction name pools (derived from presidents.ts ranges and faction themes)
const FACTION_NAMES: Record<string, string[]> = {
  A: [  // Tarakia — military, disciplined
    'TarakiaVanguard', 'IronFist_A', 'SteelHound', 'WarDog_A', 'SiegeBreaker',
    'TarakiaGuard', 'BladeRunner_A', 'CombatVet', 'FrontLine_A', 'AssaultHound',
  ],
  B: [  // Morskoj — naval, aggressive
    'MorskojRaider', 'SeaWolf_B', 'StormBringer', 'WaveCrasher', 'DeepStrike_B',
    'MorskojFleet', 'TideBreaker', 'IronWave_B', 'OceanHound', 'FrostBite_B',
  ],
  C: [  // Sal Kar — mercenary, cunning
    'SalKarShadow', 'NightBlade_C', 'GhostHound', 'SilentStrike', 'DarkOps_C',
    'SalKarRecon', 'PhantomC', 'ShadowWolf', 'StealthHound', 'ViperStrike_C',
  ],
};

// Deterministic pseudo-random (seeded) for reproducible rosters
function seededRandom(seed: number): () => number {
  let s = seed;
  return () => {
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    return s / 0x7fffffff;
  };
}

// Generate a bot XUID (16 hex chars) from seed
function generateXuid(seed: number): string {
  const rng = seededRandom(seed);
  let hex = '';
  for (let i = 0; i < 16; i++) {
    hex += Math.floor(rng() * 16).toString(16);
  }
  return hex.toUpperCase();
}

// Generate a bot roster for a 6v6 match
export function generateBotRoster(
  playerFaction: 'A' | 'B' | 'C',
  playerXuid: string,
  seed?: number,
): BotIdentity[] {
  const rng = seededRandom(seed ?? Date.now());
  const roster: BotIdentity[] = [];

  // Determine enemy faction (random alive faction different from player's)
  const factions: ('A' | 'B' | 'C')[] = ['A', 'B', 'C'];
  const enemyFactions = factions.filter((f) => f !== playerFaction);
  const enemyFaction = enemyFactions[Math.floor(rng() * enemyFactions.length)];

  // Player's team: 5 bots (indices 1-5, since player is index 0)
  for (let i = 1; i <= 5; i++) {
    const namePool = FACTION_NAMES[playerFaction];
    const nameIdx = Math.floor(rng() * namePool.length);
    const baseName = namePool[nameIdx];
    const gamertag = baseName.length <= 15
      ? baseName
      : baseName.substring(0, 15);
    roster.push({
      xuidHex: generateXuid(seed ? seed + i : Date.now() + i),
      gamertag: gamertag + (i > 1 ? i.toString() : ''),
      faction: playerFaction,
      team: 0,
      index: i,
    });
  }

  // Enemy team: 6 bots (indices 0-5)
  for (let i = 0; i <= 5; i++) {
    const namePool = FACTION_NAMES[enemyFaction];
    const nameIdx = Math.floor(rng() * namePool.length);
    const baseName = namePool[nameIdx];
    const gamertag = baseName.length <= 15
      ? baseName
      : baseName.substring(0, 15);
    roster.push({
      xuidHex: generateXuid(seed ? seed + 100 + i : Date.now() + 100 + i),
      gamertag: gamertag + (i > 0 ? (i + 1).toString() : ''),
      faction: enemyFaction,
      team: 1,
      index: i,
    });
  }

  return roster;
}

// Chat message pool for bots
export const BOT_CHAT_MESSAGES = {
  greeting: ['gl hf', 'gg', 'lets go', 'ready up'],
  kill: ['nice', 'got em', 'one down', 'rekt'],
  death: ['gg', 'nice shot', 'well played', 'revenge'],
  objective: ['pushing', 'defending', 'on point', 'covering'],
  tactical: ['watch left', 'enemy spotted', 'fall back', 'push now'],
  idle: ['...', 'anyone?', 'where are they', 'checking map'],
};

// Get a random chat message for a context
export function getBotChatMessage(context: keyof typeof BOT_CHAT_MESSAGES): string {
  const pool = BOT_CHAT_MESSAGES[context];
  return pool[Math.floor(Math.random() * pool.length)];
}

// Generate a chat schedule for a bot (when to send messages)
export function generateChatSchedule(
  botXuid: string,
  matchDurationSec: number,
): Array<{ atSec: number; context: keyof typeof BOT_CHAT_MESSAGES }> {
  const schedule: Array<{ atSec: number; context: keyof typeof BOT_CHAT_MESSAGES }> = [];
  const contexts: (keyof typeof BOT_CHAT_MESSAGES)[] = [
    'greeting', 'tactical', 'kill', 'death', 'objective', 'idle',
  ];
  // 3-6 messages per match
  const count = 3 + Math.floor(Math.random() * 4);
  for (let i = 0; i < count; i++) {
    const atSec = Math.floor(Math.random() * matchDurationSec);
    const ctx = contexts[Math.floor(Math.random() * contexts.length)];
    schedule.push({ atSec, context: ctx });
  }
  return schedule.sort((a, b) => a.atSec - b.atSec);
}