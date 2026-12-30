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
}).transform(({ serverTime, ...rest }): TraccarPosition =>
  serverTime === undefined ? rest : { ...rest, serverTime },
);
const local = new Set(settings.telemetry.traccarLocalHosts);

export function openTraccar({ url, token }: { url: string | undefined; token: string | undefined }): Traccar | null {
  if (!token) return null;
  const bearerToken: string = token;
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
  const {
    requestTimeoutSeconds,
    responseMaxMebibytes,
    pageMessages,
    maxPages,
    traccarMaxPositionsPerQuery,
    traccarMinQueryWindowMilliseconds,
  } = settings.telemetry;

  async function read<T>(path: string, query: Record<string, string>, item: z.ZodType<T>): Promise<T[]> {
    const address = new URL(path, base);
    for (const [name, value] of Object.entries(query)) address.searchParams.set(name, value);
    let text = '';
    try {
      const response = await fetch(address, {
        headers: { authorization: `Bearer ${bearerToken}`, accept: 'application/json' },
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

      // Traccar 6.15.2 ne gère ni limit ni offset sur /api/positions. report.maxPositions plafonne le résultat.
      // Une réponse qui atteint le plafond est donc subdivisée en plages temporelles disjointes, jusqu'à preuve
      // que chaque plage est complète. Si la granularité ou le budget de requêtes est atteint, on échoue fermé.
      const collected: TraccarPosition[] = [];
      let queries = 0;
      const collect = async (start: number, end: number): Promise<void> => {
        queries += 1;
        if (queries > maxPages) throw new TraccarFailure('trop de sous-fenêtres historiques');
        const current = await read('/api/positions', {
          deviceId: String(deviceId),
          from: new Date(start).toISOString(),
          to: new Date(end).toISOString(),
        }, position);
        if (current.length < traccarMaxPositionsPerQuery) {
          if (current.some((item) => item.deviceId !== deviceId)) {
            throw new TraccarFailure('position retournée pour un autre boîtier');
          }
          collected.push(...current);
          return;
        }
        if (end - start <= traccarMinQueryWindowMilliseconds) {
          throw new TraccarFailure('plage temporelle toujours saturée');
        }
        const middle = start + Math.floor((end - start) / 2);
        await collect(start, middle);
        await collect(middle + 1, end);
      };

      await collect(from.getTime(), to.getTime());
      // Les sous-fenêtres sont disjointes à la milliseconde : ne pas dédupliquer par fixTime,
      // car deux mesures distinctes d'un même boîtier peuvent partager le même horodatage.
      return collected.sort((left, right) => Date.parse(left.fixTime) - Date.parse(right.fixTime));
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
