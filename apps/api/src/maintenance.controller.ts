// Anomalies, immobilisations et ordres de travail d'un actif (§11.6, §21). Les règles sont dans modules/maintenance
// et dans la base.
import { readAsset } from '@nexttransit/assets';
import {
  defectRequest,
  downtimeEndRequest,
  downtimeRequest,
  findingRequest,
  labourRequest,
  noPartsRequest,
  partRequest,
  rejectionRequest,
  releaseRequest,
  triageRequest,
  workOrderMoveRequest,
  workOrderRegisterQuery,
  defectsToHandleQuery,
  workOrderRequest,
  type DefectsToHandleResponse,
  type DefectToHandle,
  type MeasurementUnitsResponse,
  type OpenWorkOrder,
  type OpenWorkOrdersResponse,
  type StoppedAsset,
  type StoppedAssetsResponse,
  type WorkOrderMoveResponse,
} from '@nexttransit/contracts';
import { tenantLocalTime, type TenantTransaction } from '@nexttransit/database';
import type { AssetId, DefectId, DowntimeEventId, WorkOrderId } from '@nexttransit/domain';
import type { Session } from '@nexttransit/identity';
import {
  addFinding,
  addPart,
  declareDowntime,
  declareNoParts,
  endDowntime,
  listDefects,
  listDefectsToHandle,
  listDowntimes,
  listMeasurementUnits,
  listOpenOrders,
  listStoppedAssets,
  listSystems,
  listWorkOrders,
  moveSeenWorkOrder,
  moveWorkOrder,
  proposeWorkOrder,
  readWorkOrder,
  recordLabour,
  rejectDefect,
  releaseWorkOrder,
  reportDefect,
  triageDefect,
  type DefectRow,
  type OpenOrderRow,
  type StoppedRow,
} from '@nexttransit/maintenance';
import { settings } from '@nexttransit/settings';
import { happenedAt } from '@nexttransit/sync';
import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { CurrentSession } from './access.guard.js';
import { page, pageSize } from './assets.controller.js';
import { Backend } from './backend.js';
import { readers, writers } from './callers.js';
import { CurrentEntry, type SentEntry } from './entry.js';
import { Refusal } from './refusal.js';
import { Valid } from './valid.pipe.js';

const uuid = new Valid(z.uuid());

/** L'heure du geste sur le terrain, et si une personne doit la vérifier. */
async function gestureTime(transaction: TenantTransaction, entry: SentEntry | null): Promise<{ happenedAt: Date; timeDoubtful: boolean }> {
  const { clockToleranceMinutes: toleranceMinutes, heldDays } = settings.field;
  const { at, doubtful } = await happenedAt(transaction, entry?.held ?? null, { toleranceMinutes, heldDays });
  return { happenedAt: at, timeDoubtful: doubtful };
}

/** Une heure saisie se lit dans le fuseau du client ; une date qui n'existe pas nomme son champ. */
export async function instantOf(transaction: TenantTransaction, local: string, field: string): Promise<Date> {
  const at = await tenantLocalTime(transaction, local);
  if (!at) throw new Refusal(400, 'invalid_request', [field]);
  return at;
}

const iso = (at: Date | null) => at?.toISOString() ?? null;
export const orderLine = (row: OpenOrderRow): OpenWorkOrder => ({ ...row, since: row.since.toISOString(), stoppedSince: iso(row.stoppedSince) });
export const defectLine = (row: DefectRow): DefectToHandle => ({
  ...row,
  observedAt: row.observedAt.toISOString(),
  stoppedSince: iso(row.stoppedSince),
});
export const stoppedLine = (row: StoppedRow): StoppedAsset => ({
  ...row,
  startedAt: row.startedAt.toISOString(),
  plannedEndAt: iso(row.plannedEndAt),
});

@Controller()
export class MaintenanceController {
  constructor(@Inject(Backend) private readonly backend: Backend) {}

  /** Liste commune à tous les clients : toute personne qui a ouvert un client la lit. */
  @Get('asset-systems')
  async systems(@CurrentSession() session: Session) {
    return { items: await this.backend.inActiveTenant(session, (transaction) => listSystems(transaction)) };
  }

