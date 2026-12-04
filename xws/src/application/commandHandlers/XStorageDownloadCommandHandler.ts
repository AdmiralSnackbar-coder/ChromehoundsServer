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
import { XStorageDownloadCommand } from '../commands/XStorageDownloadCommand';

@CommandHandler(XStorageDownloadCommand)
export class XStorageDownloadCommandHandler implements ICommandHandler<XStorageDownloadCommand> {
  constructor() {}

  async execute(command: XStorageDownloadCommand): Promise<boolean> {
    const dir_path = path.parse(command.path);

    if (!existsSync(command.path)) {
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

    command.response.set('Content-Creation-Time', stats.birthtimeMs.toString());
    command.response.set('Content-Length', stats.size.toString());

    // Read from disk
    const buffer = readFileSync(command.path);

    // Fix profile checksum on download: recompute CRC32 of data[8:] and store
    // as big-endian in the first 4 bytes. The game validates this checksum.
    if (command.path.includes('CH_OnlineProfile')) {
      const crc = require('zlib').crc32(buffer.subarray(8));
      buffer.writeUInt32BE(crc, 0);
    }

    // Serve from buffer
    command.response.end(buffer);
    return true;
  }
}