import 'reflect-metadata';
import { Module, type DynamicModule } from '@nestjs/common';
import { settings } from '@nexttransit/settings';
import { NestFactory, Reflector } from '@nestjs/core';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { AccessGuard } from './access.guard.js';
import { AccountsController } from './accounts.controller.js';
import { AlertsController } from './alerts.controller.js';
import { AssetsController } from './assets.controller.js';
import { attachmentRoute, AttachmentsController } from './attachments.controller.js';
import { AvailabilityController } from './availability.controller.js';
import { Backend } from './backend.js';
import { Basemap } from './basemap.js';
import type { ApiConfig } from './config.js';
import { ContractsController } from './contracts.controller.js';
import { CustodyController } from './custody.controller.js';
import { DecisionsController } from './decisions.controller.js';
import { DocumentsController } from './documents.controller.js';
import { DowntimeCostsController } from './downtime-costs.controller.js';
import { ErrorsFilter } from './errors.filter.js';
import { ExpensesController } from './expenses.controller.js';
import { FieldController, partBytes, uploadPartRoute } from './field.controller.js';
import { FuelController } from './fuel.controller.js';
import { HealthController } from './health.controller.js';
import { HomeController } from './home.controller.js';
import { depositRoute, ImportsController } from './imports.controller.js';
import { IndicatorsController } from './indicators.controller.js';
import { InspectionsController } from './inspections.controller.js';
import { LanguagesController } from './languages.controller.js';
import { MaintenanceController } from './maintenance.controller.js';
import { MapController } from './map.controller.js';
import { PositionsController } from './positions.controller.js';
import { Limits } from './limits.js';
import { MembersController } from './members.controller.js';
import { OrganizationController } from './organization.controller.js';
import { SecondFactorController } from './second-factor.controller.js';
import { ServicePlansController } from './service-plans.controller.js';
import { SessionController } from './session.controller.js';
import { TraccarController } from './traccar.controller.js';

@Module({})
class AppModule {
  static with(backend: Backend, basemap: Basemap): DynamicModule {
    return {
      module: AppModule,
      controllers: [
        HealthController,
        HomeController,
        AccountsController,
        SessionController,
        SecondFactorController,
        MembersController,
        LanguagesController,
        OrganizationController,
        AssetsController,
        ImportsController,
        ExpensesController,
        FuelController,
        DocumentsController,
        CustodyController,
        ContractsController,
        MaintenanceController,
        DecisionsController,
        AlertsController,
        AvailabilityController,
        DowntimeCostsController,
        ServicePlansController,
        InspectionsController,
        IndicatorsController,
        FieldController,
        AttachmentsController,
        MapController,
        PositionsController,
        TraccarController,
      ],
      providers: [
        { provide: Backend, useValue: backend },
        { provide: Basemap, useValue: basemap },
        { provide: Limits, useValue: new Limits(backend.valkey) },
      ],
    };
  }
}

export async function createApp(config: ApiConfig): Promise<NestFastifyApplication> {
  const backend = new Backend(config);
  const basemap = await Basemap.open(config.mapFile);
  // Aucun formulaire n'envoie plus que quelques champs.
  const formLimit = settings.api.formMaxKibibytes * 1024;
  const adapter = new FastifyAdapter({ bodyLimit: formLimit, trustProxy: config.trustProxy });
  // Sauf le dépôt d'un fichier, en base64 dans du JSON : un tiers de plus que le fichier, et ses autres champs.
  // Le module refuse ensuite un fichier plus long que la limite (`import.file_too_large`, `evidence.file_too_large`).
  const bodyOf = (fileBytes: number) => Math.ceil(fileBytes / 3) * 4 + formLimit;
  const fileRoutes = [
    { ...depositRoute, limit: bodyOf(config.importLimits.maxBytes) },
    { ...attachmentRoute, limit: bodyOf(config.files.maxBytes) },
    { ...uploadPartRoute, limit: bodyOf(partBytes) },
  ];
  adapter.getInstance().addHook('onRoute', (route) => {
    const fileRoute = fileRoutes.find(({ method, url }) => [route.method].flat().includes(method) && route.url === url);
    if (fileRoute) route.bodyLimit = fileRoute.limit;
  });
  // Avant la garde : une adresse inconnue ou un corps illisible n'y passent pas.
  adapter.getInstance().addHook('onRequest', async (_request, reply) => {
    // Rien ne se garde en cache, sauf ce qu'une route dit ; le navigateur ne devine pas un autre type.
    reply.header('cache-control', 'no-store').header('x-content-type-options', 'nosniff');
  });
  const app = await NestFactory.create<NestFastifyApplication>(AppModule.with(backend, basemap), adapter);
  app.useGlobalGuards(new AccessGuard(app.get(Reflector), backend));
  app.useGlobalFilters(new ErrorsFilter());
  app.enableShutdownHooks();
  return app;
}
