import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import cookieParser = require('cookie-parser');
import type { NextFunction, Request, Response } from 'express';
import { AppModule } from './app.module';

async function bootstrap() {
  const app = await NestFactory.create(AppModule, { rawBody: true });
  app.getHttpAdapter().getInstance().disable('x-powered-by');
  app.use(cookieParser());
  const appOrigins = new Set(
    (process.env.APP_ORIGIN ?? 'http://localhost:3000,http://127.0.0.1:3000')
      .split(',')
      .map((origin) => origin.trim())
      .filter(Boolean),
  );
  app.use(['/auth', '/attendance', '/inbox', '/simulation'], (request: Request, response: Response, next: NextFunction) => {
    if (['POST', 'DELETE'].includes(request.method) && !appOrigins.has(request.get('Origin') ?? '')) {
      response.status(403).json({ message: 'Origin tidak diizinkan.' });
      return;
    }
    next();
  });
  app.use(['/attendance', '/simulation'], (_request: Request, response: Response, next: NextFunction) => {
    response.setHeader('Cache-Control', 'no-store');
    next();
  });
  app.enableShutdownHooks();
  await app.listen(process.env.PORT ?? 3001);
}

void bootstrap().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
