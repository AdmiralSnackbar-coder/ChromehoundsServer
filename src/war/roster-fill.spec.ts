import { TEAM_SIZE, BOT_POOL, pickBots, fillSquadWithBots, botsForSide } from './roster-fill';
import { WarSquad } from './war-state';

function makeSquad(existing: number): WarSquad {
  const members = Array.from({ length: existing }, (_, i) => ({
    xuidHex: `aaaaaaaaaaaaaa${String(i).padStart(2, '0')}`,
    name: `real${i}`,
    flag: 0,
  }));
  return {
    teamName: 'Test',
    ints: new Array(11).fill(0),
    name2: '',
    ints2: [0, 0],
    emblem: new Array(16).fill(null).map(() => ({ shorts: [0, 0, 0, 0], chars: '' })),
    members,
  };
}

describe('roster-fill', () => {
  describe('TEAM_SIZE', () => {
    it('is 6', () => {
      expect(TEAM_SIZE).toBe(6);
    });
  });

  describe('BOT_POOL', () => {
    it('has exactly 6 entries', () => {
      expect(BOT_POOL).toHaveLength(6);
    });

    it('all XUIDs use the 8000 prefix', () => {
      for (const bot of BOT_POOL) {
        expect(bot.xuidHex).toMatch(/^80/);
        expect(bot.xuidHex).toHaveLength(16);
      }
    });

    it('has unique names', () => {
      const names = BOT_POOL.map((b) => b.name);
      expect(new Set(names).size).toBe(6);
    });
  });

  describe('pickBots', () => {
    it('returns [] for count 0', () => {
      expect(pickBots(0)).toEqual([]);
    });

    it('returns [] for negative count', () => {
      expect(pickBots(-5)).toEqual([]);
    });

    it('returns 6 bots for count 6', () => {
      expect(pickBots(6)).toHaveLength(6);
    });

    it('clamps to TEAM_SIZE for count > 6', () => {
      expect(pickBots(99)).toHaveLength(6);
      expect(pickBots(7)).toHaveLength(6);
    });

    it('returns a copy (not a reference to BOT_POOL)', () => {
      const result = pickBots(3);
      result[0].name = 'mutated';
      expect(BOT_POOL[0].name).toBe('Neroimus I');
    });

    it('is deterministic — same count yields same order', () => {
      const a = pickBots(4);
      const b = pickBots(4);
      expect(a.map((x) => x.xuidHex)).toEqual(b.map((x) => x.xuidHex));
    });
  });

  describe('fillSquadWithBots', () => {
    it('fills empty squad to TEAM_SIZE', () => {
      const squad = makeSquad(0);
      fillSquadWithBots(squad);
      expect(squad.members).toHaveLength(TEAM_SIZE);
    });

    it('preserves existing members and appends bots', () => {
      const squad = makeSquad(3);
      const before = squad.members.map((m) => m.xuidHex);
      fillSquadWithBots(squad);
      expect(squad.members).toHaveLength(6);
      expect(squad.members.slice(0, 3).map((m) => m.xuidHex)).toEqual(before);
      expect(squad.members[3].xuidHex).toMatch(/^80/);
    });

    it('does not mutate when already at or above TEAM_SIZE', () => {
      const squad = makeSquad(6);
      fillSquadWithBots(squad);
      expect(squad.members).toHaveLength(6);
      expect(squad.members.every((m) => !m.xuidHex.startsWith('80'))).toBe(true);
    });

    it('does not exceed TEAM_SIZE when squad has 20 members', () => {
      const squad = makeSquad(20);
      fillSquadWithBots(squad);
      expect(squad.members).toHaveLength(20);
    });

    it('respects explicit count', () => {
      const squad = makeSquad(0);
      fillSquadWithBots(squad, 3);
      expect(squad.members).toHaveLength(3);
    });

    it('clamps explicit count to TEAM_SIZE', () => {
      const squad = makeSquad(0);
      fillSquadWithBots(squad, 99);
      expect(squad.members).toHaveLength(TEAM_SIZE);
    });

    it('clamps explicit count 0 to 0', () => {
      const squad = makeSquad(0);
      fillSquadWithBots(squad, 0);
      expect(squad.members).toHaveLength(0);
    });

    it('returns the same squad reference for chaining', () => {
      const squad = makeSquad(0);
      expect(fillSquadWithBots(squad)).toBe(squad);
    });
  });

  describe('botsForSide', () => {
    it('returns 6 for 0 real players', () => {
      expect(botsForSide(0)).toBe(6);
    });

    it('returns 3 for 3 real players', () => {
      expect(botsForSide(3)).toBe(3);
    });

    it('returns 0 for 6 real players', () => {
      expect(botsForSide(6)).toBe(0);
    });

    it('returns 0 for more than 6 real players', () => {
      expect(botsForSide(10)).toBe(0);
    });

    it('handles negative by treating as 6 - n', () => {
      // 6 - (-1) = 7; the function does not guard against invalid input
      expect(botsForSide(-1)).toBe(7);
    });
  });
});
