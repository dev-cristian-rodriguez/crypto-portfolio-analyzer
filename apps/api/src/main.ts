import 'reflect-metadata';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';
import { loadConfig } from './config/app-config';
import { basicAuth } from './interface/basic-auth.middleware';

/** Relative paths in the config (database, positions.yaml, web build) are relative to the repo root. */
const REPO_ROOT = resolve(__dirname, '../../..');

async function bootstrap() {
  process.chdir(REPO_ROOT);
  if (existsSync('.env')) process.loadEnvFile('.env');
  const config = loadConfig();
  const app = await NestFactory.create<NestExpressApplication>(AppModule.forRoot(config), {
    bufferLogs: false,
  });
  app.setGlobalPrefix('api');
  app.disable('x-powered-by');
  app.enableShutdownHooks();
  if (config.DASHBOARD_USER && config.DASHBOARD_PASSWORD) {
    app.use(basicAuth(config.DASHBOARD_USER, config.DASHBOARD_PASSWORD));
  } else if (config.HOST !== '127.0.0.1' && config.HOST !== 'localhost') {
    Logger.warn(
      `Listening on ${config.HOST} without DASHBOARD_USER/DASHBOARD_PASSWORD: anyone who can reach this port sees your portfolio.`,
      'Bootstrap',
    );
  }
  await app.listen(config.PORT, config.HOST);
  Logger.log(`API on http://${config.HOST}:${config.PORT}/api`, 'Bootstrap');
}

bootstrap().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
