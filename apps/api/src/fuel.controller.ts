// Gasoil sans boîtier : consommation entre pleins complets, pleins à vérifier, cumul des écarts et réglages d'un
// équipement. Les règles sont dans modules/assets ; les pleins s'écrivent avec les dépenses.
import { listFuel, readAssetFuel, setFuelSetting } from '@nexttransit/assets';
import { fuelQuery, fuelSettingRequest } from '@nexttransit/contracts';
import { tenantPeriod, type TenantTransaction } from '@nexttransit/database';
import type { AssetId } from '@nexttransit/domain';
import type { Session } from '@nexttransit/identity';
import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { CurrentSession } from './access.guard.js';
import { pageSize } from './assets.controller.js';
import { Backend } from './backend.js';
import { readers, writers } from './callers.js';
import { Refusal } from './refusal.js';
import { Valid } from './valid.pipe.js';

const uuid = new Valid(z.uuid());
type Days = z.infer<typeof fuelQuery>;

async function periodOf(transaction: TenantTransaction, { from, to }: Days) {
  const period = await tenantPeriod(transaction, from !== undefined && to !== undefined ? { from, to } : null);
  if (!period) throw new Refusal(400, 'invalid_request', ['from']);
  return period;
}

@Controller('fuel')
export class FuelController {
  constructor(@Inject(Backend) private readonly backend: Backend) {}

  @Get()
  list(@CurrentSession() session: Session, @Query(new Valid(fuelQuery)) days: Days) {
    return this.backend.inActiveTenant(session, async (transaction, actor) =>
      listFuel(transaction, readers(transaction, actor).assets, await periodOf(transaction, days), { limit: pageSize }),
    );
  }

  @Get(':assetId')
  read(@CurrentSession() session: Session, @Param('assetId', uuid) assetId: string, @Query(new Valid(fuelQuery)) days: Days) {
    return this.backend.inActiveTenant(session, async (transaction, actor) =>
      readAssetFuel(transaction, readers(transaction, actor).assets, assetId as AssetId, await periodOf(transaction, days)),
    );
  }

  @Post(':assetId/settings')
  @HttpCode(204)
  async change(
    @CurrentSession() session: Session,
    @Param('assetId', uuid) assetId: string,
    @Body(new Valid(fuelSettingRequest)) body: z.infer<typeof fuelSettingRequest>,
  ): Promise<void> {
    await this.backend.inActiveTenant(session, (transaction, actor) =>
      setFuelSetting(transaction, writers(transaction, actor, session).assets, assetId as AssetId, body),
    );
  }
}
