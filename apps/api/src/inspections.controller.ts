// Inspections mesurées (mission 3.6) : points de mesure, limites du client, mesures prises à la main. Lire demande
// `asset.read` ; mesurer, `inspection.record` ; fixer une limite, `inspection_limit.manage`. Le compteur relevé pendant
// l'inspection s'écrit dans le module des actifs, dans la même transaction : tout est gardé, ou rien.
import { readAsset, readingsAt, recordReading } from '@nexttransit/assets';
import {
  discardMeasurementRequest,
  inspectionLimitRequest,
  inspectionLimitReturnRequest,
  inspectionRequest,
  measurementPointRequest,
  measurementWatchQuery,
  type AssetInspectionsResponse,
  type DiscardMeasurementResponse,
  type InspectionRecordedResponse,
  type MeasurementPointsResponse,
  type MeasurementWatchResponse,
} from '@nexttransit/contracts';
import type { AssetId, InspectionMeasurementId, MeasurementPointId } from '@nexttransit/domain';
import type { Session } from '@nexttransit/identity';
import {
  createMeasurementPoint,
  discardMeasurement,
  followedPointsOf,
  listInspections,
  listMeasurementPoints,
  measurementsToWatch,
  recordInspection,
  retireMeasurementPoint,
  returnToClassLimits,
  setInspectionLimit,
  type Followed,
} from '@nexttransit/maintenance';
import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { CurrentSession } from './access.guard.js';
import { pageSize } from './assets.controller.js';
import { Backend } from './backend.js';
import { readers, writers } from './callers.js';
import { CurrentEntry, type SentEntry } from './entry.js';
import { instantOf } from './maintenance.controller.js';
import { Valid } from './valid.pipe.js';

const uuid = new Valid(z.uuid());
const followed = <T extends Followed>(one: T) => ({
  ...one,
  latest: one.latest && { ...one.latest, measuredAt: one.latest.measuredAt.toISOString() },
});

@Controller()
export class InspectionsController {
  constructor(@Inject(Backend) private readonly backend: Backend) {}

  @Get('measurement-points')
  points(@CurrentSession() session: Session): Promise<MeasurementPointsResponse> {
    return this.backend.inActiveTenant(session, async (transaction, actor) => {
      const { canManage, items } = await listMeasurementPoints(transaction, readers(transaction, actor).maintenance);
      return { canManage, items: items.map((point) => ({ ...point, changedAt: point.changedAt?.toISOString() ?? null })) };
    });
  }

  @Post('measurement-points')
  async createPoint(
    @CurrentSession() session: Session,
    @Body(new Valid(measurementPointRequest)) body: z.infer<typeof measurementPointRequest>,
  ) {
    const pointId = await this.backend.inActiveTenant(session, (transaction, actor) =>
      createMeasurementPoint(transaction, writers(transaction, actor, session).maintenance, body),
    );
    return { pointId };
  }

  @Post('measurement-points/:id/limits')
  @HttpCode(204)
  async limits(
    @CurrentSession() session: Session,
    @Param('id', uuid) id: string,
    @Body(new Valid(inspectionLimitRequest)) body: z.infer<typeof inspectionLimitRequest>,
  ): Promise<void> {
    await this.backend.inActiveTenant(session, (transaction, actor) =>
      setInspectionLimit(transaction, writers(transaction, actor, session).maintenance, { pointId: id as MeasurementPointId, ...body }),
    );
  }

  @Post('measurement-points/:id/limits/return')
  @HttpCode(204)
  async backToClass(
    @CurrentSession() session: Session,
    @Param('id', uuid) id: string,
    @Body(new Valid(inspectionLimitReturnRequest)) body: z.infer<typeof inspectionLimitReturnRequest>,
  ): Promise<void> {
    await this.backend.inActiveTenant(session, (transaction, actor) =>
      returnToClassLimits(transaction, writers(transaction, actor, session).maintenance, { pointId: id as MeasurementPointId, ...body }),
    );
  }

  @Post('measurement-points/:id/retire')
  @HttpCode(204)
  async retire(@CurrentSession() session: Session, @Param('id', uuid) id: string): Promise<void> {
    await this.backend.inActiveTenant(session, (transaction, actor) =>
      retireMeasurementPoint(transaction, writers(transaction, actor, session).maintenance, id as MeasurementPointId),
    );
  }

