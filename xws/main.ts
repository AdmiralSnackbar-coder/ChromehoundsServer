import 'dotenv/config';
import { NestFactory } from '@nestjs/core';
import { SwaggerModule, DocumentBuilder } from '@nestjs/swagger';
import { XeniaModule } from './src/xenia.module';
import { NestExpressApplication } from '@nestjs/platform-express';
import PresentationSettings from 'src/infrastructure/presentation/settings/PresentationSettings';
import PersistanceSettings from 'src/infrastructure/persistance/settings/PersistanceSettings';
import compression from 'compression';
import helmet from 'helmet';
import { ConsoleLogger } from '@nestjs/common';
import { WsAdapter } from '@nestjs/platform-ws';
import fs from 'fs';
import express from 'express';

async function bootstrap() {
  const logger = new ConsoleLogger('Main');

  const envs = new PersistanceSettings().get();

  if (envs.mongoURI == '') {
    logger.error(`MONGO_URI is undefined!`);
  }

  const app = await NestFactory.create<NestExpressApplication>(XeniaModule, {
    bodyParser: false,
  });

  // Parse raw bodies for binary XStorage uploads (application/octet-stream)
  // Body parsers: JSON for API endpoints, raw for binary XStorage uploads
  // Parse binary bodies first (before JSON parser)
  app.use(express.raw({ type: 'application/octet-stream', limit: '10mb' }));
  app.use(express.raw({ type: 'application/binary', limit: '10mb' }));
  // The game sends binary XStorage blobs as form-urlencoded; keep them raw
  // (Buffer) so the upload handler sees the real bytes instead of mangled form fields.
  app.use(express.raw({ type: 'application/x-www-form-urlencoded', limit: '10mb' }));
  // Then JSON and form data
  app.use(express.json({ limit: '10mb' }));
  app.use(express.urlencoded({ extended: true, limit: '10mb' }));

  // Live-events WebSocket (`/events`) uses raw `ws` (not socket.io) to match the
  // client's libcurl plain-WebSocket. See EventsGateway.
  app.useWebSocketAdapter(new WsAdapter(app));

  const SSL_enabled = envs.SSL == 'true';
  const Swagger_enabled = envs.swagger_API == 'true';
  const Heroku_Nginx_enabled = envs.heroku_nginx == 'true';
  const Nginx_enabled = envs.nginx == 'true';
  const XStorage_enabled = envs.xstorage == 'true';

  if (Swagger_enabled) {
    const config = new DocumentBuilder()
      .setTitle('Xenia Web API')
      .setDescription('')
      .setVersion('1.0.0')
      .build();
    const document = SwaggerModule.createDocument(app, config);
    SwaggerModule.setup('api', app, document);
  }

  // Parse raw bodies for binary XStorage uploads (application/octet-stream)
  // Parse raw bodies for ALL content types (XStorage uploads are binary)


  app.enableCors();
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          'script-src': [
            "'self'",
            "'unsafe-inline'",
            "'sha256-/JqT3SQfawRcv/BIHPThkBvs0OEvtFFmqPF/lYI/Cxo='",
          ],
          upgradeInsecureRequests: SSL_enabled ? [] : null,
        },
      },
    }),
  );
  app.use(compression());

  // Support Heroku
  const PORT = process.env.PORT || new PresentationSettings().get().port;

  if (Heroku_Nginx_enabled || Nginx_enabled) {
    // Trust the first proxy (express)
    app.set('trust proxy', true);
  }

  // Heroku + Nginx
  if (Heroku_Nginx_enabled) {
    // Listen to ngnix socket
    await app.listen('/tmp/nginx.socket');

    // Let Ngnix know we want to start serving from the proxy
    fs.openSync('/tmp/app-initialized', 'w');
  } else {
    // Listen on all network interfaces
    await app.listen(PORT, '0.0.0.0');
  }

  logger.debug(``);
  logger.debug(`Swagger API:\t ${Swagger_enabled ? 'Enabled' : 'Disabled'}`);
  logger.debug(`SSL:\t\t ${SSL_enabled ? 'Enabled' : 'Disabled'}`);
  logger.debug(`Nginx:\t\t ${Nginx_enabled ? 'Enabled' : 'Disabled'}`);
  logger.debug(
    `Heroku & Nginx:\t ${Heroku_Nginx_enabled ? 'Enabled' : 'Disabled'}`,
  );
  logger.debug(`XStorage:\t\t ${XStorage_enabled ? 'Enabled' : 'Disabled'}`);
  logger.debug(``);
  logger.debug(`Application is running on: ${await app.getUrl()}`);
}
bootstrap();
