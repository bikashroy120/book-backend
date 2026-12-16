import { Logger, ValidationPipe } from '@nestjs/common';
import { NestExpressApplication } from '@nestjs/platform-express';
import { NestFactory } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import helmet from 'helmet';
import { resolve } from 'node:path';
import { AppModule } from './app.module';
import { HttpExceptionFilter } from './common/filters/http-exception.filter';
import { TransformInterceptor } from './common/interceptor/transform.interceptor';
import { corsOrigins } from './common/utils/cors-origins';
import { ChatIoAdapter } from './modules/chat/chat-io.adapter';

export async function createApp(): Promise<NestExpressApplication> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  const config = app.get(ConfigService);
  const isProduction = config.get<string>('NODE_ENV') === 'production';
  const frontendUrl = config.getOrThrow<string>('FRONTEND_URL');
  const allowedOrigins = corsOrigins(
    frontendUrl,
    config.get<string>('CORS_ORIGINS'),
  );

  app.setGlobalPrefix('api/v1');
  app.use(
    helmet({
      contentSecurityPolicy: isProduction ? undefined : false,
    }),
  );
  const requestLogger: RequestHandler = (
    request: Request,
    response: Response,
    next: NextFunction,
  ) => {
    const startedAt = Date.now();
    response.once('finish', () => {
      Logger.log(
        JSON.stringify({
          method: request.method,
          path: request.path,
          statusCode: response.statusCode,
          durationMs: Date.now() - startedAt,
        }),
        'HTTP',
      );
    });
    next();
  };
  app.use(requestLogger);
  app.enableCors({
    origin: allowedOrigins,
    credentials: true,
  });
  if (!process.env.VERCEL) {
    // Files saved with STORAGE_DRIVER=local. Names are random UUIDs, so they
    // can be cached for a long time; the frontend runs on another domain, so
    // allow cross-origin embedding (Helmet defaults to same-origin).
    app.useStaticAssets(resolve(config.getOrThrow<string>('UPLOAD_DIR')), {
      prefix: '/uploads/',
      index: false,
      dotfiles: 'deny',
      maxAge: '30d',
      immutable: true,
      setHeaders: (res: Response, filePath: string) => {
        res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        if (filePath.toLowerCase().endsWith('.pdf')) {
          res.setHeader(
            'Content-Security-Policy',
            `frame-ancestors 'self' ${allowedOrigins.join(' ')}`,
          );
          res.setHeader('Content-Type', 'application/pdf');
          res.setHeader('Content-Disposition', 'inline');
        }
      },
    });
  }
  app.useWebSocketAdapter(new ChatIoAdapter(app, allowedOrigins));
  app.enableShutdownHooks();
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );
  app.useGlobalFilters(new HttpExceptionFilter());
  app.useGlobalInterceptors(new TransformInterceptor());

  await app.init();
  return app;
}
