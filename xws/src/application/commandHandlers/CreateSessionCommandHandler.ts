import { Inject } from '@nestjs/common';
import { ICommandHandler, CommandHandler } from '@nestjs/cqrs';
import Session from 'src/domain/aggregates/Session';
import ISessionRepository, {
  ISessionRepositorySymbol,
} from 'src/domain/repositories/ISessionRepository';
import { CreateSessionCommand } from '../commands/CreateSessionCommand';
import { WarBotFillService } from '../../war-bots/war-bots.service';

@CommandHandler(CreateSessionCommand)
export class CreateSessionCommandHandler implements ICommandHandler<CreateSessionCommand> {
  constructor(
    @Inject(ISessionRepositorySymbol)
    private repository: ISessionRepository,
    private readonly botFill: WarBotFillService,
  ) {}

  async execute(command: CreateSessionCommand) {
    const session = Session.create({
      id: command.sessionId,
      xuid: command.xuid,
      titleId: command.titleId,
      title: command.title,
      mediaId: command.mediaId,
      version: command.version,
      flags: command.flags,
      hostAddress: command.hostAddress,
      publicSlotsCount: command.publicSlotsCount,
      privateSlotsCount: command.privateSlotsCount,
      macAddress: command.macAddress,
      port: command.port,
    });

    await this.repository.save(session);

    // Fill 6v6 war sessions with bots immediately, before the host joins and
    // caches the member list. Fire-and-forget so session creation isn't delayed.
    const totalSlots = command.publicSlotsCount + command.privateSlotsCount;
    if (totalSlots === 12 && process.env.WAR_BOT_FILL_ENABLED !== 'false') {
      void this.botFill.fillSession(command.sessionId.value).catch(() => {});
    }

    return session;
  }
}
