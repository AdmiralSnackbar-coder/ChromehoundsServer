import {
  HttpException,
  NotFoundException,
  PayloadTooLargeException,
} from '@nestjs/common/exceptions';
import path from 'path';
import { HttpStatus } from '@nestjs/common/enums/http-status.enum';
import { stat } from 'fs/promises';
import { ICommandHandler, CommandHandler } from '@nestjs/cqrs';
import { existsSync, readFileSync } from 'fs';
import { ConsoleLogger } from '@nestjs/common';
import { XStorageDownloadCommand } from '../commands/XStorageDownloadCommand';

@CommandHandler(XStorageDownloadCommand)
export class XStorageDownloadCommandHandler implements ICommandHandler<XStorageDownloadCommand> {
  constructor(private readonly logger: ConsoleLogger) {}

  async execute(command: XStorageDownloadCommand): Promise<boolean> {
    const started_at = Date.now();

    this.logger.log(
      `[XStorageDownload] START ${command.path} buffer_size_limit:${command.buffer_size_limit}`,
    );

    const dir_path = path.parse(command.path);

    if (!existsSync(command.path)) {
      this.logger.error(
        `[XStorageDownload] File not found: ${command.path}`,
      );
      throw new HttpException('No Content', HttpStatus.NO_CONTENT);
    }

    const stats = await stat(command.path);

    if (!stats.isFile()) {
      throw new NotFoundException(`File at ${command.path} not found.`);
    }

    if (stats.size > command.buffer_size_limit) {
      throw new PayloadTooLargeException(
        `${dir_path.name} of size ${stats.size}b exceeds maximum size of ${command.buffer_size_limit}b.`,
      );
    }

    this.logger.log(
      `[XStorageDownload] ${command.path} found on disk: size=${stats.size}b birthtimeMs=${stats.birthtimeMs} isFile=true`,
    );

    command.response.set('Content-Creation-Time', stats.birthtimeMs.toString());
    command.response.set('Content-Length', stats.size.toString());

    // Read from disk
    let buffer = readFileSync(command.path);

    if (command.path.includes('CH_OnlineProfile')) {
      // Re-entry fix: byte 0x10F (271) flags "inside a war session". When it
      // is 0x02 the client tries to resume the (already dead) war session and
      // stalls with "The Chromehounds server is currently unavailable". Reset
      // it to 0x01 (fresh entry) so the client takes the fresh-load path,
      // which preserves the rest of the profile (character, loadout, etc).
      if (buffer.length > 271 && buffer[271] === 0x02) {
        this.logger.log(
          `[XStorageDownload] CH_OnlineProfile: resetting war-session flag byte[271] 0x02 -> 0x01`,
        );
        buffer[271] = 0x01;
      }

      // Recompute CRC32 of data[8:] and store as big-endian in the first 4
      // bytes. The game validates this checksum, and we may have just altered
      // byte 271 above, so it must be recalculated after the change.
      const crc = require('zlib').crc32(buffer.subarray(8));
      buffer.writeUInt32BE(crc, 0);
    }

    // Serve from buffer
    this.logger.log(
      `[XStorageDownload] serving ${command.path} bytes=${buffer.length} contentLength=${stats.size} to client`,
    );
    const respond_at = Date.now();
    command.response.end(buffer);
    const respond_ms = Date.now() - respond_at;

    this.logger.log(
      `[XStorageDownload] RESPONDED ${command.path} in ${respond_ms}ms (total ${Date.now() - started_at}ms)`,
    );

    return true;
  }
}