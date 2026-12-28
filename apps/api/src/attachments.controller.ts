// Pièces jointes comme preuves (mission 3.36) : liste, dépôt, lien signé, ouverture et retrait. Les règles sont dans
// modules/evidence ; le droit sur chaque enregistrement est dit par le module à qui il appartient.
import {
  attachmentLinkQuery,
  attachmentRequest,
  attachmentsQuery,
  attachmentWithdrawalRequest,
} from '@nexttransit/contracts';
import { AccessDenied, RuleViolation, type AttachmentId } from '@nexttransit/domain';
import {
  attachFile,
  linkTo,
  listAttachments,
  openAttachment,
  withdrawAttachment,
  type LinkHolder,
} from '@nexttransit/evidence';
import type { Session } from '@nexttransit/identity';
import { assembled, forgetUpload, once, received } from '@nexttransit/sync';
import { Body, Controller, Get, HttpCode, Inject, Ip, Param, Post, Query, Res, StreamableFile } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { CurrentSession, type HttpReply } from './access.guard.js';
import { evidenceCaller, evidenceReader } from './attachment-rights.js';
import { accessOf, Backend } from './backend.js';
import { writers } from './callers.js';
import { CurrentEntry, type SentEntry } from './entry.js';
import { Limits } from './limits.js';
import { Valid } from './valid.pipe.js';

const uuid = new Valid(z.uuid());
/** Avec le dépôt d'un import, seule route qui reçoit un fichier : son corps peut dépasser la limite des formulaires. */
export const attachmentRoute = { method: 'POST', url: '/attachments' } as const;

/** Un lien ne vaut que pour la personne et le client de la session qui l'a demandé. */
const holderOf = (session: Session): LinkHolder => ({ tenantId: accessOf(session).tenantId, userId: session.userId });

@Controller('attachments')
export class AttachmentsController {
  constructor(
    @Inject(Backend) private readonly backend: Backend,
    @Inject(Limits) private readonly limits: Limits,
  ) {}

  @Get()
  list(@CurrentSession() session: Session, @Query(new Valid(attachmentsQuery)) { target, targetId }: z.infer<typeof attachmentsQuery>) {
    return this.backend.inActiveTenant(session, (transaction, actor) =>
      listAttachments(transaction, evidenceReader(transaction, actor), { kind: target, id: targetId }, this.backend.files),
    );
  }

  @Post()
  async attach(
    @CurrentSession() session: Session,
    @CurrentEntry() entry: SentEntry | null,
    @Ip() ip: string,
    @Body(new Valid(attachmentRequest)) { target, targetId, nature, fileName, content, uploadId }: z.infer<typeof attachmentRequest>,
  ) {
    // L'envoi par morceaux est dit par son identifiant, et un envoi direct par l'empreinte de ce qu'il contient.
    const digest = content === undefined ? null : createHash('sha256').update(content).digest('hex');
    const request = { kind: 'ATTACHMENT', content: [target, targetId, nature, fileName, uploadId ?? digest] };
    if (entry) {
      // Déjà joint : ni les morceaux, effacés depuis, ni l'antivirus ne sont relus.
      const known = await this.backend.inActiveTenant(session, async (transaction, actor) =>
        actor.kind === 'MEMBER' ? received(transaction, actor, entry, request) : null,
      );
      if (known) {
        entry.tellAlreadyReceived();
        return { attachmentId: known.response as AttachmentId };
      }
    }
    const bytes =
      uploadId === undefined
        ? Buffer.from(content ?? '', 'base64')
        : await this.backend.inActiveTenant(session, (transaction, actor) =>
            assembled(transaction, writers(transaction, actor, session).uploads, uploadId),
          );
    await this.limits.spend('upload', ip, session.userId);
    const attachmentId = await attachFile(
      this.backend.files,
      (work) => this.backend.inActiveTenant(session, (transaction, actor) => work(transaction, evidenceCaller(transaction, actor, session))),
      accessOf(session).tenantId,
      { target: { kind: target, id: targetId }, nature, fileName, received: bytes },
      async (transaction, write) => {
        const access = accessOf(session);
        if (access.actor.kind !== 'MEMBER') return { id: await write(), written: true };
        const { actor } = access;
        const attach = async () => {
          const id = await write();
          if (uploadId !== undefined) await forgetUpload(transaction, actor, uploadId);
          return id;
        };
        if (!entry) return { id: await attach(), written: true };
        const { response, again } = await once(transaction, actor, entry, request, attach);
        if (again) entry.tellAlreadyReceived();
        return { id: response, written: !again };
      },
    ).catch(async (error: unknown) => {
      // Refusé pour de bon : ses morceaux, jamais contrôlés ou infectés, ne restent pas. Une panne les garde.
      if (uploadId !== undefined && (error instanceof RuleViolation || error instanceof AccessDenied)) {
        await this.backend.inActiveTenant(session, (transaction, actor) => forgetUpload(transaction, writers(transaction, actor, session).uploads, uploadId));
      }
      throw error;
    });
    return { attachmentId };
  }

  @Post(':id/link')
  @HttpCode(200)
  link(@CurrentSession() session: Session, @Param('id', uuid) id: string) {
    return this.backend.inActiveTenant(session, (transaction, actor) =>
      linkTo(transaction, evidenceReader(transaction, actor), this.backend.files, holderOf(session), id as AttachmentId),
    );
  }

  /** Le lien ne remplace pas la session : sans elle, la garde refuse avant de lire la signature. */
  @Get(':id/content')
  async content(
    @CurrentSession() session: Session,
    @Param('id', uuid) id: string,
    @Query(new Valid(attachmentLinkQuery)) link: z.infer<typeof attachmentLinkQuery>,
    @Res({ passthrough: true }) reply: HttpReply,
  ): Promise<StreamableFile> {
    const { name, type, bytes } = await openAttachment(
      this.backend.files,
      (work) => this.backend.inActiveTenant(session, (transaction, actor) => work(transaction, evidenceReader(transaction, actor))),
      holderOf(session),
      id as AttachmentId,
      link,
    );
    // Le navigateur n'en devine pas un autre type et n'y exécute rien ; un PDF se télécharge, il ne s'ouvre pas chez nous.
    reply.header('x-content-type-options', 'nosniff');
    reply.header('content-security-policy', "default-src 'none'; sandbox");
    reply.header('cross-origin-resource-policy', 'same-origin');
    const place = type === 'application/pdf' ? 'attachment' : 'inline';
    return new StreamableFile(bytes, {
      type,
      length: bytes.length,
      disposition: `${place}; filename*=UTF-8''${encodeURIComponent(name).replace(/['()*]/g, (one) => `%${one.charCodeAt(0).toString(16).toUpperCase()}`)}`,
    });
  }

  @Post(':id/withdrawal')
  @HttpCode(204)
  async withdraw(
    @CurrentSession() session: Session,
    @Param('id', uuid) id: string,
    @Body(new Valid(attachmentWithdrawalRequest)) { reason }: z.infer<typeof attachmentWithdrawalRequest>,
  ): Promise<void> {
    await this.backend.inActiveTenant(session, (transaction, actor) =>
      withdrawAttachment(transaction, evidenceCaller(transaction, actor, session), id as AttachmentId, reason),
    );
  }
}
