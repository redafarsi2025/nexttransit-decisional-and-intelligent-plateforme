// Entretiens préventifs : plans, dernier entretien connu, échéances (mission 3.5). Lire demande `asset.read` ; écrire un plan
// ou déclarer un entretien, `service_plan.manage`. Les compteurs viennent du module des actifs, les règles de la maintenance.
import { listMeteredAssets, readAsset } from '@nexttransit/assets';
import {
  serviceBaselineRequest,
  serviceDuesQuery,
  servicePlanRequest,
  servicePlanRevisionRequest,
  serviceSettingRequest,
  type AssetServiceDuesResponse,
  type ServiceDuesResponse,
  type ServicePlansResponse,
} from '@nexttransit/contracts';
import type { AssetId, ServicePlanId } from '@nexttransit/domain';
import type { Session } from '@nexttransit/identity';
import {
  changeServiceSetting,
  awaitedServices,
  createServicePlan,
  declareServiceBaseline,
  listCompletedServices,
  countServicePlans,
  listServicePlans,
  readServiceSetting,
  serviceUsageDays,
  retireServicePlan,
  reviseServicePlan,
  serviceDueFormula,
  serviceDuesOf,
  type AssetServiceDue,
} from '@nexttransit/maintenance';
import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { CurrentSession } from './access.guard.js';
import { pageSize } from './assets.controller.js';
import { Backend } from './backend.js';
import { readers, writers } from './callers.js';
import { Valid } from './valid.pipe.js';

const uuid = new Valid(z.uuid());
/** Le calcul rend des listes figées ; le contrat, des listes. */
export const itemOf = (due: AssetServiceDue) => ({ ...due, criteria: [...due.criteria] });

@Controller()
export class ServicePlansController {
  constructor(@Inject(Backend) private readonly backend: Backend) {}

  @Get('service-plans')
  plans(@CurrentSession() session: Session): Promise<ServicePlansResponse> {
    return this.backend.inActiveTenant(session, async (transaction, actor) => {
      const reader = readers(transaction, actor);
      const { canManageClasses, items } = await listServicePlans(transaction, reader.maintenance);
      // Seulement pour compter les équipements suivis : l'usage moyen n'y change rien.
      const { dues } = await serviceDuesOf(transaction, await listMeteredAssets(transaction, reader.assets, { usageDays: null }));
      const setting = await readServiceSetting(transaction, reader.maintenance);
      return {
        canManageClasses,
        setting: setting && { ...setting, changedAt: setting.changedAt.toISOString() },
        items: items.map((plan) => ({
          ...plan,
          changedAt: plan.changedAt.toISOString(),
          assets: dues.filter((due) => due.plan.id === plan.id).length,
        })),
      };
    });
  }

  @Post('service-plans')
  async create(
    @CurrentSession() session: Session,
    @Body(new Valid(servicePlanRequest)) body: z.infer<typeof servicePlanRequest>,
  ) {
    const planId = await this.backend.inActiveTenant(session, (transaction, actor) =>
      createServicePlan(transaction, writers(transaction, actor, session).maintenance, body),
    );
    return { planId };
  }

  @Post('service-plans/:id/revise')
  @HttpCode(204)
  async revise(
    @CurrentSession() session: Session,
    @Param('id', uuid) id: string,
    @Body(new Valid(servicePlanRevisionRequest)) body: z.infer<typeof servicePlanRevisionRequest>,
  ): Promise<void> {
    await this.backend.inActiveTenant(session, (transaction, actor) =>
      reviseServicePlan(transaction, writers(transaction, actor, session).maintenance, { planId: id as ServicePlanId, ...body }),
    );
  }

  @Post('service-plans/:id/retire')
  @HttpCode(204)
  async retire(@CurrentSession() session: Session, @Param('id', uuid) id: string): Promise<void> {
    await this.backend.inActiveTenant(session, (transaction, actor) =>
      retireServicePlan(transaction, writers(transaction, actor, session).maintenance, id as ServicePlanId),
    );
  }

