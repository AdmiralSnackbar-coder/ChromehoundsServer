import {
  CanActivate,
  ExecutionContext,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { Request } from 'express';

/**
 * Guards the /war admin endpoints.
 *
 * - If the WAR_ADMIN_KEY env var is set, every request must carry it in the
 *   `x-admin-key` header. Mismatched or missing key -> 401.
 * - If WAR_ADMIN_KEY is NOT set, the endpoint is open (dev mode). A warning
 *   is logged once so operators don't accidentally expose a live server.
 *
 * This keeps the smoke suite (which hits 127.0.0.1 with no auth header)
 * working as-is: run the server with no key for local dev / smoke tests,
 * or set WAR_ADMIN_KEY for a production install.
 */
@Injectable()
export class AdminAuthGuard implements CanActivate {
  private readonly logger = new Logger(AdminAuthGuard.name);
  private warned = false;

  canActivate(ctx: ExecutionContext): boolean {
    const key = process.env.WAR_ADMIN_KEY;
    if (!key) {
      if (!this.warned) {
        this.logger.warn(
          'WAR_ADMIN_KEY not set — /war admin endpoints are UNPROTECTED. ' +
            'Set WAR_ADMIN_KEY (and send it as x-admin-key) before exposing ' +
            'port 5000 beyond localhost.',
        );
        this.warned = true;
      }
      return true;
    }
    const req = ctx.switchToHttp().getRequest<Request>();
    const supplied = req.header('x-admin-key');
    if (supplied !== key) {
      throw new UnauthorizedException('missing or invalid x-admin-key');
    }
    return true;
  }
}
