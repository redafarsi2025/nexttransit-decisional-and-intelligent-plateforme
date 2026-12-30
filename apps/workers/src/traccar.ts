// Client REST Traccar. Il ne demande ni nom, ni numéro de téléphone, ni attributs, ni données de vitesse.
import { traccarInstant } from '@nexttransit/contracts';
import { settings } from '@nexttransit/settings';
import { z } from 'zod';

export interface TraccarDevice {
  id: number;
  uniqueId: string;
}
export interface TraccarPosition {
  deviceId: number;
  fixTime: string;
  serverTime?: string | null;
  valid: boolean;
  latitude: number;
  longitude: number;
}
export interface Traccar {
  /** Identifiants des boîtiers connus par le compte technique ; noms et attributs non demandés. */
  devices: () => Promise<TraccarDevice[]>;
  /** Positions d'un boîtier dans une fenêtre bornée, du plus ancien au plus récent. */
  positions: (deviceId: number, from: Date, to: Date) => Promise<TraccarPosition[]>;
}

const device = z.object({
  id: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  uniqueId: z.string().min(1).max(settings.telemetry.traccarUniqueIdMaximumLength),
});
const position = z.object({
  deviceId: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  fixTime: traccarInstant,
  serverTime: traccarInstant.nullable().optional(),
  valid: z.boolean(),
  latitude: z.number(),
  longitude: z.number(),
});
const local = new Set(settings.telemetry.traccarLocalHosts);

export function openTraccar({ url, token }: { url: string | undefined; token: string | undefined }): Traccar | null {
  if (!token) return null;
  if (!url) throw new Error('TRACCAR_URL est absente');
  let base: URL;
  try {
    base = new URL(url);
  } catch {
    throw new Error('TRACCAR_URL est invalide');
  }
  if (base.protocol !== 'https:' && !local.has(base.hostname)) {
    throw new Error('TRACCAR_URL doit commencer par https');
  }
  if (base.username || base.password || base.search || base.hash) {
    throw new Error('TRACCAR_URL ne doit contenir ni identifiant, ni mot de passe, ni paramètre');
  }
  const { requestTimeoutSeconds, responseMaxMebibytes, pageMessages, maxPages } = settings.telemetry;

  async function read<T>(path: string, query: Record<string, string>, item: z.ZodType<T>): Promise<T[]> {
    const address = new URL(path, base);
    for (const [name, value] of Object.entries(query)) address.searchParams.set(name, value);
    let text = '';
    try {
      const response = await fetch(address, {
        headers: { authorization: `Bearer ${token}`, accept: 'application/json' },
        redirect: 'error',
        signal: AbortSignal.timeout(requestTimeoutSeconds * 1000),
      });
      if (!response.ok) {
        await response.body?.cancel();
        throw new TraccarFailure(`réponse ${String(response.status)}`);
      }
      let size = 0;
      const decoder = new TextDecoder();
      for await (const chunk of (response.body ?? []) as AsyncIterable<Uint8Array>) {
        size += chunk.byteLength;
        if (size > responseMaxMebibytes * 1024 * 1024) throw new TraccarFailure('réponse trop longue');
        text += decoder.decode(chunk, { stream: true });
      }
      text += decoder.decode();
    } catch (error) {
      if (error instanceof TraccarFailure) throw error;
      throw new TraccarFailure(error instanceof Error && error.name === 'TimeoutError' ? 'aucune réponse à temps' : 'service injoignable');
    }
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(text);
    } catch {
      throw new TraccarFailure('réponse illisible');
    }
    const parsed = z.array(item).safeParse(parsedJson);
    if (!parsed.success) throw new TraccarFailure('réponse inattendue');
    return parsed.data;
  }

  return {
    devices: async () => {
      const all: TraccarDevice[] = [];
      for (let page = 0; page < maxPages; page += 1) {
        const current = await read('/api/devices', {
          excludeAttributes: 'true',
          limit: String(pageMessages),
          offset: String(page * pageMessages),
        }, device);
        all.push(...current);
        if (current.length < pageMessages) return all;
      }
      throw new TraccarFailure('liste des boîtiers trop longue');
    },
    positions: async (deviceId, from, to) => {
      if (!Number.isSafeInteger(deviceId) || deviceId <= 0 || deviceId > Number.MAX_SAFE_INTEGER || from >= to) {
        throw new TraccarFailure('fenêtre de lecture invalide');
      }
      const all: TraccarPosition[] = [];
      for (let page = 0; page < maxPages; page += 1) {
        const current = await read('/api/positions', {
          deviceId: String(deviceId),
          from: from.toISOString(),
          to: to.toISOString(),
          limit: String(pageMessages),
          offset: String(page * pageMessages),
        }, position);
        all.push(...current);
        if (current.length < pageMessages) return all;
      }
      // Ne pas annoncer une réconciliation complète si la limite a coupé la fenêtre.
      throw new TraccarFailure('fenêtre de positions trop longue');
    },
  };
}

/** Une erreur Traccar ne révèle ni l'adresse, ni le jeton, ni le contenu reçu. */
export class TraccarFailure extends Error {
  constructor(reason: string) {
    super(`Traccar : ${reason}`);
    this.name = 'TraccarFailure';
  }
}