  @Post('service-settings')
  @HttpCode(204)
  async setting(
    @CurrentSession() session: Session,
    @Body(new Valid(serviceSettingRequest)) { usageDays }: z.infer<typeof serviceSettingRequest>,
  ): Promise<void> {
    await this.backend.inActiveTenant(session, (transaction, actor) =>
      changeServiceSetting(transaction, writers(transaction, actor, session).maintenance, usageDays),
    );
  }

  @Get('service-dues')
  dues(
    @CurrentSession() session: Session,
    @Query(new Valid(serviceDuesQuery)) { show, state, page }: z.infer<typeof serviceDuesQuery>,
  ): Promise<ServiceDuesResponse> {
    return this.backend.inActiveTenant(session, async (transaction, actor) => {
      const reader = readers(transaction, actor);
      const plans = await countServicePlans(transaction, reader.maintenance);
      const usageDays = await serviceUsageDays(transaction);
      const assets = await listMeteredAssets(transaction, reader.assets, { usageDays });
      const { today, dues, assetsWithoutPlan } = await serviceDuesOf(transaction, assets);
      const { waiting } = await awaitedServices(transaction, reader.maintenance, assets, dues);
      const listed = show === 'waiting' ? waiting : dues;
      const chosen = state === undefined ? listed : listed.filter((due) => due.state === state);
      const count = (wanted: AssetServiceDue['state']) => dues.filter((due) => due.state === wanted).length;
      return {
        formula: serviceDueFormula,
        today,
        usageDays,
        counts: {
          OVERDUE: count('OVERDUE'),
          DUE: count('DUE'),
          SOON: count('SOON'),
          UPCOMING: count('UPCOMING'),
          UNKNOWN: count('UNKNOWN'),
        },
        likelyReached: dues.filter((due) => due.likelyReached).length,
        waiting: waiting.length,
        assetsWithoutPlan,
        plans,
        state: state ?? null,
        items: chosen.slice((page - 1) * pageSize, page * pageSize).map(itemOf),
        page,
        pages: Math.max(1, Math.ceil(chosen.length / pageSize)),
      };
    });
  }

  @Get('assets/:id/service-dues')
  assetDues(@CurrentSession() session: Session, @Param('id', uuid) id: string): Promise<AssetServiceDuesResponse> {
    return this.backend.inActiveTenant(session, async (transaction, actor) => {
      const reader = readers(transaction, actor);
      // Un actif invisible répond comme un actif inexistant.
      await readAsset(transaction, reader.assets, id as AssetId);
      const usageDays = await serviceUsageDays(transaction);
      const assets = await listMeteredAssets(transaction, reader.assets, { usageDays, assetId: id as AssetId });
      const inService = assets.filter(({ lifecycle }) => lifecycle === 'ACTIVE' || lifecycle === 'IN_TRANSFER');
      const { today, dues } = await serviceDuesOf(transaction, inService);
      const history = await listCompletedServices(transaction, reader.maintenance, id as AssetId, { limit: pageSize + 1 });
      const [asset] = assets;
      return {
        formula: serviceDueFormula,
        today,
        usageDays,
        inService: inService.length > 0,
        canManage: asset !== undefined && inService.length > 0 && (await reader.maintenance.can('service_plan.manage', asset.siteId)),
        meters: (asset?.meters ?? []).map(({ kind, last }) => ({ kind, last })),
        items: dues.map(itemOf),
        history: history.slice(0, pageSize),
        truncated: history.length > pageSize,
      };
    });
  }

  @Post('assets/:id/service-baselines')
  @HttpCode(204)
  async baseline(
    @CurrentSession() session: Session,
    @Param('id', uuid) id: string,
    @Body(new Valid(serviceBaselineRequest)) body: z.infer<typeof serviceBaselineRequest>,
  ): Promise<void> {
    await this.backend.inActiveTenant(session, (transaction, actor) =>
      declareServiceBaseline(transaction, writers(transaction, actor, session).maintenance, { assetId: id as AssetId, ...body }),
    );
  }
}
