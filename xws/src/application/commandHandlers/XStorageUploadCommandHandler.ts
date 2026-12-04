import { ICommandHandler, CommandHandler } from '@nestjs/cqrs';
import { XStorageUploadCommand } from '../commands/XStorageUploadCommand';
import { existsSync } from 'fs';
import path from 'path';
import { mkdir, readFile, writeFile } from 'fs/promises';
import { ConsoleLogger, PayloadTooLargeException } from '@nestjs/common';

export enum UploadState {
  Error = -1,
  Uploaded = 0,
  Not_Modified = 1,
}

@CommandHandler(XStorageUploadCommand)
export class XStorageUploadCommandHandler implements ICommandHandler<XStorageUploadCommand> {
  constructor(private readonly logger: ConsoleLogger) {}

  async execute(command: XStorageUploadCommand): Promise<number> {
    const dir_path = path.parse(command.path);

    // Work on a copy of the buffer so we can sanitize CH_OnlineProfile.bin
    // without mutating the caller's data.
    let buffer = Buffer.from(command.buffer);

    const buffer_size = buffer.byteLength;

    if (buffer_size > command.buffer_size_limit) {
      throw new PayloadTooLargeException(
        `${dir_path.name} of size ${buffer_size}b exceeds maximum size of ${command.buffer_size_limit}b.`,
      );
    }

    if (buffer_size == 0) {
      return UploadState.Error;
    }

    // Fix profile checksum: recompute CRC32 of data[8:] and store as big-endian
    // in the first 4 bytes. The game validates this checksum on read.
    if (dir_path.name === 'CH_OnlineProfile') {
      const crc = require('zlib').crc32(buffer.subarray(8));
      buffer.writeUInt32BE(crc, 0);
    }

    let result = UploadState.Uploaded;

    // DEBUG: log the path and dir
    try {
      const fs_debug = require('fs');
      fs_debug.writeFileSync('C:/Users/JVT/Desktop/ai work/debug_upload.txt', 'path=' + command.path + '\ndir=' + dir_path.dir + '\ndir_exists=' + existsSync(dir_path.dir) + '\nbuffer_size=' + buffer.byteLength + '\n');
    } catch (e) {}

    if (!existsSync(dir_path.dir)) {
      try {
        await mkdir(dir_path.dir, { recursive: true });
      } catch {
        result = UploadState.Error;
      }
    }

    try {
      const fs_sync = require('fs');
      fs_sync.writeFileSync(command.path + '.debug', 'path=' + command.path + ' cwd=' + process.cwd() + ' name=' + dir_path.name + '\n');
      if (existsSync(command.path)) {
        const file_buffer = await readFile(command.path);

        if (file_buffer.compare(buffer) == 0) {
          result = UploadState.Uploaded;
        } else {
          await writeFile(command.path, buffer);
          result = UploadState.Uploaded;
        }
      } else {
        await writeFile(command.path, buffer);
        result = UploadState.Uploaded;
      }
    } catch (e) {
      const fs_sync = require('fs');
      fs_sync.writeFileSync(command.path + '.debug', 'ERROR: ' + e.message + ' path=' + command.path + ' cwd=' + process.cwd() + '\n');
      result = UploadState.Error;
    }

    return result;
  }
}