import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { join } from 'path';
import { existsSync } from 'fs';
import * as express from 'express';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);

  const pub = join(process.cwd(), 'public');
  if (existsSync(pub)) {
    const http = app.getHttpAdapter().getInstance() as express.Express;
    http.get('/admin', (_req, res) => res.redirect('/admin.html'));
    http.use(express.static(pub));
  }

  const signals = ['SIGINT', 'SIGTERM'];
  signals.forEach(signal => {
    process.on(signal, async () => {
      await app.close();
      process.exit(0);
    });
  });

  await app.listen(5000);
}
bootstrap();
