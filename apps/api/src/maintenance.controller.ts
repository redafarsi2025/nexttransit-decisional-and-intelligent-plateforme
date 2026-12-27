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
  workOrderRequest,
  type MeasurementUnitsResponse,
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
  listDowntimes,
  listMeasurementUnits,
  listSystems,
  listWorkOrders,
  moveWorkOrder,
  proposeWorkOrder,
  readWorkOrder,
  recordLabour,
  rejectDefect,
  releaseWorkOrder,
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
export async function instantOf(transaction: TenantTransaction, local: string, field: string): Promise<Date> {
  const at = await tenantLocalTime(transaction, local);
  if (!at) throw new Refusal(400, 'invalid_request', [field]);
  return at;
}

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
    @Param('id', uuid) id: string,
    @Body(new Valid(defectRequest)) body: z.infer<typeof defectRequest>,
  ) {
    return this.backend.inActiveTenant(session, async (transaction, actor) =>
      reportDefect(transaction, writers(transaction, actor, session).maintenance, {
        assetId: id as AssetId,
        severity: body.severity,
        systemCode: body.systemCode,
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
    @Param('id', uuid) id: string,
    @Body(new Valid(workOrderRequest)) body: z.infer<typeof workOrderRequest>,
  ) {
    return this.backend.inActiveTenant(session, (transaction, actor) =>
      proposeWorkOrder(transaction, writers(transaction, actor, session).maintenance, {
        assetId: id as AssetId,
        kind: body.kind,
        description: body.description,
        defectIds: body.defectIds,
        servicePlanIds: body.servicePlanIds,
      }),
    );
  }

  @Get('work-orders/:id')
  workOrder(@CurrentSession() session: Session, @Param('id', uuid) id: string) {
    return this.backend.inActiveTenant(session, (transaction, actor) =>
      readWorkOrder(transaction, readers(transaction, actor).maintenance, id as WorkOrderId),
    );
  }

  @Post('work-orders/:id/status')
  @HttpCode(204)
  async move(
    @CurrentSession() session: Session,
    @Param('id', uuid) id: string,
    @Body(new Valid(workOrderMoveRequest)) body: z.infer<typeof workOrderMoveRequest>,
  ): Promise<void> {
    await this.backend.inActiveTenant(session, (transaction, actor) =>
      moveWorkOrder(transaction, writers(transaction, actor, session).maintenance, {
        workOrderId: id as WorkOrderId,
        to: body.to,
        reason: body.reason,
      }),
    );
  }

  @Post('work-orders/:id/labour')
  @HttpCode(204)
  async labour(
    @CurrentSession() session: Session,
    @Param('id', uuid) id: string,
    @Body(new Valid(labourRequest)) body: z.infer<typeof labourRequest>,
  ): Promise<void> {
    await this.backend.inActiveTenant(session, async (transaction, actor) =>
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
    @Param('id', uuid) id: string,
    @Body(new Valid(partRequest)) body: z.infer<typeof partRequest>,
  ): Promise<void> {
    await this.backend.inActiveTenant(session, (transaction, actor) =>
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
    @Param('id', uuid) id: string,
    @Body(new Valid(noPartsRequest)) body: z.infer<typeof noPartsRequest>,
  ): Promise<void> {
    await this.backend.inActiveTenant(session, (transaction, actor) =>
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
    @Param('id', uuid) id: string,
    @Body(new Valid(findingRequest)) body: z.infer<typeof findingRequest>,
  ): Promise<void> {
    await this.backend.inActiveTenant(session, (transaction, actor) =>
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
