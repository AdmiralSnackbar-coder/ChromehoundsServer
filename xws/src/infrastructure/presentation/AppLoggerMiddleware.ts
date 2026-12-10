import { ConsoleLogger, Injectable, NestMiddleware } from '@nestjs/common';
import { Request, Response, NextFunction } from 'express';
import ipaddr from 'ipaddr.js';

@Injectable()
export class AppLoggerMiddleware implements NestMiddleware {
  private logger = new ConsoleLogger('HTTP');

  use(request: Request, response: Response, next: NextFunction): void {
    const { ip, secure, method, originalUrl, headers } = request;
    const started_at = Date.now();

    this.logger.setContext(secure ? 'HTTPS' : 'HTTP');

    // converts IPv4-mapped IPv6 addresses to their IPv4 counterparts
    const ip_ipv4 = ipaddr.process(ip);
    const userAgent = request.get('user-agent') || '';

    // Strip the query string (auth tokens ride in `?token=` on the WS URL) and redact the authorization
    // header, so bearer tokens never land in the logs. See adr-0002 (client asked us not to log them).
    const path = originalUrl.split('?')[0];
    const redactedHeaders = { ...headers };
    if ('authorization' in redactedHeaders) redactedHeaders.authorization = '[redacted]';

    // START: log the incoming request BEFORE downstream handlers run, so a handler that never responds
    // (hang) is still observable as "in flight". Previously we only logged on response close, which means
    // a hung request was completely invisible in the logs.
    this.logger.log(
      `[START] ${method} ${path} - ${userAgent} ${ip_ipv4.toString()} content-length:${request.headers['content-length'] ?? '0'}`,
    );

    response.on('close', () => {
      const { statusCode } = response;

      const headers_JSON = JSON.stringify(redactedHeaders);
      const response_size = response.get('Content-Length') ?? 'unknown';

      this.logger.log(
        `[DONE] ${method} ${path} ${statusCode} - ${userAgent} ${ip_ipv4.toString()} ${headers_JSON} :: ${Date.now() - started_at}ms responseSize:${response_size}`,
      );
    });

    response.on('finish', () => {
      const { statusCode } = response;

      const headers_JSON = JSON.stringify(redactedHeaders);

      const response_size = response.get('Content-Length') ?? 'unknown';

      this.logger.log(
        `[FINISH] ${method} ${path} ${statusCode} - ${userAgent} ${ip_ipv4.toString()} ${headers_JSON} :: ${Date.now() - started_at}ms responseSize:${response_size}`,
      );
    });

    next();
  }
}
