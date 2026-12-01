import type { Request, Response } from 'express';
import { ConfigService } from '@nestjs/config';
import { NestExpressApplication } from '@nestjs/platform-express';
import { createApp } from './app.factory';

let appPromise: ReturnType<typeof createApp> | undefined;

async function getApp() {
  if (!appPromise) {
    appPromise = createApp();
    void appPromise.catch(() => {
      appPromise = undefined;
    });
  }
  return appPromise;
}

async function bootstrap() {
  const app: NestExpressApplication = await getApp();
  const config = app.get(ConfigService);
  await app.listen(config.getOrThrow<number>('PORT'));
}

if (!process.env.VERCEL) {
  void bootstrap();
}

export default async function handler(
  request: Request,
  response: Response,
): Promise<void> {
  const app = await getApp();
  const expressApp = app.getHttpAdapter().getInstance();
  expressApp(request, response);
}
