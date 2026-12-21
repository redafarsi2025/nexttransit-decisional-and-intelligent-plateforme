// Anomalies et immobilisations d'un actif (§11.6, §21). Les règles sont dans modules/maintenance et dans la base.
import { readAsset } from '@nexttransit/assets';
import {
  defectRequest,
  downtimeEndRequest,
  downtimeRequest,
  rejectionRequest,
  triageRequest,
} from '@nexttransit/contracts';
import { tenantLocalTime, type TenantTransaction } from '@nexttransit/database';
import type { AssetId, DefectId, DowntimeEventId } from '@nexttransit/domain';
import type { Session } from '@nexttransit/identity';
import {
  declareDowntime,
  endDowntime,
  listDefects,
  listDowntimes,
  rejectDefect,
  reportDefect,
  triageDefect,
} from '@nexttransit/maintenance';
import { Body, Controller, Get, HttpCode, Inject, Param, Post } from '@nestjs/common';
import { z } from 'zod';
import { CurrentSession } from './access.guard.js';
import { page, pageSize } from './assets.controller.js';
import { Backend } from './backend.js';
import { readers, writers } from './callers.js';
import { Refusal } from './refusal.js';
import { Valid } from './valid.pipe.js';

const uuid = new Valid(z.uuid());

/** Une heure saisie se lit dans le fuseau du client ; une date qui n'existe pas nomme son champ. */
async function instantOf(transaction: TenantTransaction, local: string, field: string): Promise<Date> {
  const at = await tenantLocalTime(transaction, local);
  if (!at) throw new Refusal(400, 'invalid_request', [field]);
  return at;
}

@Controller()
export class MaintenanceController {
  constructor(@Inject(Backend) private readonly backend: Backend) {}

  @Get('assets/:id/defects')
  async defects(@CurrentSession() session: Session, @Param('id', uuid) id: string) {
    const rows = await this.backend.inActiveTenant(session, async (transaction, actor) => {
      const reader = readers(transaction, actor);
      // Un actif invisible répond comme un actif inexistant, même sans anomalie.
      await readAsset(transaction, reader.assets, id as AssetId);
      return listDefects(transaction, reader.maintenance, id as AssetId, { limit: pageSize + 1 });
    });
    return page(rows);
  }

  @Post('assets/:id/defects')
  report(
    @CurrentSession() session: Session,
    @Param('id', uuid) id: string,
    @Body(new Valid(defectRequest)) body: z.infer<typeof defectRequest>,
  ) {
    return this.backend.inActiveTenant(session, async (transaction, actor) =>
      reportDefect(transaction, writers(transaction, actor, session).maintenance, {
        assetId: id as AssetId,
        severity: body.severity,
        description: body.description,
        observedAt: await instantOf(transaction, body.observedAt, 'observedAt'),
        immobilize: body.immobilize,
      }),
    );
  }

  @Post('defects/:id/triage')
  @HttpCode(204)
  async triage(
    @CurrentSession() session: Session,
    @Param('id', uuid) id: string,
    @Body(new Valid(triageRequest)) body: z.infer<typeof triageRequest>,
  ): Promise<void> {
    await this.backend.inActiveTenant(session, (transaction, actor) =>
      triageDefect(transaction, writers(transaction, actor, session).maintenance, {
        defectId: id as DefectId,
        severity: body.severity,
        reason: body.reason,
      }),
    );
  }

  @Post('defects/:id/reject')
  @HttpCode(204)
  async reject(
    @CurrentSession() session: Session,
    @Param('id', uuid) id: string,
    @Body(new Valid(rejectionRequest)) body: z.infer<typeof rejectionRequest>,
  ): Promise<void> {
    await this.backend.inActiveTenant(session, (transaction, actor) =>
      rejectDefect(transaction, writers(transaction, actor, session).maintenance, {
        defectId: id as DefectId,
        reason: body.reason,
      }),
    );
  }

  @Get('assets/:id/downtimes')
  async downtimes(@CurrentSession() session: Session, @Param('id', uuid) id: string) {
    const rows = await this.backend.inActiveTenant(session, async (transaction, actor) => {
      const reader = readers(transaction, actor);
      await readAsset(transaction, reader.assets, id as AssetId);
      return listDowntimes(transaction, reader.maintenance, id as AssetId, { limit: pageSize + 1 });
    });
    return page(rows);
  }

  @Post('assets/:id/downtimes')
  async declare(
    @CurrentSession() session: Session,
    @Param('id', uuid) id: string,
    @Body(new Valid(downtimeRequest)) body: z.infer<typeof downtimeRequest>,
  ) {
    const downtimeId = await this.backend.inActiveTenant(session, async (transaction, actor) =>
      declareDowntime(transaction, writers(transaction, actor, session).maintenance, {
        assetId: id as AssetId,
        cause: body.cause,
        startedAt: await instantOf(transaction, body.startedAt, 'startedAt'),
        plannedEndAt: body.plannedEndAt === null ? null : await instantOf(transaction, body.plannedEndAt, 'plannedEndAt'),
        note: body.note,
      }),
    );
    return { downtimeId };
  }

  @Post('downtimes/:id/end')
  @HttpCode(204)
  async end(
    @CurrentSession() session: Session,
    @Param('id', uuid) id: string,
    @Body(new Valid(downtimeEndRequest)) body: z.infer<typeof downtimeEndRequest>,
  ): Promise<void> {
    await this.backend.inActiveTenant(session, async (transaction, actor) =>
      endDowntime(transaction, writers(transaction, actor, session).maintenance, {
        downtimeId: id as DowntimeEventId,
        endedAt: await instantOf(transaction, body.endedAt, 'endedAt'),
        note: body.note,
      }),
    );
  }
}
