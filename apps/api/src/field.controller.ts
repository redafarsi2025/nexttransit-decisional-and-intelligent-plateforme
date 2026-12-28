// Saisie sans réseau (§9.6, mission 3.8) : ce que le téléphone garde pour travailler, ses photos reçues par morceaux, et
// ce qu'une personne doit trancher. Les saisies elles-mêmes prennent les routes ordinaires, avec leur identifiant.
import { listAssets, readAsset } from '@nexttransit/assets';
import {
  defectDoubleRequest,
  fieldConflictRequest,
  uploadPartRequest,
  type FieldResponse,
  type ToSettleResponse,
} from '@nexttransit/contracts';
import { tenantTimeZone } from '@nexttransit/database';
import type { AssetId, DefectDoubleId, FieldConflictId, OrgNodeId } from '@nexttransit/domain';
import type { Session } from '@nexttransit/identity';
import {
  demandFieldFiles,
  fieldAssets,
  fieldWork,
  listMeasurementUnits,
  listSystems,
  listToSettle,
  settleConflict,
  settleDouble,
} from '@nexttransit/maintenance';
import { settings } from '@nexttransit/settings';
import { databaseNow, receivedBytes, receivePart } from '@nexttransit/sync';
import { Body, Controller, Get, HttpCode, Inject, Ip, Param, Post } from '@nestjs/common';
import { z } from 'zod';
import { CurrentSession } from './access.guard.js';
import { pageSize } from './assets.controller.js';
import { Backend } from './backend.js';
import { readers, writers } from './callers.js';
import { Limits } from './limits.js';
import { instantOf } from './maintenance.controller.js';
import { Valid } from './valid.pipe.js';

const uuid = new Valid(z.uuid());
/** Reçoit un morceau de fichier : son corps dépasse la limite des formulaires. */
export const uploadPartRoute = { method: 'POST', url: '/uploads/:id/parts' } as const;
export const partBytes = settings.field.partKibibytes * 1024;

@Controller()
export class FieldController {
  constructor(
    @Inject(Backend) private readonly backend: Backend,
    @Inject(Limits) private readonly limits: Limits,
  ) {}

  /** Ce qu'il faut pour saisir sans réseau : rien d'autre, car un téléphone se perd. Ni nom, ni montant. */
  @Get('field')
  field(@CurrentSession() session: Session): Promise<FieldResponse> {
    return this.backend.inActiveTenant(session, async (transaction, actor) => {
      // Un accès support n'écrit pas chez le client : il n'a rien à garder.
      const { membershipId } = writers(transaction, actor, session).uploads;
      const reader = readers(transaction, actor);
      const limits = settings.field;
      const found = await listAssets(transaction, reader.assets, { limit: limits.assets + 1 });
      const shown = found.slice(0, limits.assets).filter(({ lifecycle }) => lifecycle !== 'RETIRED');
      const state = await fieldAssets(transaction, shown.map(({ id }) => id));
      const rights = new Map<OrgNodeId, FieldResponse['assets'][number]['can']>();
      const rightsAt = async (site: OrgNodeId) => {
        const known = rights.get(site) ?? {
          report: await reader.maintenance.can('defect.report', site),
          stop: await reader.maintenance.can('downtime.declare', site),
          read: await reader.assets.can('meter.record', site),
          inspect: await reader.maintenance.can('inspection.record', site),
        };
        rights.set(site, known);
        return known;
      };
      const assets: FieldResponse['assets'] = [];
      for (const asset of shown) {
        const now = state.get(asset.id);
        if (!now) continue;
        assets.push({
          id: asset.id,
          code: asset.internalCode,
          classId: asset.classId,
          className: asset.className,
          siteName: asset.siteName,
          lifecycle: asset.lifecycle,
          can: await rightsAt(asset.siteNodeId),
          meters: asset.meters.map((meter) => ({ ...meter, lastReadAt: meter.lastReadAt?.toISOString() ?? null })),
          stopVersion: now.stopVersion,
          stoppedSince: now.stoppedSince?.toISOString() ?? null,
          openDefects: now.openDefects,
        });
      }
      const work = await fieldWork(transaction, reader.maintenance, { limit: limits.workOrders + 1 });
      const classes = new Set(assets.map(({ classId }) => classId));
      return {
        author: membershipId,
        serverTime: (await databaseNow(transaction)).toISOString(),
        keepDays: settings.accounts.sessionLifetimeDays,
        timeZone: await tenantTimeZone(transaction),
        maxFileBytes: this.backend.files.maxBytes,
        partBytes,
        systems: await listSystems(transaction),
        units: await listMeasurementUnits(transaction),
        points: work.points.filter(({ classId }) => classes.has(classId)),
        assets,
        workOrders: work.workOrders.slice(0, limits.workOrders),
        truncated: found.length > limits.assets || work.workOrders.length > limits.workOrders,
      };
    });
  }

