// Documents des équipements et leurs échéances (mission 3.7), sans fichier. Les règles sont dans modules/assets.
import {
  addDocument,
  addDocumentType,
  closeDocumentType,
  listDocuments,
  listDocumentTypes,
  readAssetDocuments,
  requireDocument,
  setDocumentNotice,
  withdrawDocument,
} from '@nexttransit/assets';
import {
  assetDocumentRequest,
  documentNoticeRequest,
  documentRequirementRequest,
  documentsQuery,
  documentTypeRequest,
  withdrawalRequest,
} from '@nexttransit/contracts';
import type { AssetDocumentId, AssetId, DocumentTypeId } from '@nexttransit/domain';
import type { Session } from '@nexttransit/identity';
import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { CurrentSession } from './access.guard.js';
import { pageSize } from './assets.controller.js';
import { Backend } from './backend.js';
import { readers, writers } from './callers.js';
import { CurrentEntry, type SentEntry } from './entry.js';
import { Valid } from './valid.pipe.js';

const uuid = new Valid(z.uuid());

@Controller()
export class DocumentsController {
  constructor(@Inject(Backend) private readonly backend: Backend) {}

  @Get('documents')
  list(@CurrentSession() session: Session, @Query(new Valid(documentsQuery)) query: z.infer<typeof documentsQuery>) {
    return this.backend.inActiveTenant(session, (transaction, actor) =>
      listDocuments(transaction, readers(transaction, actor).assets, query, pageSize),
    );
  }

  @Post('documents/:id/withdrawal')
  @HttpCode(204)
  async withdraw(
    @CurrentSession() session: Session,
    @Param('id', uuid) id: string,
    @Body(new Valid(withdrawalRequest)) { reason }: z.infer<typeof withdrawalRequest>,
  ): Promise<void> {
    await this.backend.inActiveTenant(session, (transaction, actor) =>
      withdrawDocument(transaction, writers(transaction, actor, session).assets, id as AssetDocumentId, reason),
    );
  }

  @Get('document-types')
  types(@CurrentSession() session: Session) {
    return this.backend.inActiveTenant(session, (transaction, actor) => listDocumentTypes(transaction, readers(transaction, actor).assets));
  }

  @Post('document-types')
  async addType(@CurrentSession() session: Session, @Body(new Valid(documentTypeRequest)) body: z.infer<typeof documentTypeRequest>) {
    const typeId = await this.backend.inActiveTenant(session, (transaction, actor) =>
      addDocumentType(transaction, writers(transaction, actor, session).assets, body),
    );
    return { typeId };
  }

  @Post('document-types/:id/notice')
  @HttpCode(204)
  async notice(
    @CurrentSession() session: Session,
    @Param('id', uuid) id: string,
    @Body(new Valid(documentNoticeRequest)) { noticeDays }: z.infer<typeof documentNoticeRequest>,
  ): Promise<void> {
    await this.backend.inActiveTenant(session, (transaction, actor) =>
      setDocumentNotice(transaction, writers(transaction, actor, session).assets, id as DocumentTypeId, noticeDays),
    );
  }

  @Post('document-types/:id/closure')
  @HttpCode(204)
  async close(@CurrentSession() session: Session, @Param('id', uuid) id: string): Promise<void> {
    await this.backend.inActiveTenant(session, (transaction, actor) =>
      closeDocumentType(transaction, writers(transaction, actor, session).assets, id as DocumentTypeId),
    );
  }

  @Post('document-requirements')
  @HttpCode(204)
  async require(
    @CurrentSession() session: Session,
    @Body(new Valid(documentRequirementRequest)) body: z.infer<typeof documentRequirementRequest>,
  ): Promise<void> {
    await this.backend.inActiveTenant(session, (transaction, actor) =>
      requireDocument(transaction, writers(transaction, actor, session).assets, body),
    );
  }

  @Get('assets/:id/documents')
  ofAsset(@CurrentSession() session: Session, @Param('id', uuid) id: string) {
    return this.backend.inActiveTenant(session, (transaction, actor) =>
      readAssetDocuments(transaction, readers(transaction, actor).assets, id as AssetId),
    );
  }

  @Post('assets/:id/documents')
  async add(
    @CurrentSession() session: Session,
    @CurrentEntry() entry: SentEntry | null,
    @Param('id', uuid) id: string,
    @Body(new Valid(assetDocumentRequest)) body: z.infer<typeof assetDocumentRequest>,
  ) {
    const documentId = await this.backend.receive(session, entry, { kind: 'DOCUMENT', content: [id, body] }, (transaction, actor) =>
      addDocument(transaction, writers(transaction, actor, session).assets, id as AssetId, body),
    );
    return { documentId };
  }
}