  /** Liste commune, comme celle des systèmes. */
  @Get('measurement-units')
  async units(@CurrentSession() session: Session): Promise<MeasurementUnitsResponse> {
    return { items: await this.backend.inActiveTenant(session, (transaction) => listMeasurementUnits(transaction)) };
  }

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
    @CurrentEntry() entry: SentEntry | null,
    @Param('id', uuid) id: string,
    @Body(new Valid(defectRequest)) body: z.infer<typeof defectRequest>,
  ) {
    return this.backend.receive(session, entry, { kind: 'DEFECT', content: [id, body] }, async (transaction, actor) =>
      reportDefect(transaction, writers(transaction, actor, session).maintenance, {
        assetId: id as AssetId,
        severity: body.severity,
        systemCode: body.systemCode,
        description: body.description,
        observedAt: await instantOf(transaction, body.observedAt, 'observedAt'),
        immobilize: body.immobilize,
        field: body.seenStop === undefined ? undefined : { seenStop: body.seenStop, ...(await gestureTime(transaction, entry)) },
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
        systemCode: body.systemCode,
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
    @CurrentEntry() entry: SentEntry | null,
    @Param('id', uuid) id: string,
    @Body(new Valid(downtimeRequest)) body: z.infer<typeof downtimeRequest>,
  ) {
    const downtimeId = await this.backend.receive(session, entry, { kind: 'DOWNTIME', content: [id, body] }, async (transaction, actor) =>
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

  @Get('assets/:id/work-orders')
  async workOrders(@CurrentSession() session: Session, @Param('id', uuid) id: string) {
    const rows = await this.backend.inActiveTenant(session, async (transaction, actor) => {
      const reader = readers(transaction, actor);
      await readAsset(transaction, reader.assets, id as AssetId);
      return listWorkOrders(transaction, reader.maintenance, id as AssetId, { limit: pageSize + 1 });
    });
    return page(rows);
  }

  @Post('assets/:id/work-orders')
  propose(
    @CurrentSession() session: Session,
    @CurrentEntry() entry: SentEntry | null,
    @Param('id', uuid) id: string,
    @Body(new Valid(workOrderRequest)) body: z.infer<typeof workOrderRequest>,
  ) {
    return this.backend.receive(session, entry, { kind: 'WORK_ORDER', content: [id, body] }, (transaction, actor) =>
      proposeWorkOrder(transaction, writers(transaction, actor, session).maintenance, {
        assetId: id as AssetId,
        kind: body.kind,
        description: body.description,
        defectIds: body.defectIds,
        servicePlanIds: body.servicePlanIds,
      }),
    );
  }

  /** Les ordres ouverts de tout le périmètre, ou ceux qui attendent un geste de la personne. */
  @Get('work-orders')
  orders(
    @CurrentSession() session: Session,
    @Query(new Valid(workOrderRegisterQuery)) { show }: z.infer<typeof workOrderRegisterQuery>,
  ): Promise<OpenWorkOrdersResponse> {
    return this.backend.inActiveTenant(session, async (transaction, actor) => {
      const reader = readers(transaction, actor);
      const { items, open, waiting } = await listOpenOrders(transaction, reader.maintenance, { show, limit: pageSize + 1 });
      const held = new Set(await reader.authorization.somewhere());
      return {
        items: items.slice(0, pageSize).map(orderLine),
        truncated: items.length > pageSize,
        open,
        waiting: {
          release: held.has('work_order.release') ? waiting.release : null,
          approve: held.has('work_order.manage') ? waiting.approve : null,
          work: held.has('work_order.execute') ? waiting.work : null,
        },
      };
    });
  }

  @Get('defects-to-handle')
  toHandle(@CurrentSession() session: Session, @Query(new Valid(defectsToHandleQuery)) { show }: z.infer<typeof defectsToHandleQuery>): Promise<DefectsToHandleResponse> {
    return this.backend.inActiveTenant(session, async (transaction, actor) => {
      const reader = readers(transaction, actor);
      const permissions = new Set(await reader.authorization.somewhere());
      const { waiting, items } = await listDefectsToHandle(transaction, reader.maintenance, { show, limit: pageSize });
      const total = show === 'all' ? waiting.triage + waiting.order : waiting[show];
      return {
        waiting: {
          triage: permissions.has('defect.triage') ? waiting.triage : null,
          order: permissions.has('work_order.propose') ? waiting.order : null,
        },
        items: items.map(defectLine),
        truncated: total > items.length,
      };
    });
  }

  @Get('stopped-assets')
  stopped(@CurrentSession() session: Session): Promise<StoppedAssetsResponse> {
    return this.backend.inActiveTenant(session, async (transaction, actor) => {
      const { total, items } = await listStoppedAssets(transaction, readers(transaction, actor).maintenance, { limit: pageSize });
      return { total, items: items.map(stoppedLine), truncated: total > items.length };
    });
  }

  @Get('work-orders/:id')
  workOrder(@CurrentSession() session: Session, @Param('id', uuid) id: string) {
    return this.backend.inActiveTenant(session, (transaction, actor) =>
      readWorkOrder(transaction, readers(transaction, actor).maintenance, id as WorkOrderId),
    );
  }

  @Post('work-orders/:id/status')
  @HttpCode(200)
  move(
    @CurrentSession() session: Session,
    @CurrentEntry() entry: SentEntry | null,
    @Param('id', uuid) id: string,
    @Body(new Valid(workOrderMoveRequest)) body: z.infer<typeof workOrderMoveRequest>,
  ): Promise<WorkOrderMoveResponse> {
    return this.backend.receive(session, entry, { kind: 'WORK_ORDER_STATUS', content: [id, body] }, async (transaction, actor) => {
      const caller = writers(transaction, actor, session).maintenance;
      const move = { workOrderId: id as WorkOrderId, to: body.to, reason: body.reason };
      if (body.seen === undefined) return moveWorkOrder(transaction, caller, move);
      const seen = { ...body.seen, ...(await gestureTime(transaction, entry)) };
      return moveSeenWorkOrder(transaction, caller, { ...move, seen });
    });
  }

  @Post('work-orders/:id/labour')
  @HttpCode(204)
  async labour(
    @CurrentSession() session: Session,
    @CurrentEntry() entry: SentEntry | null,
    @Param('id', uuid) id: string,
    @Body(new Valid(labourRequest)) body: z.infer<typeof labourRequest>,
  ): Promise<void> {
    await this.backend.receive(session, entry, { kind: 'LABOUR', content: [id, body] }, async (transaction, actor) =>
      recordLabour(transaction, writers(transaction, actor, session).maintenance, {
        workOrderId: id as WorkOrderId,
        startedAt: await instantOf(transaction, body.startedAt, 'startedAt'),
        endedAt: await instantOf(transaction, body.endedAt, 'endedAt'),
      }),
    );
  }

  @Post('work-orders/:id/parts')
  @HttpCode(204)
  async part(
    @CurrentSession() session: Session,
    @CurrentEntry() entry: SentEntry | null,
    @Param('id', uuid) id: string,
    @Body(new Valid(partRequest)) body: z.infer<typeof partRequest>,
  ): Promise<void> {
    await this.backend.receive(session, entry, { kind: 'PART', content: [id, body] }, (transaction, actor) =>
      addPart(transaction, writers(transaction, actor, session).maintenance, {
        workOrderId: id as WorkOrderId,
        designation: body.designation,
        quantity: body.quantity,
        supplier: body.supplier,
      }),
    );
  }

  @Post('work-orders/:id/no-parts')
  @HttpCode(204)
  async noParts(
    @CurrentSession() session: Session,
    @CurrentEntry() entry: SentEntry | null,
    @Param('id', uuid) id: string,
    @Body(new Valid(noPartsRequest)) body: z.infer<typeof noPartsRequest>,
  ): Promise<void> {
    await this.backend.receive(session, entry, { kind: 'NO_PARTS', content: [id, body] }, (transaction, actor) =>
      declareNoParts(transaction, writers(transaction, actor, session).maintenance, {
        workOrderId: id as WorkOrderId,
        reason: body.reason,
      }),
    );
  }

  @Post('work-orders/:id/findings')
  @HttpCode(204)
  async finding(
    @CurrentSession() session: Session,
    @CurrentEntry() entry: SentEntry | null,
    @Param('id', uuid) id: string,
    @Body(new Valid(findingRequest)) body: z.infer<typeof findingRequest>,
  ): Promise<void> {
    await this.backend.receive(session, entry, { kind: 'FINDING', content: [id, body] }, (transaction, actor) =>
      addFinding(transaction, writers(transaction, actor, session).maintenance, {
        workOrderId: id as WorkOrderId,
        cause: body.cause,
        confidence: body.confidence,
        systemCode: body.systemCode,
      }),
    );
  }

  @Post('work-orders/:id/release')
  @HttpCode(204)
  async release(
    @CurrentSession() session: Session,
    @Param('id', uuid) id: string,
    @Body(new Valid(releaseRequest)) body: z.infer<typeof releaseRequest>,
  ): Promise<void> {
    await this.backend.inActiveTenant(session, (transaction, actor) =>
      releaseWorkOrder(transaction, writers(transaction, actor, session).maintenance, {
        workOrderId: id as WorkOrderId,
        exceptionReason: body.exceptionReason,
        note: body.note,
      }),
    );
  }
}
