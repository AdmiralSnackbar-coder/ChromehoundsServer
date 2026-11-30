import { Body, Controller, Get, Post, UseGuards } from '@nestjs/common';
import { join } from 'path';
import { WarStateService } from './war-state';
import { AdminAuthGuard } from './admin-auth.guard';
import {
  generateBotRoster,
  getBotChatMessage,
  generateChatSchedule,
  BotIdentity,
} from './bot-roster';

// Admin/ops API on the existing HTTP listener (:5000) — drives and verifies
// the war dynamics without a game client (WAR-BACKEND.md §7 test harness).
// Auth: set WAR_ADMIN_KEY to require the `x-admin-key` header (dev mode is
// open + warned when unset).
@Controller('war')
@UseGuards(AdminAuthGuard)
export class WarAdminController {
  constructor(private readonly war: WarStateService) {}

  @Get()
  state(): unknown {
    return this.war.state.snapshot();
  }

  @Post('battle')
  battle(@Body() dto: { areaId: number; winner: string; delta?: number; note?: string }) {
    const record = this.war.state.applyBattle(
      Number(dto.areaId),
      (dto.winner || 'A').toUpperCase() as 'A' | 'B' | 'C',
      Number(dto.delta) || 1000,
      dto.note,
    );
    return { ok: true, record, factions: this.war.state.data.factions };
  }

  @Post('tick')
  tick(@Body() dto: { times?: number }) {
    this.war.state.tick(Number(dto?.times) || 1);
    return { ok: true, factions: this.war.state.data.factions };
  }

  @Post('reset')
  reset() {
    this.war.state.reset();
    return { ok: true, state: this.war.state.snapshot() };
  }

  /** WAR-BACKEND.md §5: war-side sortie target for a player or squad. */
  @Post('sortie')
  sortie(@Body() dto: { key?: string; gamertag?: string; squad?: string; areaId: number }) {
    const areaId = Number(dto.areaId);
    const key = dto.squad
      ? `SQUAD:${String(dto.squad).trim().toUpperCase()}`
      : String(dto.key || dto.gamertag || '').trim();
    this.war.state.setSortieTarget(key, areaId);
    return { ok: true, key, areaId };
  }

  /** P4: ends the current season (winner = most areas unless explicit). */
  @Post('season/roll')
  rollSeason(@Body() dto: { winner?: string }) {
    const winner = dto?.winner
      ? (String(dto.winner).toUpperCase() as 'A' | 'B' | 'C')
      : undefined;
    const record = this.war.state.rollSeason(winner);
    return { ok: true, record, season: this.war.state.data.season };
  }

  /** P4: sets the NeroStatus maintenance window the lobby dialogs render. */
  @Post('maintenance')
  maintenance(@Body() dto: { hoursFromNow?: number; durationHours?: number; start?: string; end?: string }) {
    let start: Date | null = null;
    let end: Date | null = null;
    if (dto.start && dto.end) {
      start = new Date(dto.start);
      end = new Date(dto.end);
    } else {
      const from = Number(dto.hoursFromNow ?? 1);
      const dur = Number(dto.durationHours ?? 2);
      start = new Date(Date.now() + from * 3600 * 1000);
      end = new Date(start.getTime() + dur * 3600 * 1000);
    }
    this.war.state.setMaintenance(start, end);
    return { ok: true, start: start?.toISOString(), end: end?.toISOString() };
  }

  /** P5: toggle bot-fill for single-team (AI-missing) sessions. */
  @Post('bots')
  bots(@Body() dto: { enabled: boolean }) {
    this.war.state.setBotsEnabled(Boolean(dto?.enabled));
    return { ok: true, botsEnabled: this.war.state.data.botsEnabled };
  }

  /** Phase 1: toggle roster-fill (full 6-bot roster display on both sides). */
  @Post('roster-fill')
  rosterFill(@Body() dto: { enabled: boolean }) {
    this.war.state.setRosterFillEnabled(Boolean(dto?.enabled));
    return { ok: true, rosterFillEnabled: this.war.state.data.rosterFillEnabled };
  }

