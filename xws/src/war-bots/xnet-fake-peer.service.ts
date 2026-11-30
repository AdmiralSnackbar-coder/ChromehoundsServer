// =============================================================================
// XNet Fake Peer Service
// =============================================================================
// Xenia's NetDll_XNetConnect and XNetGetConnectStatus are STUBS (always
// return success/connected). The game builds peer XNADDRs from XWS player
// records (hostAddress, macAddress, port) via
// XLiveAPI::GetXnAddrFromSessionObject, then uses plain Winsock UDP to
// communicate.
//
// This service listens on a UDP port as the "fake peer" endpoint for all 11
// bots, receives the game's XNet protocol packets, and responds well enough
// for the host to spawn hound entities.
//
// Bot player records in XWS are given hostAddress=127.0.0.1 (loopback) so
// the host's Winsock connects to this listener.
//
// Outbound wire record format (PROTOCOL.md §7.6):
//   +0x00  8B prefix (type byte at +2: 7=normal, 0x14=segmented, 0x13=short)
//   +0x08  u64 destination (peer ID / session key)
//   +0x10  u32 message ID
//   +0x14  u16 payload size
//   +0x16  u16 flags / sequence
//   +0x18  payload
//
// The send queue (game side) is at 0x822c1a00 with per-channel linked lists.
// =============================================================================

import { Injectable, Logger, OnModuleInit, OnModuleDestroy } from '@nestjs/common';
import * as dgram from 'dgram';

export interface XNetPacket {
  prefix: Buffer;      // 8 bytes
  destination: bigint; // u64
  messageId: number;   // u32
  payloadSize: number; // u16
  flags: number;       // u16
  payload: Buffer;
}

export interface BotPeerInfo {
  xuid: string;
  gamertag: string;
  macAddress: string;
}

@Injectable()
export class XNetFakePeerService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('XNET_FAKE_PEER');
  private server?: dgram.Socket;
  private readonly port = Number(process.env.XNET_PEER_PORT || 12000);
  private readonly enabled = process.env.XNET_PEER_ENABLED !== 'false';
  private bots: Map<string, BotPeerInfo> = new Map();
  private hostAddress = '127.0.0.1'; // the host connects to us
  private packetCount = 0;
  private messageIds = new Map<number, number>(); // msgID -> count

  onModuleInit(): void {
    if (!this.enabled) {
      this.logger.log('disabled (XNET_PEER_ENABLED=false)');
      return;
    }
    this.server = dgram.createSocket('udp4');

    this.server.on('message', (msg: Buffer, rinfo: dgram.RemoteInfo) => {
      this.handlePacket(msg, rinfo);
    });

    this.server.on('error', (err: Error) => {
      this.logger.error(`error: ${err.message}`);
    });

    this.server.on('listening', () => {
      const addr = this.server!.address();
      this.logger.log(`XNet fake peer listening on ${addr.address}:${addr.port}`);
    });

    this.server.bind(this.port);
  }

  onModuleDestroy(): void {
    if (this.server) this.server.close();
  }

  /** Register a bot that this fake peer will represent. */
  registerBot(bot: BotPeerInfo): void {
    this.bots.set(bot.xuid, bot);
    this.logger.log(`registered bot ${bot.gamertag} (${bot.xuid})`);
  }

  /** Parse a received packet into the wire record format. */
  private parsePacket(msg: Buffer): XNetPacket | null {
    // Minimum: 8B prefix + 8B dest + 4B msgID + 2B size + 2B flags = 24B
    if (msg.length < 24) return null;

    const prefix = msg.subarray(0, 8);
    const destination = msg.readBigUInt64BE(8);
    const messageId = msg.readUInt32BE(16);
    const payloadSize = msg.readUInt16BE(20);
    const flags = msg.readUInt16BE(22);
    const payload = msg.subarray(24, 24 + payloadSize);

    return { prefix, destination, messageId, payloadSize, flags, payload };
  }

  /** Handle a received game packet. */
  private handlePacket(msg: Buffer, rinfo: dgram.RemoteInfo): void {
    this.packetCount++;
    const packet = this.parsePacket(msg);
    if (!packet) {
      this.logger.debug(
        `raw packet #${this.packetCount}: ${msg.length}B from ${rinfo.address}:${rinfo.port}`);
      return;
    }

    const type = packet.prefix[2];
    const count = (this.messageIds.get(packet.messageId) ?? 0) + 1;
    this.messageIds.set(packet.messageId, count);

    if (this.packetCount <= 20 || this.packetCount % 100 === 0) {
      this.logger.log(
        `packet #${this.packetCount}: type=${type} msgID=0x${packet.messageId.toString(16)} ` +
        `size=${packet.payloadSize} flags=0x${packet.flags.toString(16)} ` +
        `dest=0x${packet.destination.toString(16)} from ${rinfo.address}:${rinfo.port}`);
    }

    // TODO: Respond with appropriate packets to make the game spawn hounds
    // for this peer. The exact response protocol needs to be determined by
    // observing what the game expects.
  }

  /** Build a wire-record packet. */
  private buildPacket(
    destination: bigint,
    messageId: number,
    payload: Buffer,
    flags: number = 0,
  ): Buffer {
    const buf = Buffer.alloc(24 + payload.length);
    // prefix: type byte at +2 = 7 (normal)
    buf[0] = 0;
    buf[1] = 0;
    buf[2] = 7;
    buf[3] = 0;
    buf.writeBigUInt64BE(0n, 4); // prefix high half
    buf.writeBigUInt64BE(destination, 8);
    buf.writeUInt32BE(messageId, 16);
    buf.writeUInt16BE(payload.length, 20);
    buf.writeUInt16BE(flags, 22);
    payload.copy(buf, 24);
    return buf;
  }

  /** Send a packet to the game host. */
  private sendPacket(packet: Buffer, hostPort: number): void {
    if (!this.server) return;
    this.server.send(packet, hostPort, this.hostAddress, (err) => {
      if (err) {
        this.logger.error(`send failed: ${err.message}`);
      }
    });
  }

  /** Get status for monitoring. */
  getStatus(): Record<string, unknown> {
    return {
      ok: true,
      enabled: this.enabled,
      port: this.port,
      packetsReceived: this.packetCount,
      botsRegistered: this.bots.size,
      messageIds: Object.fromEntries(
        [...this.messageIds.entries()].map(([k, v]) => [
          `0x${k.toString(16)}`, v,
        ]),
      ),
    };
  }
}