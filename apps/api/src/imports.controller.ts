// Centre d'import (§9.8) : sources, dépôt d'un fichier CSV, colonnes, contrôle, exclusion, publication, rejet.
// Les règles sont dans modules/ingestion ; le registre de leur nature reçoit les lignes publiées :
// modules/assets pour les actifs, les relevés et les dépenses, modules/commercial pour les tiers et les contrats.
import { assetImportRegistry } from '@nexttransit/assets';
import { commercialImportRegistry } from '@nexttransit/commercial';
import {
  depositRequest,
  mappingRequest,
  publicationRequest,
  reasonRequest,
  recordsQuery,
  sourceRequest,
  type ImportRegistry,
  type RegistryBatch,
} from '@nexttransit/contracts';
import type { TenantTransaction } from '@nexttransit/database';
import type { IngestionBatchId, SourceRecordId } from '@nexttransit/domain';
import type { Session } from '@nexttransit/identity';
import {
  checkBatch,
  createSource,
  depositFile,
  excludeRecord,
  kinds,
  listBatches,
  listRecords,
  listSources,
  mapColumns,
  publishBatch,
  readBatch,
  readMapping,
  rejectBatch,
} from '@nexttransit/ingestion';
import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { CurrentSession } from './access.guard.js';
import { page, pageSize } from './assets.controller.js';
import { Backend } from './backend.js';
import { readers, writers } from './callers.js';
import { Valid } from './valid.pipe.js';

const uuid = new Valid(z.uuid());

/** Seule route qui reçoit un fichier : son corps peut dépasser la limite des formulaires. */
export const depositRoute = { method: 'POST', url: '/import/batches' } as const;

/** Chaque nature de fichier va au registre de son module. */
function registryOf(caller: ReturnType<typeof writers>): ImportRegistry<TenantTransaction> {
  const assets = assetImportRegistry(caller.assets);
  const commercial = commercialImportRegistry(caller.contracts);
  const of = (kind: RegistryBatch['kind']) => (kind === 'THIRD_PARTY' || kind === 'CONTRACT' ? commercial : assets);
  return {
    review: (transaction, batch, rows) => of(batch.kind).review(transaction, batch, rows),
    standing: (transaction, kind, records) => of(kind).standing(transaction, kind, records),
    apply: (transaction, batch, rows) => of(batch.kind).apply(transaction, batch, rows),
  };
}

@Controller('import')
export class ImportsController {
  constructor(@Inject(Backend) private readonly backend: Backend) {}

  @Get('sources')
  sources(@CurrentSession() session: Session) {
    return this.backend.inActiveTenant(session, (transaction, actor) => {
      const { authorization, imports } = readers(transaction, actor);
      return listSources(transaction, imports, authorization.visibleNodes('import.read'));
    });
  }

  /** La personne qui crée la source en répond (§9.10). */
  @Post('sources')
  async createSource(
    @CurrentSession() session: Session,
    @Body(new Valid(sourceRequest)) { name, sourceLevel }: z.infer<typeof sourceRequest>,
  ) {
    const sourceId = await this.backend.inActiveTenant(session, (transaction, actor) => {
      const caller = writers(transaction, actor, session).imports;
      return createSource(transaction, caller, { name, sourceLevel, ownerId: caller.membershipId, expectedEvery: null });
    });
    return { sourceId };
  }

  @Get('batches')
  batches(@CurrentSession() session: Session) {
    return this.backend.inActiveTenant(session, (transaction, actor) => {
      const { authorization } = readers(transaction, actor);
      return listBatches(transaction, authorization.visibleNodes);
    });
  }

  @Post('batches')
  async deposit(@CurrentSession() session: Session, @Body(new Valid(depositRequest)) body: z.infer<typeof depositRequest>) {
    const deposit = await this.backend.inActiveTenant(session, (transaction, actor) =>
      depositFile(
        transaction,
        writers(transaction, actor, session).imports,
        {
          sourceId: body.sourceId,
          kind: body.kind,
          legalEntityId: body.legalEntityId,
          siteNodeId: body.siteNodeId,
          fileName: body.fileName,
          bytes: Buffer.from(body.content, 'base64'),
        },
        this.backend.importLimits,
      ),
    );
    return { batchId: deposit.batchId, rowCount: deposit.rowCount };
  }

