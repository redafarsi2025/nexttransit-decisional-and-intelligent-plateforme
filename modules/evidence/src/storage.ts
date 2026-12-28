// Le stockage privé des fichiers, par l'interface S3 (ADR-009). Il tourne sur le serveur de l'application, sans adresse
// publique : seule l'API en a la clé, et aucun lien ne mène directement à lui.
import { CreateBucketCommand, DeleteObjectCommand, GetObjectCommand, NoSuchBucket, NoSuchKey, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import type { AttachmentType } from '@nexttransit/contracts';
import { FilesUnavailable } from './caller.js';

export interface StorageSettings {
  /** Adresse du stockage, « http://hôte:port ». */
  endpoint: string;
  accessKey: string;
  secretKey: string;
  timeoutSeconds: number;
}

/** Un seul seau : chaque clé commence par l'identifiant du client. */
const bucket = 'nexttransit-files';

export class FileStorage {
  readonly #client: S3Client;

  constructor({ endpoint, accessKey, secretKey, timeoutSeconds }: StorageSettings) {
    this.#client = new S3Client({
      endpoint,
      // Le protocole en demande une ; ce stockage n'en a pas.
      region: 'local',
      forcePathStyle: true,
      credentials: { accessKeyId: accessKey, secretAccessKey: secretKey },
      requestHandler: { connectionTimeout: timeoutSeconds * 1000, requestTimeout: timeoutSeconds * 1000, throwOnRequestTimeout: true },
    });
  }

  /** N'écrase jamais un fichier : une clé déjà prise est une panne. */
  async put(key: string, bytes: Buffer, type: AttachmentType): Promise<void> {
    const send = () => this.#client.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: bytes, ContentType: type, IfNoneMatch: '*' }));
    await reached(async () => {
      try {
        await send();
      } catch (error) {
        if (!(error instanceof NoSuchBucket) && (error as Error).name !== 'NoSuchBucket') throw error;
        // Le tout premier fichier de cette installation. Un autre envoi a pu créer le seau entre-temps.
        await this.#client.send(new CreateBucketCommand({ Bucket: bucket })).catch((refused: unknown) => {
          if (!/^BucketAlready/.test((refused as Error).name)) throw refused;
        });
        await send();
      }
    });
  }

  /** `null` : aucun fichier sous cette clé. */
  async get(key: string): Promise<Buffer | null> {
    return reached(async () => {
      try {
        const { Body: body } = await this.#client.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
        return body ? Buffer.from(await body.transformToByteArray()) : null;
      } catch (error) {
        if (error instanceof NoSuchKey) return null;
        throw error;
      }
    });
  }

  async remove(key: string): Promise<void> {
    await reached(() => this.#client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key })));
  }

  close(): void {
    this.#client.destroy();
  }
}

async function reached<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (cause) {
    throw new FilesUnavailable('Stockage des fichiers injoignable', { cause });
  }
}
