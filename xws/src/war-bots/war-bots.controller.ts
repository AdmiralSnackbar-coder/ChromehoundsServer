import { Body, Controller, Get, Post, Param } from '@nestjs/common';
import { WarBotFillService } from './war-bots.service';
import { XNetFakePeerService } from './xnet-fake-peer.service';

@Controller('war-bots')
export class WarBotsController {
  constructor(
    private readonly bots: WarBotFillService,
    private readonly fakePeer: XNetFakePeerService,
  ) {}

  @Get('status')
  status() {
    return {
      ok: true,
      enabled: process.env.WAR_BOT_FILL_ENABLED !== 'false',
      pollMs: Number(process.env.WAR_BOT_FILL_POLL_MS || 5000),
      xnetPeer: this.fakePeer.getStatus(),
    };
  }

  @Post('preview')
  preview(@Body() dto?: { seed?: number }) {
    return { ok: true, bots: this.bots.generateBots(dto?.seed || 0) };
  }

  @Post('fill/:sessionId')
  fill(@Param('sessionId') sessionId: string, @Body() dto?: { seed?: number }) {
    return this.bots.fillSession(sessionId, dto?.seed || 0)
      .then((filled) => ({ ok: true, filled, sessionId }));
  }

  @Post('clear/:sessionId')
  clear(@Param('sessionId') sessionId: string) {
    return this.bots.clearSession(sessionId)
      .then((cleared) => ({ ok: true, cleared, sessionId }));
  }
}