  @Get('measurements-to-watch')
  watch(
    @CurrentSession() session: Session,
    @Query(new Valid(measurementWatchQuery)) { watch, page }: z.infer<typeof measurementWatchQuery>,
  ): Promise<MeasurementWatchResponse> {
    return this.backend.inActiveTenant(session, async (transaction, actor) => {
      const { counts, points, total, items } = await measurementsToWatch(transaction, readers(transaction, actor).maintenance, {
        watch: watch ?? null,
        limit: pageSize,
        offset: (page - 1) * pageSize,
      });
      return { counts, points, watch: watch ?? null, items: items.map(followed), page, pages: Math.max(1, Math.ceil(total / pageSize)) };
    });
  }

  @Get('assets/:id/inspections')
  inspections(@CurrentSession() session: Session, @Param('id', uuid) id: string): Promise<AssetInspectionsResponse> {
    return this.backend.inActiveTenant(session, async (transaction, actor) => {
      const reader = readers(transaction, actor);
      // Un actif invisible répond comme un actif inexistant.
      const asset = await readAsset(transaction, reader.assets, id as AssetId);
      const open = asset.lifecycle !== 'RETIRED' && actor.kind === 'MEMBER';
      const found = await listInspections(transaction, reader.maintenance, id as AssetId, { limit: pageSize + 1 });
      const shown = found.slice(0, pageSize);
      const readings = await readingsAt(transaction, reader.assets, id as AssetId, shown.map(({ inspectedAt }) => inspectedAt));
      return {
        canRecord: open && (await reader.maintenance.can('inspection.record', asset.siteNodeId)),
        canManage: open && (await reader.maintenance.can('inspection_limit.manage', asset.siteNodeId)),
        meters: open && (await reader.assets.can('meter.record', asset.siteNodeId)) ? asset.meters.map(({ kind }) => kind) : [],
        points: (await followedPointsOf(transaction, reader.maintenance, id as AssetId)).map(followed),
        inspections: shown.map((inspection) => ({
          ...inspection,
          inspectedAt: inspection.inspectedAt.toISOString(),
          readings: readings
            .filter(({ readAt }) => readAt.getTime() === inspection.inspectedAt.getTime())
            .map(({ kind, value, quality }) => ({ kind, value, quality })),
          measurements: inspection.measurements.map((measurement) => ({
            ...measurement,
            discarded: measurement.discarded && { ...measurement.discarded, at: measurement.discarded.at.toISOString() },
          })),
        })),
        truncated: found.length > pageSize,
      };
    });
  }

  @Post('assets/:id/inspections')
  record(
    @CurrentSession() session: Session,
    @CurrentEntry() entry: SentEntry | null,
    @Param('id', uuid) id: string,
    @Body(new Valid(inspectionRequest)) { inspectedAt, note, measurements, readings }: z.infer<typeof inspectionRequest>,
  ): Promise<InspectionRecordedResponse> {
    return this.backend.receive(session, entry, { kind: 'INSPECTION', content: [id, inspectedAt, note, measurements, readings] }, async (transaction, actor) => {
      const writer = writers(transaction, actor, session);
      const at = await instantOf(transaction, inspectedAt, 'inspectedAt');
      const recorded = await recordInspection(transaction, writer.maintenance, { assetId: id as AssetId, inspectedAt: at, note, measurements });
      const kept: InspectionRecordedResponse['readings'] = [];
      for (const { kind, value } of readings) {
        const { quality } = await recordReading(transaction, writer.assets, { assetId: id as AssetId, kind, value, readAt: at });
        kept.push({ kind, quality });
      }
      return { ...recorded, readings: kept };
    });
  }

  @Post('inspection-measurements/:id/discard')
  async discard(
    @CurrentSession() session: Session,
    @Param('id', uuid) id: string,
    @Body(new Valid(discardMeasurementRequest)) body: z.infer<typeof discardMeasurementRequest>,
  ): Promise<DiscardMeasurementResponse> {
    const corrected = await this.backend.inActiveTenant(session, (transaction, actor) =>
      discardMeasurement(transaction, writers(transaction, actor, session).maintenance, {
        measurementId: id as InspectionMeasurementId,
        ...body,
      }),
    );
    return { corrected };
  }
}