  @Get('batches/:id')
  batch(@CurrentSession() session: Session, @Param('id', uuid) id: string) {
    return this.backend.inActiveTenant(session, async (transaction, actor) => {
      const reader = readers(transaction, actor).imports;
      const batch = await readBatch(transaction, reader, id as IngestionBatchId);
      const fields = Object.entries(kinds[batch.kind].fields).map(([name, { required }]) => ({
        name,
        required: required === true,
      }));
      return { ...batch, fields, mapping: await readMapping(transaction, reader, id as IngestionBatchId) };
    });
  }

  @Post('batches/:id/mapping')
  @HttpCode(204)
  async map(
    @CurrentSession() session: Session,
    @Param('id', uuid) id: string,
    @Body(new Valid(mappingRequest)) mapping: z.infer<typeof mappingRequest>,
  ): Promise<void> {
    await this.backend.inActiveTenant(session, (transaction, actor) =>
      mapColumns(transaction, writers(transaction, actor, session).imports, id as IngestionBatchId, mapping),
    );
  }

  @Post('batches/:id/check')
  check(@CurrentSession() session: Session, @Param('id', uuid) id: string) {
    return this.backend.inActiveTenant(session, (transaction, actor) => {
      const caller = writers(transaction, actor, session);
      return checkBatch(transaction, caller.imports, id as IngestionBatchId, registryOf(caller));
    });
  }

  @Get('batches/:id/records')
  async records(
    @CurrentSession() session: Session,
    @Param('id', uuid) id: string,
    @Query(new Valid(recordsQuery)) { status, after }: z.infer<typeof recordsQuery>,
  ) {
    const rows = await this.backend.inActiveTenant(session, (transaction, actor) =>
      listRecords(transaction, readers(transaction, actor).imports, id as IngestionBatchId, {
        ...(status && { statuses: [status] }),
        ...(after !== undefined && { afterRow: after }),
        limit: pageSize + 1,
      }),
    );
    return page(rows);
  }

  @Post('records/:id/exclude')
  @HttpCode(204)
  async exclude(
    @CurrentSession() session: Session,
    @Param('id', uuid) id: string,
    @Body(new Valid(reasonRequest)) { reason }: z.infer<typeof reasonRequest>,
  ): Promise<void> {
    await this.backend.inActiveTenant(session, (transaction, actor) =>
      excludeRecord(transaction, writers(transaction, actor, session).imports, id as SourceRecordId, reason),
    );
  }

  @Post('batches/:id/publish')
  async publish(
    @CurrentSession() session: Session,
    @Param('id', uuid) id: string,
    @Body(new Valid(publicationRequest)) { acceptedWarnings }: z.infer<typeof publicationRequest>,
  ) {
    const publication = await this.backend.inActiveTenant(session, (transaction, actor) => {
      const caller = writers(transaction, actor, session);
      return publishBatch(
        transaction,
        caller.imports,
        id as IngestionBatchId,
        { acceptedWarnings },
        registryOf(caller),
      );
    });
    return {
      outcome: publication.outcome,
      publishedCount: publication.outcome === 'PUBLISHED' ? publication.published.length : 0,
      counts: publication.counts,
    };
  }

  @Post('batches/:id/reject')
  @HttpCode(204)
  async reject(
    @CurrentSession() session: Session,
    @Param('id', uuid) id: string,
    @Body(new Valid(reasonRequest)) { reason }: z.infer<typeof reasonRequest>,
  ): Promise<void> {
    await this.backend.inActiveTenant(session, (transaction, actor) =>
      rejectBatch(transaction, writers(transaction, actor, session).imports, id as IngestionBatchId, reason),
    );
  }
}
