import {
  generateBotRoster,
  getBotChatMessage,
  generateChatSchedule,
  BOT_CHAT_MESSAGES,
} from './bot-roster';

describe('bot-roster', () => {
  describe('generateBotRoster', () => {
    it('generates 11 bots for a 6v6 match', () => {
      const roster = generateBotRoster('A', '0000000000000001', 42);
      expect(roster).toHaveLength(11);
    });

    it('has 5 bots on player side (team 0) and 6 on enemy side (team 1)', () => {
      const roster = generateBotRoster('A', '0000000000000001', 42);
      expect(roster.filter((b) => b.team === 0)).toHaveLength(5);
      expect(roster.filter((b) => b.team === 1)).toHaveLength(6);
    });

    it('player-side bots share the player faction', () => {
      const roster = generateBotRoster('B', '0000000000000001', 42);
      const playerSide = roster.filter((b) => b.team === 0);
      for (const bot of playerSide) {
        expect(bot.faction).toBe('B');
      }
    });

    it('enemy-side bots are a different faction from the player', () => {
      const roster = generateBotRoster('A', '0000000000000001', 42);
      const enemySide = roster.filter((b) => b.team === 1);
      for (const bot of enemySide) {
        expect(bot.faction).not.toBe('A');
      }
    });

    it('all XUIDs are 16 hex chars', () => {
      const roster = generateBotRoster('C', '0000000000000001', 42);
      for (const bot of roster) {
        expect(bot.xuidHex).toMatch(/^[0-9A-F]{16}$/);
      }
    });

    it('all XUIDs are unique', () => {
      const roster = generateBotRoster('A', '0000000000000001', 42);
      const xuids = roster.map((b) => b.xuidHex);
      expect(new Set(xuids).size).toBe(xuids.length);
    });

    it('all gamertags are <= 15 chars', () => {
      const roster = generateBotRoster('A', '0000000000000001', 42);
      for (const bot of roster) {
        expect(bot.gamertag.length).toBeLessThanOrEqual(15);
      }
    });

    it('all gamertags are non-empty', () => {
      const roster = generateBotRoster('A', '0000000000000001', 42);
      for (const bot of roster) {
        expect(bot.gamertag.length).toBeGreaterThan(0);
      }
    });

    it('player-side indices are 1-5', () => {
      const roster = generateBotRoster('A', '0000000000000001', 42);
      const playerSide = roster.filter((b) => b.team === 0);
      const indices = playerSide.map((b) => b.index).sort();
      expect(indices).toEqual([1, 2, 3, 4, 5]);
    });

    it('enemy-side indices are 0-5', () => {
      const roster = generateBotRoster('A', '0000000000000001', 42);
      const enemySide = roster.filter((b) => b.team === 1);
      const indices = enemySide.map((b) => b.index).sort();
      expect(indices).toEqual([0, 1, 2, 3, 4, 5]);
    });

    it('is deterministic with the same seed', () => {
      const a = generateBotRoster('A', '0000000000000001', 42);
      const b = generateBotRoster('A', '0000000000000001', 42);
      expect(a.map((x) => x.xuidHex)).toEqual(b.map((x) => x.xuidHex));
      expect(a.map((x) => x.gamertag)).toEqual(b.map((x) => x.gamertag));
    });

    it('produces different rosters with different seeds', () => {
      const a = generateBotRoster('A', '0000000000000001', 42);
      const b = generateBotRoster('A', '0000000000000001', 99);
      // At least one gamertag should differ
      const namesA = a.map((x) => x.gamertag).join(',');
      const namesB = b.map((x) => x.gamertag).join(',');
      expect(namesA).not.toBe(namesB);
    });

    it('works for all three factions', () => {
      for (const f of ['A', 'B', 'C'] as const) {
        const roster = generateBotRoster(f, '0000000000000001', 42);
        expect(roster).toHaveLength(11);
      }
    });
  });

  describe('BOT_CHAT_MESSAGES', () => {
    it('has all expected contexts', () => {
      const contexts = ['greeting', 'kill', 'death', 'objective', 'tactical', 'idle'];
      for (const ctx of contexts) {
        expect(BOT_CHAT_MESSAGES).toHaveProperty(ctx);
        expect(BOT_CHAT_MESSAGES[ctx as keyof typeof BOT_CHAT_MESSAGES].length).toBeGreaterThan(0);
      }
    });
  });

  describe('getBotChatMessage', () => {
    it('returns a string from the correct pool', () => {
      const msg = getBotChatMessage('kill');
      expect(BOT_CHAT_MESSAGES.kill).toContain(msg);
    });

    it('returns different messages on repeated calls (randomness)', () => {
      const msgs = new Set<string>();
      for (let i = 0; i < 20; i++) {
        msgs.add(getBotChatMessage('greeting'));
      }
      // With 4 options and 20 draws, should see at least 2 different
      expect(msgs.size).toBeGreaterThanOrEqual(2);
    });
  });

  describe('generateChatSchedule', () => {
    it('returns 3-6 scheduled messages', () => {
      const schedule = generateChatSchedule('0000000000000001', 300);
      expect(schedule.length).toBeGreaterThanOrEqual(3);
      expect(schedule.length).toBeLessThanOrEqual(6);
    });

    it('all messages are within match duration', () => {
      const schedule = generateChatSchedule('0000000000000001', 300);
      for (const entry of schedule) {
        expect(entry.atSec).toBeGreaterThanOrEqual(0);
        expect(entry.atSec).toBeLessThan(300);
      }
    });

    it('is sorted by time', () => {
      const schedule = generateChatSchedule('0000000000000001', 300);
      for (let i = 1; i < schedule.length; i++) {
        expect(schedule[i].atSec).toBeGreaterThanOrEqual(schedule[i - 1].atSec);
      }
    });

    it('each entry has a valid context', () => {
      const schedule = generateChatSchedule('0000000000000001', 300);
      const validContexts = Object.keys(BOT_CHAT_MESSAGES);
      for (const entry of schedule) {
        expect(validContexts).toContain(entry.context);
      }
    });
  });
});