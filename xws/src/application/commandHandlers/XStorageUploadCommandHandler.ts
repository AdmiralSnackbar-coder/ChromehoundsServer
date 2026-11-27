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

    // Profile is stored as-is. The re-entry quirk is handled by serving
    // 204 (empty) on read in the controller.

    let result = UploadState.Uploaded;

    if (!existsSync(dir_path.dir)) {
      try {
        await mkdir(dir_path.dir, { recursive: true });
      } catch {
        result = UploadState.Error;
      }
    }

    try {
      if (existsSync(command.path)) {
        const file_buffer = await readFile(command.path);

        if (file_buffer.compare(buffer) == 0) {
          // Content matches — nothing to write, but return Uploaded (0)
          // instead of Not_Modified (1) so the game doesn't interpret
          // "not modified" as "save failed."
          result = UploadState.Uploaded;
        } else {
          await writeFile(command.path, buffer);
          result = UploadState.Uploaded;
        }
      } else {
        await writeFile(command.path, buffer);
        result = UploadState.Uploaded;
      }
    } catch {
      result = UploadState.Error;
    }

    return result;
  }
}
