import { Body, Controller, Get, Post, UseGuards } from '@nestjs/common';
import { WarStateService } from './war-state';
import { AdminAuthGuard } from './admin-auth.guard';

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
}