  /** Où reprendre l'envoi d'un fichier. */
  @Get('uploads/:id')
  async upload(@CurrentSession() session: Session, @Param('id', uuid) id: string) {
    const received = await this.backend.inActiveTenant(session, (transaction, actor) =>
      receivedBytes(transaction, writers(transaction, actor, session).uploads, id),
    );
    return { received };
  }

  @Post('uploads/:id/parts')
  @HttpCode(200)
  async part(
    @CurrentSession() session: Session,
    @Ip() ip: string,
    @Param('id', uuid) id: string,
    @Body(new Valid(uploadPartRequest)) { startsAt, content }: z.infer<typeof uploadPartRequest>,
  ) {
    await this.limits.spend('uploadPart', ip, session.userId);
    const { partKeepDays: keepDays, pendingFiles, partMinimumKibibytes, pendingTenantMebibytes } = settings.field;
    const received = await this.backend.inActiveTenant(session, async (transaction, actor) => {
      const { uploads, maintenance } = writers(transaction, actor, session);
      await demandFieldFiles(transaction, maintenance);
      return receivePart(
        transaction,
        uploads,
        { uploadId: id, startsAt, bytes: Buffer.from(content, 'base64') },
        {
          maxBytes: this.backend.files.maxBytes,
          minimumBytes: partMinimumKibibytes * 1024,
          pendingFiles,
          tenantBytes: pendingTenantMebibytes * 1024 * 1024,
          keepDays,
        },
      );
    });
    return { received };
  }

  @Get('to-settle')
  toSettle(@CurrentSession() session: Session): Promise<ToSettleResponse> {
    return this.backend.inActiveTenant(session, (transaction, actor) =>
      listToSettle(transaction, readers(transaction, actor).maintenance, { assetId: null, limit: pageSize }),
    );
  }

  @Get('assets/:id/to-settle')
  toSettleOnAsset(@CurrentSession() session: Session, @Param('id', uuid) id: string): Promise<ToSettleResponse> {
    return this.backend.inActiveTenant(session, async (transaction, actor) => {
      const reader = readers(transaction, actor);
      // Un actif invisible répond comme un actif inexistant.
      await readAsset(transaction, reader.assets, id as AssetId);
      return listToSettle(transaction, reader.maintenance, { assetId: id as AssetId, limit: pageSize });
    });
  }

  @Post('field-conflicts/:id/settle')
  @HttpCode(204)
  async settle(
    @CurrentSession() session: Session,
    @Param('id', uuid) id: string,
    @Body(new Valid(fieldConflictRequest)) { outcome, startedAt }: z.infer<typeof fieldConflictRequest>,
  ): Promise<void> {
    await this.backend.inActiveTenant(session, async (transaction, actor) =>
      settleConflict(transaction, writers(transaction, actor, session).maintenance, {
        conflictId: id as FieldConflictId,
        outcome,
        startedAt: startedAt === null ? null : await instantOf(transaction, startedAt, 'startedAt'),
      }),
    );
  }

  @Post('defect-doubles/:id/settle')
  @HttpCode(204)
  async settleDouble(
    @CurrentSession() session: Session,
    @Param('id', uuid) id: string,
    @Body(new Valid(defectDoubleRequest)) { verdict, reason }: z.infer<typeof defectDoubleRequest>,
  ): Promise<void> {
    await this.backend.inActiveTenant(session, (transaction, actor) =>
      settleDouble(transaction, writers(transaction, actor, session).maintenance, { doubleId: id as DefectDoubleId, verdict, reason }),
    );
  }
}
