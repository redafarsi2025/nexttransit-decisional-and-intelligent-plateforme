import 'reflect-metadata';
import { Module, type DynamicModule } from '@nestjs/common';
import { NestFactory, Reflector } from '@nestjs/core';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { AccessGuard } from './access.guard.js';
import { AccountsController } from './accounts.controller.js';
import { Backend } from './backend.js';
import type { ApiConfig } from './config.js';
import { ErrorsFilter } from './errors.filter.js';
import { HealthController } from './health.controller.js';
import { LanguagesController } from './languages.controller.js';
import { Limits } from './limits.js';
import { MembersController } from './members.controller.js';
import { SecondFactorController } from './second-factor.controller.js';
import { SessionController } from './session.controller.js';

@Module({})
class AppModule {
  static with(backend: Backend): DynamicModule {
    return {
      module: AppModule,
      controllers: [HealthController, AccountsController, SessionController, SecondFactorController, MembersController, LanguagesController],
      providers: [
        { provide: Backend, useValue: backend },
        { provide: Limits, useValue: new Limits(backend.valkey) },
      ],
    };
  }
}

export async function createApp(config: ApiConfig): Promise<NestFastifyApplication> {
  const backend = new Backend(config);
  // Aucun formulaire n'envoie plus que quelques champs.
  const adapter = new FastifyAdapter({ bodyLimit: 16 * 1024 });
  const app = await NestFactory.create<NestFastifyApplication>(AppModule.with(backend), adapter);
  app.useGlobalGuards(new AccessGuard(app.get(Reflector), backend));
  app.useGlobalFilters(new ErrorsFilter());
  app.enableShutdownHooks();
  return app;
}
