import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { WarStateService } from './war-state';

// =============================================================================
// Autonomous bot-vs-bot battle scheduler (P5).
//
// Every WAR_BOTS_INTERVAL_MINUTES the war engine fights a random bot-vs-bot
// battle on a random area (WarState.autoBotBattle) and advances the economy by
// one tick. This keeps map control drifting between factions even when no real
// player is in a session — the bots are the war's ambient activity.
//
// No-op while bots are disabled (the dashboard toggle / POST /war/bots). One
// cycle runs immediately on start so the first battle doesn't wait a full
// interval. Enable is the default (botsEnabled defaults true in WarState).
//
// Tunables:
//   WAR_BOTS_INTERVAL_MINUTES (5) — cycle period
//   WAR_BOTS_DELTA              (1000) — base garrison delta per battle
// =============================================================================

@Injectable()
export class WarBotsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('WAR_BOTS');
  private timer?: NodeJS.Timeout;

  private readonly intervalMs =
    Math.max(1, Number(process.env.WAR_BOTS_INTERVAL_MINUTES) || 5) * 60000;

  constructor(private readonly war: WarStateService) {}

  onModuleInit(): void {
    this.logger.log(
      `scheduler started — interval=${this.intervalMs / 60000}min ` +
      `delta=${process.env.WAR_BOTS_DELTA || 1000}`);
    this.timer = setInterval(() => void this.cycle(), this.intervalMs);
    if (this.war.state.data.botsEnabled) void this.cycle();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  private async cycle(): Promise<void> {
    if (!this.war.state.data.botsEnabled) return;
    try {
      const record = this.war.state.autoBotBattle();
      this.war.state.tick(1);
      if (!record) {
        this.logger.warn('auto battle skipped — bots off or <2 factions alive');
        return;
      }
      const bs = record.buildStrength;
      this.logger.log(
        `auto battle: area=${record.areaId} winner=${record.winner} ` +
        `delta=${record.delta}${record.flipped ? ' FLIPPED' : ''} ` +
        `build=${bs ? `${bs.real} vs ${bs.bot}` : 'n/a'} ` +
        `kills=${record.kills} dmg=${record.damage} ${record.durationSec}s`);
    } catch (err) {
      this.logger.error(`auto battle cycle failed: ${(err as Error).message}`);
    }
  }
}
