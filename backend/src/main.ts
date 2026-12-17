import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import cookieParser = require('cookie-parser');
import type { NextFunction, Request, Response } from 'express';
import { Realtime } from './realtime';
import { AppModule } from './app.module';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { rawBody: true, bodyParser: false });
  app.useBodyParser('json', { limit: '3mb' });
  app.useBodyParser('urlencoded', { extended: true });
  app.getHttpAdapter().getInstance().disable('x-powered-by');
  app.use(cookieParser());
  const appOrigins = new Set(
    (process.env.APP_ORIGIN ?? 'http://localhost:3000,http://127.0.0.1:3000')
      .split(',')
      .map((origin) => origin.trim())
      .filter(Boolean),
  );
  app.use(['/auth', '/attendance', '/inbox', '/simulation', '/research', '/summary'], (request: Request, response: Response, next: NextFunction) => {
    if (['POST', 'DELETE'].includes(request.method) && !appOrigins.has(request.get('Origin') ?? '')) {
      response.status(403).json({ message: 'Origin tidak diizinkan.' });
      return;
    }
    next();
  });
  app.use(['/attendance', '/simulation', '/research', '/summary'], (_request: Request, response: Response, next: NextFunction) => {
    response.setHeader('Cache-Control', 'no-store');
    next();
  });
  app.get(Realtime).attach(app.getHttpServer(), appOrigins);
  app.enableShutdownHooks();
  await app.listen(process.env.PORT ?? 3001);
}

void bootstrap().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
