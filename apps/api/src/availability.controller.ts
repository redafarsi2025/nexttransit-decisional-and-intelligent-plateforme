// Disponibilité du parc, sur les actifs que la personne peut lire (`asset.read`). Le module Actifs donne le suivi, le
// module Maintenance les arrêts ; aucun des deux ne lit les tables de l'autre pour cela.
import { listTracking } from '@nexttransit/assets';
import { availabilityQuery, type AvailabilityResponse } from '@nexttransit/contracts';
import { tenantPeriod } from '@nexttransit/database';
import type { Session } from '@nexttransit/identity';
import { availabilityOf } from '@nexttransit/maintenance';
import { Controller, Get, Inject, Query } from '@nestjs/common';
import type { z } from 'zod';
import { CurrentSession } from './access.guard.js';
import { pageSize } from './assets.controller.js';
import { Backend } from './backend.js';
import { readers } from './callers.js';
import { Refusal } from './refusal.js';
import { Valid } from './valid.pipe.js';

@Controller()
export class AvailabilityController {
  constructor(@Inject(Backend) private readonly backend: Backend) {}

  @Get('availability')
  availability(
    @CurrentSession() session: Session,
    @Query(new Valid(availabilityQuery)) { from, to, page }: z.infer<typeof availabilityQuery>,
  ): Promise<AvailabilityResponse> {
    return this.backend.inActiveTenant(session, async (transaction, actor) => {
      const reader = readers(transaction, actor);
      const period = await tenantPeriod(transaction, from === undefined || to === undefined ? null : { from, to });
      if (!period) throw new Refusal(400, 'invalid_request', ['from']);
      const assets = await listTracking(transaction, reader.assets, { from: period.from, until: period.to });
      const { formula, fleet, rows, excluded } = await availabilityOf(transaction, reader.maintenance, {
        from: period.from,
        to: period.to,
        tracked: assets,
      });
      const shown = rows.slice((page - 1) * pageSize, page * pageSize);
      const items = shown.map(({ asset, trackedSince, lastInformationAt, result }): AvailabilityResponse['items'][number] => {
        const facts = {
          assetId: asset.id,
          internalCode: asset.internalCode,
          className: asset.className,
          siteName: asset.siteName,
          canOpen: asset.canOpen,
          leftAt: asset.leftAt && asset.leftAt <= period.to ? asset.leftAt.toISOString() : null,
          trackedSince: trackedSince.toISOString(),
          lastInformationAt: lastInformationAt?.toISOString() ?? null,
        };
        return result.status === 'MEASURED'
          ? { ...facts, status: result.status, totals: result.totals, stateAtEnd: result.stateAtEnd }
          : { ...facts, status: result.status };
      });
      // Un équipement transféré a une ligne par site, mais ne compte qu'une fois.
      const followed = new Set(rows.map(({ asset }) => asset.id)).size;
      const measured = new Set(rows.filter(({ result }) => result.status === 'MEASURED').map(({ asset }) => asset.id)).size;
      const draft = excluded.filter(({ activatedAt }) => activatedAt === null).length;
      return {
        formula,
        period: { ...period, from: period.from.toISOString(), to: period.to.toISOString() },
        fleet,
        counts: { measured, unknown: followed - measured, draft, outside: excluded.length - draft },
        items,
        page,
        pages: Math.max(1, Math.ceil(rows.length / pageSize)),
      };
    });
  }
}