  /** Register a bot roster in the war state (for contribution tracking). */
  @Post('bots/register')
  botsRegister(@Body() dto: { roster: Array<{ gamertag: string; xuidHex: string; faction: string }> }) {
    if (!dto?.roster || !Array.isArray(dto.roster)) {
      return { ok: false, error: 'roster array required' };
    }
    const count = this.war.state.registerBotRoster(dto.roster);
    return { ok: true, registered: count };
  }

  /** Generate + register a bot roster in one step. */
  @Post('bots/generate-and-register')
  botsGenerateAndRegister(@Body() dto: { playerFaction: string; playerXuid: string; seed?: number }) {
    const faction = (dto.playerFaction || 'A').toUpperCase() as 'A' | 'B' | 'C';
    if (!['A', 'B', 'C'].includes(faction)) {
      return { ok: false, error: 'invalid faction (A/B/C)' };
    }
    const roster = generateBotRoster(faction, dto.playerXuid || '0000000000000000', dto.seed);
    const count = this.war.state.registerBotRoster(roster);
    this.botRoster = roster;
    this.botChatSchedules.clear();
    for (const bot of roster) {
      this.botChatSchedules.set(bot.xuidHex, generateChatSchedule(bot.xuidHex, 300));
    }
    return {
      ok: true,
      generated: roster.length,
      registered: count,
      playerSide: roster.filter((b) => b.team === 0).length,
      enemySide: roster.filter((b) => b.team === 1).length,
      roster,
    };
  }

  // ---- Playable AI bot roster (Phase 2 of PLAYABLE-AI-PLAN.md) ----

  private botRoster: BotIdentity[] | null = null;
  private botChatSchedules: Map<string, ReturnType<typeof generateChatSchedule>> = new Map();

  /** Generate a bot roster for a 6v6 match. */
  @Post('bots/roster')
  botsRoster(@Body() dto: { playerFaction: string; playerXuid: string; seed?: number }) {
    const faction = (dto.playerFaction || 'A').toUpperCase() as 'A' | 'B' | 'C';
    if (!['A', 'B', 'C'].includes(faction)) {
      return { ok: false, error: 'invalid faction (A/B/C)' };
    }
    const roster = generateBotRoster(faction, dto.playerXuid || '0000000000000000', dto.seed);
    this.botRoster = roster;
    // Generate chat schedules for each bot (5-min match default)
    this.botChatSchedules.clear();
    for (const bot of roster) {
      this.botChatSchedules.set(bot.xuidHex, generateChatSchedule(bot.xuidHex, 300));
    }
    return {
      ok: true,
      count: roster.length,
      playerSide: roster.filter((b) => b.team === 0).length,
      enemySide: roster.filter((b) => b.team === 1).length,
      roster,
    };
  }

  /** Get the current bot roster. */
  @Get('bots/roster')
  getBotsRoster() {
    if (!this.botRoster) {
      return { ok: false, error: 'no roster generated (POST /war/bots/roster first)' };
    }
    return {
      ok: true,
      count: this.botRoster.length,
      playerSide: this.botRoster.filter((b) => b.team === 0).length,
      enemySide: this.botRoster.filter((b) => b.team === 1).length,
      roster: this.botRoster,
    };
  }

  /** Get bot roster status. */
  @Get('bots/status')
  botsStatus() {
    return {
      ok: true,
      hasRoster: this.botRoster !== null,
      botCount: this.botRoster?.length ?? 0,
      chatSchedules: this.botChatSchedules.size,
    };
  }

  /** Get a chat message for a given context. */
  @Post('bots/chat')
  botsChat(@Body() dto: { context?: string }) {
    const ctx = (dto?.context || 'idle') as keyof typeof import('./bot-roster').BOT_CHAT_MESSAGES;
    const valid = ['greeting', 'kill', 'death', 'objective', 'tactical', 'idle'];
    if (!valid.includes(ctx)) {
      return { ok: false, error: 'invalid context', valid };
    }
    return { ok: true, context: ctx, message: getBotChatMessage(ctx) };
  }

