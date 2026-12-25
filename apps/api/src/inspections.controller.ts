// Inspections mesurées (étape 3, mission 3.6).
import {
  discardMeasurementRequest,
  inspectionLimitRequest,
  inspectionMeasurementRequest,
  type InspectionLimitResponse,
  type InspectionLimitsListResponse,
  type InspectionMeasurementResponse,
  type InspectionMeasurementsListResponse,
} from '@nexttransit/contracts';
import type { AssetId, InspectionMeasurementId } from '@nexttransit/domain';
import type { Session } from '@nexttransit/identity';
import {
  discardInspectionMeasurement,
  listInspectionLimits,
  listInspectionMeasurements,
  recordInspectionMeasurement,
  setInspectionLimit,
} from '@nexttransit/maintenance';
import { Body, Controller, Get, HttpCode, Inject, Param, Post } from '@nestjs/common';
import { z } from 'zod';
import { CurrentSession } from './access.guard.js';
import { pageSize } from './assets.controller.js';
import { Backend } from './backend.js';
import { readers, writers } from './callers.js';
import { instantOf } from './maintenance.controller.js';
import { Valid } from './valid.pipe.js';

const uuid = new Valid(z.uuid());

@Controller()
export class InspectionsController {
  constructor(@Inject(Backend) private readonly backend: Backend) {}

  @Get('inspection-limits')
  listLimits(@CurrentSession() session: Session): Promise<InspectionLimitsListResponse> {
    return this.backend.inActiveTenant(session, async (transaction, actor) => {
      const items = await listInspectionLimits(transaction, readers(transaction, actor).maintenance);
      return {
        items: items.map((item) => ({ ...item, createdAt: item.createdAt.toISOString() })),
      };
    });
  }

  @Post('inspection-limits')
  async createLimit(
    @CurrentSession() session: Session,
    @Body(new Valid(inspectionLimitRequest)) body: z.infer<typeof inspectionLimitRequest>,
  ): Promise<InspectionLimitResponse> {
    const limitId = await this.backend.inActiveTenant(session, (transaction, actor) =>
      setInspectionLimit(transaction, writers(transaction, actor, session).maintenance, body),
    );
    return { limitId };
  }

  @Get('assets/:id/inspections')
  listMeasurements(
    @CurrentSession() session: Session,
    @Param('id', uuid) id: string,
  ): Promise<InspectionMeasurementsListResponse> {
    return this.backend.inActiveTenant(session, async (transaction, actor) => {
      const { items, truncated } = await listInspectionMeasurements(
        transaction,
        readers(transaction, actor).maintenance,
        id as AssetId,
        pageSize,
      );
      return {
        items: items.map((item) => ({
          ...item,
          measuredAt: item.measuredAt.toISOString(),
          recordedAt: item.recordedAt.toISOString(),
          discardedAt: item.discardedAt?.toISOString() ?? null,
        })),
        truncated,
      };
    });
  }

  @Post('assets/:id/inspections')
  record(
    @CurrentSession() session: Session,
    @Param('id', uuid) id: string,
    @Body(new Valid(inspectionMeasurementRequest)) body: z.infer<typeof inspectionMeasurementRequest>,
  ): Promise<InspectionMeasurementResponse> {
    return this.backend.inActiveTenant(session, async (transaction, actor) =>
      recordInspectionMeasurement(transaction, writers(transaction, actor, session).maintenance, id as AssetId, {
        ...body,
        measuredAt: await instantOf(transaction, body.measuredAt, 'measuredAt'),
        measuredDay: body.measuredAt.slice(0, 10),
      }),
    );
  }

  @Post('inspections/:id/discard')
  @HttpCode(204)
  async discard(
    @CurrentSession() session: Session,
    @Param('id', uuid) id: string,
    @Body(new Valid(discardMeasurementRequest)) { reason }: z.infer<typeof discardMeasurementRequest>,
  ): Promise<void> {
    await this.backend.inActiveTenant(session, (transaction, actor) =>
      discardInspectionMeasurement(
        transaction,
        writers(transaction, actor, session).maintenance,
        id as InspectionMeasurementId,
        reason,
      ),
    );
  }
}
