// Flespi, lu par la plateforme (§10.9) : aucun accès n'est ouvert vers nous. L'adresse et le jeton viennent du serveur,
// jamais d'une requête ; ni l'un ni l'autre ne paraît dans une erreur.
import { flespiFields, isDeviceIdent } from '@nexttransit/telemetry';
import { settings } from '@nexttransit/settings';
import { z } from 'zod';

export interface FlespiDevice {
  id: number;
  /** Le numéro que le boîtier envoie (IMEI). */
  ident: string;
}
export type FlespiMessage = Readonly<Record<string, unknown>>;
export interface Flespi {
  /** Les boîtiers que le jeton permet de lire. */
  devices: () => Promise<FlespiDevice[]>;
  /** Les messages d'un boîtier depuis cette heure de mesure, du plus ancien au plus récent. */
  messages: (device: FlespiDevice, from: Date) => Promise<FlespiMessage[]>;
}

const reply = <T>(item: z.ZodType<T>) => z.object({ result: z.array(item) });
// Un boîtier au numéro illisible est passé : il n'empêche pas de lire les autres.
const device = z.object({ id: z.int().positive(), configuration: z.object({ ident: z.unknown().optional() }).nullish() });
const local = new Set(['localhost', '127.0.0.1', '[::1]']);

/** `null` : aucun jeton sur ce serveur, Flespi n'est jamais appelé. */
export function openFlespi({ url, token }: { url: string | undefined; token: string | undefined }): Flespi | null {
  if (!token) return null;
  if (!url) throw new Error('FLESPI_URL est absente : lancer « pnpm db:init »');
  const base = new URL(url);
  // Le jeton ne part jamais en clair, sauf vers cette machine, pour les essais.
  if (base.protocol !== 'https:' && !local.has(base.hostname)) throw new Error('FLESPI_URL doit commencer par https');
  const { requestTimeoutSeconds, responseMaxMebibytes, pageMessages } = settings.telemetry;

  async function read<T>(path: string, query: Record<string, string>, item: z.ZodType<T>): Promise<T[]> {
    const address = new URL(path, base);
    for (const [name, value] of Object.entries(query)) address.searchParams.set(name, value);
    let text = '';
    try {
      const response = await fetch(address, {
        headers: { authorization: `FlespiToken ${token ?? ''}`, accept: 'application/json' },
        redirect: 'error',
        signal: AbortSignal.timeout(requestTimeoutSeconds * 1000),
      });
      if (!response.ok) {
        await response.body?.cancel();
        throw new FlespiFailure(`réponse ${String(response.status)}`);
      }
      let size = 0;
      const decoder = new TextDecoder();
      for await (const chunk of (response.body ?? []) as AsyncIterable<Uint8Array>) {
        size += chunk.byteLength;
        if (size > responseMaxMebibytes * 1024 * 1024) throw new FlespiFailure('réponse trop longue');
        text += decoder.decode(chunk, { stream: true });
      }
      text += decoder.decode();
    } catch (error) {
      if (error instanceof FlespiFailure) throw error;
      // Le message d'origine peut citer l'adresse demandée : seul le genre d'erreur sort.
      throw new FlespiFailure(error instanceof Error && error.name === 'TimeoutError' ? 'aucune réponse à temps' : 'service injoignable');
    }
    let content: unknown;
    try {
      content = JSON.parse(text);
    } catch {
      throw new FlespiFailure('réponse illisible');
    }
    const parsed = reply(item).safeParse(content);
    if (!parsed.success) throw new FlespiFailure('réponse inattendue');
    return parsed.data.result;
  }

  return {
    devices: async () =>
      (await read('/gw/devices/all', { fields: 'id,configuration' }, device)).flatMap(({ id, configuration }) =>
        isDeviceIdent(configuration?.ident) ? [{ id, ident: configuration.ident }] : [],
      ),
    messages: ({ id }, from) =>
      read(
        `/gw/devices/${String(id)}/messages`,
        { data: JSON.stringify({ from: from.getTime() / 1000, count: pageMessages, fields: flespiFields.join(',') }) },
        z.record(z.string(), z.unknown()),
      ),
  };
}

/** Une panne de Flespi, sans adresse, ni jeton, ni contenu. */
export class FlespiFailure extends Error {
  constructor(reason: string) {
    super(`Flespi : ${reason}`);
    this.name = 'FlespiFailure';
  }
}