  /** Get pending chat messages for a given match time. */
  @Post('bots/chat/pending')
  botsChatPending(@Body() dto: { matchTimeSec: number }) {
    const time = Number(dto?.matchTimeSec) || 0;
    const pending: Array<{ xuid: string; gamertag: string; message: string; context: string }> = [];
    if (this.botRoster) {
      for (const bot of this.botRoster) {
        const schedule = this.botChatSchedules.get(bot.xuidHex);
        if (!schedule) continue;
        for (const entry of schedule) {
          if (entry.atSec <= time && entry.atSec > time - 2) {
            pending.push({
              xuid: bot.xuidHex,
              gamertag: bot.gamertag,
              message: getBotChatMessage(entry.context),
              context: entry.context,
            });
          }
        }
      }
    }
    return { ok: true, matchTimeSec: time, pending };
  }

  /** Clear the bot roster. */
  @Post('bots/clear')
  botsClear() {
    this.botRoster = null;
    this.botChatSchedules.clear();
    return { ok: true };
  }

  /** P4: NeroStatus byte 63 — 0 = up, 1 = down. */
  @Post('down')
  down(@Body() dto: { down: number }) {
    this.war.state.setServerDown(Number(dto?.down) ? 1 : 0);
    return { ok: true, serverDown: this.war.state.data.season.serverDown };
  }

  /**
   * War re-entry fix (session-11 finding): the game's saved online
   * profile is a "war-session-in-progress" state — re-entering the war
   * with it present makes the title try to RESUME a dead session and hang
   * at "connecting to the server" (services/status reads complete, the
   * world read never fires). Clearing the profile restores the fresh-entry
   * path (profile GET -> 204 -> parts upload -> world read).
   *
    * Paths: XWS_XSTORAGE_ROOT (default: the vendored xws/src/xstorage in
    * this repo) locates the backend files. Set local=true AND
    * CLIENT_XSTORAGE_ROOT (your xenia netplay install's xstorage folder)
    * to also clear the client-local copies.
    */
  @Post('clear-profile')
  clearProfile(@Body() dto: { local?: boolean }) {
    const { unlinkSync, existsSync } = require('fs');
    const path = require('path');
    const xwsRoot = process.env.XWS_XSTORAGE_ROOT
      ? path.resolve(process.env.XWS_XSTORAGE_ROOT)
      : path.resolve(process.cwd(), 'xws', 'src', 'xstorage');
    const userDir = path.join(xwsRoot, 'user', '0000000000000000', 'title', '534507D4');
    const clientRoot = process.env.CLIENT_XSTORAGE_ROOT
      ? path.resolve(process.env.CLIENT_XSTORAGE_ROOT)
      : null;
    const files = ['CH_OnlineProfile.bin', 'CH_OnlinePartsData.bin'];
    const cleared: string[] = [];
    for (const f of files) {
      const p = path.join(userDir, f);
      if (existsSync(p)) {
        unlinkSync(p);
        cleared.push(`backend:${f}`);
      }
      if (dto?.local && clientRoot) {
        const lp = path.join(clientRoot, 'user', '0000000000000000', 'title', '534507D4', f);
        if (existsSync(lp)) {
          unlinkSync(lp);
          cleared.push(`local:${f}`);
        }
      }
    }
    return {
      ok: true,
      cleared,
      xstorageRoot: userDir,
      hint:
        cleared.length === 0
          ? 'no saved profile files found — set XWS_XSTORAGE_ROOT (and CLIENT_XSTORAGE_ROOT with local:true) if your install lives elsewhere'
          : undefined,
    };
  }

  /** Replace the live war state with a full snapshot (admin import/restore). */
  @Post('import')
  importState(@Body() body: { state?: unknown }) {
    const state = body && body.state !== undefined ? body.state : body;
    this.war.importState(state);
    return { ok: true, state: this.war.state.snapshot() };
  }

  /** Server info for the admin dashboard. */
  @Get('info')
  info() {
    return {
      stateFile: process.env.WAR_STATE_FILE || join(process.cwd(), 'war-state.json'),
      season: this.war.state.data.season.season,
      authMode: process.env.WAR_ADMIN_KEY ? 'key' : 'open',
      uptimeSec: Math.round(process.uptime()),
      nodeVersion: process.version,
      platform: process.platform,
    };
  }
}
