// Les connexions de l'API : deux rôles de la base, Valkey et la file des e-mails.
import { createHash } from 'node:crypto';
import { mailQueueName, positionQueueName, type MailJob, type TraccarForwardRequest, type TraccarForwardSignal } from '@nexttransit/contracts';
import { openDatabase, withTenant, type Database, type TenantTransaction } from '@nexttransit/database';
import { FileStorage, linkKey, type Files } from '@nexttransit/evidence';
import { mailDelivery, secondFactorKey, type Actor, type SecondFactorKey, type Session } from '@nexttransit/identity';
import { settings } from '@nexttransit/settings';
import { once, type Request } from '@nexttransit/sync';
import type { OnApplicationShutdown } from '@nestjs/common';
import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import type { ApiConfig } from './config.js';
import type { SentEntry } from './entry.js';
import { Refusal } from './refusal.js';

const report = (service: string) => (error: Error) => {
  console.error(`${service} : ${error.message}`);
};

/** Le client actif, ou le refus qui dit à l'écran quoi faire : activer le second facteur, ou choisir un client. */
export function accessOf({ access, secondFactor }: Session): NonNullable<Session['access']> {
  if (access) return access;
  throw new Refusal(403, secondFactor.required ? 'second_factor_required' : 'no_active_tenant');
}

export class Backend implements OnApplicationShutdown {
  readonly webOrigin: string;
  readonly importLimits: ApiConfig['importLimits'];
  readonly files: Files;
  readonly api: Database;
  readonly auth: Database;
  readonly valkey: Redis;
  readonly secondFactorKey: SecondFactorKey;
  readonly traccarForwardToken: string | null;
  readonly #mail: Queue<MailJob>;
  readonly #positions: Queue;

  constructor(config: ApiConfig) {
    this.webOrigin = config.webOrigin;
    this.importLimits = config.importLimits;
    this.traccarForwardToken = config.traccarForwardToken;
    // Lue avant toute connexion : une clé absente ou mal formée arrête le démarrage.
    this.secondFactorKey = secondFactorKey(config.secondFactorKey);
    this.files = { ...config.files, linkKey: linkKey(config.files.linkKey), storage: new FileStorage(config.files.storage) };
    const options = { maxConnections: settings.api.databaseConnections, onError: report('Base') };
    this.api = openDatabase(config.appDatabaseUrl, options);
    this.auth = openDatabase(config.authDatabaseUrl, options);
    this.valkey = new Redis(config.valkeyUrl, {
      connectionName: 'nexttransit-api',
      // Valkey en panne : la requête échoue tout de suite, elle n'attend pas son retour.
      enableOfflineQueue: false,
      maxRetriesPerRequest: 0,
      commandTimeout: settings.api.valkeyTimeoutSeconds * 1000,
    });
    this.valkey.on('error', report('Valkey'));
    this.#mail = new Queue(mailQueueName, { connection: this.valkey });
    this.#mail.on('error', report('File des e-mails'));
    this.#positions = new Queue(positionQueueName, { connection: this.valkey });
    this.#positions.on('error', report('File des positions'));
  }

  /** À appeler après la validation de la transaction. La tâche, qui porte une adresse, ne reste pas dans Valkey. */
  async sendMail(job: MailJob): Promise<void> {
    try {
      await this.#mail.add(job.kind, job, {
        attempts: mailDelivery.attempts,
        backoff: { type: 'exponential', delay: mailDelivery.firstRetrySeconds * 1000 },
        removeOnComplete: true,
        removeOnFail: true,
      });
    } catch {
      throw new Refusal(503, 'unavailable');
    }
  }

  /** Dépose un signal minimal : aucune coordonnée n'est conservée dans la file Redis. */
  async enqueueTraccarForward(payload: TraccarForwardRequest): Promise<void> {
    const traccarDeviceId = payload.position.deviceId;
    const { forwardAttempts, forwardRetryDelayMilliseconds } = settings.telemetry;
    const signal: TraccarForwardSignal = { traccarDeviceId, fixTime: payload.position.fixTime };
    const key = createHash('sha256').update(JSON.stringify(signal), 'utf8').digest('hex');
    try {
      await this.#positions.add(
        'traccar-forward',
        signal,
        { jobId: `traccar-${key}`, attempts: forwardAttempts, backoff: { type: 'exponential', delay: forwardRetryDelayMilliseconds }, removeOnComplete: true, removeOnFail: true },
      );
    } catch {
      // Traccar reçoit 503 et réessaie ; la réconciliation REST rattrape aussi toute livraison abandonnée.
      throw new Refusal(503, 'unavailable');
    }
  }

  /** Le client vient de la session relue en base, jamais de la requête. */
  async inActiveTenant<T>(
    session: Session,
    work: (transaction: TenantTransaction, actor: Actor) => Promise<T>,
  ): Promise<T> {
    const access = accessOf(session);
    // L'acteur part aussi dans le contexte de la transaction : journal d'audit et carnet.
    return withTenant(this.api, access.tenantId, (transaction) => work(transaction, access.actor), access.actor);
  }

  /**
   * Une saisie, reçue une seule fois : renvoyée avec le même identifiant, elle rend la première réponse sans rien créer.
   * `request` dit tout ce qui est demandé, l'enregistrement visé compris.
   */
  async receive<T>(
    session: Session,
    entry: SentEntry | null,
    request: Request,
    work: (transaction: TenantTransaction, actor: Actor) => Promise<T>,
    written?: (response: T) => boolean,
  ): Promise<T> {
    return this.inActiveTenant(session, async (transaction, actor) => {
      // Un accès support n'écrit pas : le travail le refuse lui-même.
      if (!entry || actor.kind !== 'MEMBER') return work(transaction, actor);
      const { response, again } = await once(transaction, actor, entry, request, () => work(transaction, actor), written);
      if (again) entry.tellAlreadyReceived();
      return response;
    });
  }

  async onApplicationShutdown(): Promise<void> {
    await Promise.all([this.#mail.close(), this.#positions.close()]);
    this.valkey.disconnect();
    this.files.storage.close();
    await Promise.all([this.api.close(), this.auth.close()]);
  }
}
