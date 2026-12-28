// Registre des actifs, classes et relevés de compteur, saisis à la main (§20, §21). Les règles sont dans modules/assets.
import {
  activateAsset,
  createClass,
  listAssets,
  listClasses,
  listReadings,
  readAsset,
  recordReading,
  registerAsset,
  retireAsset,
  setDailyMaximum,
} from '@nexttransit/assets';
import { assetClassRequest, assetRequest, dailyMaximumRequest, readingRequest, retirementRequest } from '@nexttransit/contracts';
import { tenantLocalTime, type TenantTransaction } from '@nexttransit/database';
import type { AssetClassId, AssetId } from '@nexttransit/domain';
import type { Session } from '@nexttransit/identity';
import { settings } from '@nexttransit/settings';
import { Body, Controller, Get, HttpCode, Inject, Param, Post } from '@nestjs/common';
import { z } from 'zod';
import { CurrentSession } from './access.guard.js';
import { Backend } from './backend.js';
import { readers, writers } from './callers.js';
import { CurrentEntry, type SentEntry } from './entry.js';
import { Refusal } from './refusal.js';
import { Valid } from './valid.pipe.js';

const uuid = new Valid(z.uuid());

/** Taille d'une page de liste : une limite technique de la réponse, pas une règle métier. Au-delà, `truncated`. */
export const { pageSize } = settings.api;

/** Rend la page et dit s'il en reste : une ligne de plus est lue pour le savoir. */
export function page<T>(rows: T[]): { items: T[]; truncated: boolean } {
  return { items: rows.slice(0, pageSize), truncated: rows.length > pageSize };
}

/** Une heure saisie se lit dans le fuseau du client ; une date qui n'existe pas nomme son champ. */
export async function instantOf(transaction: TenantTransaction, local: string, field: string): Promise<Date> {
  const at = await tenantLocalTime(transaction, local);
  if (!at) throw new Refusal(400, 'invalid_request', [field]);
  return at;
}

@Controller()
export class AssetsController {
  constructor(@Inject(Backend) private readonly backend: Backend) {}

  @Get('asset-classes')
  classes(@CurrentSession() session: Session) {
    return this.backend.inActiveTenant(session, (transaction, actor) =>
      listClasses(transaction, readers(transaction, actor).assets),
    );
  }

  @Post('asset-classes')
  async createClass(
    @CurrentSession() session: Session,
    @Body(new Valid(assetClassRequest)) body: z.infer<typeof assetClassRequest>,
  ) {
    const classId = await this.backend.inActiveTenant(session, (transaction, actor) =>
      createClass(transaction, writers(transaction, actor, session).assets, body),
    );
    return { classId };
  }

  @Post('asset-classes/:id/daily-maximum')
  @HttpCode(204)
  async dailyMaximum(
    @CurrentSession() session: Session,
    @Param('id', uuid) id: string,
    @Body(new Valid(dailyMaximumRequest)) body: z.infer<typeof dailyMaximumRequest>,
  ): Promise<void> {
    await this.backend.inActiveTenant(session, (transaction, actor) =>
      setDailyMaximum(transaction, writers(transaction, actor, session).assets, {
        classId: id as AssetClassId,
        ...body,
      }),
    );
  }

  @Get('assets')
  async assets(@CurrentSession() session: Session) {
    const rows = await this.backend.inActiveTenant(session, (transaction, actor) =>
      listAssets(transaction, readers(transaction, actor).assets, { limit: pageSize + 1 }),
    );
    return page(rows);
  }

  @Post('assets')
  async register(@CurrentSession() session: Session, @Body(new Valid(assetRequest)) body: z.infer<typeof assetRequest>) {
    return this.backend.inActiveTenant(session, async (transaction, actor) => {
      const readings = [];
      for (const [index, { kind, value, readAt }] of body.readings.entries()) {
        readings.push({ kind, value, readAt: await instantOf(transaction, readAt, `readings.${String(index)}.readAt`) });
      }
      return registerAsset(transaction, writers(transaction, actor, session).assets, {
        siteNodeId: body.siteNodeId,
        classId: body.classId,
        internalCode: body.internalCode,
        identifiers: body.identifiers,
        make: body.make,
        model: body.model,
        modelYear: body.modelYear,
        commissionedOn: body.commissionedOn,
        readings,
      });
    });
  }

  @Get('assets/:id')
  asset(@CurrentSession() session: Session, @Param('id', uuid) id: string) {
    return this.backend.inActiveTenant(session, (transaction, actor) =>
      readAsset(transaction, readers(transaction, actor).assets, id as AssetId),
    );
  }

  @Post('assets/:id/activate')
  @HttpCode(204)
  async activate(@CurrentSession() session: Session, @Param('id', uuid) id: string): Promise<void> {
    await this.backend.inActiveTenant(session, (transaction, actor) =>
      activateAsset(transaction, writers(transaction, actor, session).assets, id as AssetId),
    );
  }

  @Post('assets/:id/retire')
  @HttpCode(204)
  async retire(
    @CurrentSession() session: Session,
    @Param('id', uuid) id: string,
    @Body(new Valid(retirementRequest)) { exitedOn }: z.infer<typeof retirementRequest>,
  ): Promise<void> {
    await this.backend.inActiveTenant(session, (transaction, actor) =>
      retireAsset(transaction, writers(transaction, actor, session).assets, id as AssetId, exitedOn),
    );
  }

  @Get('assets/:id/readings')
  async readings(@CurrentSession() session: Session, @Param('id', uuid) id: string) {
    const rows = await this.backend.inActiveTenant(session, async (transaction, actor) => {
      const reader = readers(transaction, actor).assets;
      // Un actif invisible répond comme un actif inexistant, même sans relevé.
      await readAsset(transaction, reader, id as AssetId);
      return listReadings(transaction, reader, id as AssetId, { limit: pageSize + 1 });
    });
    return page(rows);
  }

  @Post('assets/:id/readings')
  record(
    @CurrentSession() session: Session,
    @CurrentEntry() entry: SentEntry | null,
    @Param('id', uuid) id: string,
    @Body(new Valid(readingRequest)) { kind, value, readAt }: z.infer<typeof readingRequest>,
  ) {
    return this.backend.receive(session, entry, { kind: 'READING', content: [id, kind, value, readAt] }, async (transaction, actor) =>
      recordReading(transaction, writers(transaction, actor, session).assets, {
        assetId: id as AssetId,
        kind,
        value,
        readAt: await instantOf(transaction, readAt, 'readAt'),
      }),
    );
  }
}
