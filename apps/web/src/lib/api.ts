// Appels du navigateur vers l'API, par /api sur la même origine. Le cookie de session reste fermé aux scripts.
import { entryHeaders, errorCodes, repeatMinutes, sessionRevokedHeader, type ErrorCode } from '@nexttransit/contracts';

export type Failure = ErrorCode | 'network';
/** Un refus : son code, et avec `rule_violated` la règle, avec `invalid_request` les champs. Jamais la valeur. */
export type Answer<T> =
  | { ok: true; status: number; data: T }
  | {
      ok: false;
      status: number;
      error: Failure;
      rule?: string;
      fields?: string[];
      /** La session a été fermée exprès, ailleurs : ce que cet appareil a lu s'efface. */
      revoked?: true;
    };

const known = new Set<string>(errorCodes);

async function call<T>(method: 'GET' | 'POST', path: string, body?: string, headers?: Record<string, string>): Promise<Answer<T>> {
  let response: Response;
  try {
    response = await fetch(`/api${path}`, {
      method,
      credentials: 'same-origin',
      cache: 'no-store',
      ...(body !== undefined && { headers: { 'content-type': 'application/json', ...headers }, body }),
    });
  } catch {
    return { ok: false, status: 0, error: 'network' };
  }
  if (!response.ok) return refusalOf(response);
  return { ok: true, status: response.status, data: (await jsonOf(response)) as T };
}

async function jsonOf(response: Response): Promise<unknown> {
  const isJson = response.headers.get('content-type')?.includes('application/json') ?? false;
  return isJson ? response.json().catch(() => null) : null;
}

async function refusalOf(response: Response): Promise<Answer<never>> {
  const data = await jsonOf(response);
  const { error: code, rule, fields } = (data ?? {}) as { error?: unknown; rule?: unknown; fields?: unknown };
  return {
    ok: false,
    status: response.status,
    error: typeof code === 'string' && known.has(code) ? (code as ErrorCode) : 'internal',
    ...(typeof rule === 'string' && { rule }),
    ...(response.headers.has(sessionRevokedHeader) && { revoked: true as const }),
    ...(Array.isArray(fields) && { fields: fields.filter((field): field is string => typeof field === 'string') }),
  };
}

export const get = <T>(path: string) => call<T>('GET', path);

/**
 * Les envois restés sans réponse, avec leur identifiant : renvoyés tels quels peu après, l'API ne les enregistre pas deux
 * fois. Seule leur empreinte est gardée. Un même contenu plus tard est une nouvelle saisie.
 */
const unanswered = new Map<string, { key: string; until: number }>();
/** Mots de passe, codes et jetons : jamais retenus, même en empreinte. */
const secret = /^\/(signup|recovery|session|me|invitations)(\/|$)/;
async function fingerprint(text: string): Promise<string> {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))).join();
}

/** Sans `headers`, l'envoi reçoit ici son identifiant ; une saisie gardée sur le téléphone apporte les siens. */
export async function post<T = null>(path: string, body?: unknown, headers?: Record<string, string>): Promise<Answer<T>> {
  const text = JSON.stringify(body ?? {});
  if (headers) return call<T>('POST', path, text, headers);
  if (secret.test(path)) return call<T>('POST', path, text);
  const same = await fingerprint(`${path} ${text}`);
  const before = unanswered.get(same);
  const key = before && before.until > Date.now() ? before.key : crypto.randomUUID();
  const answer = await call<T>('POST', path, text, { [entryHeaders.key]: key });
  // Coupé ou en panne : la personne ne sait pas si c'est fait, et recommence.
  if (!answer.ok && (answer.status === 0 || answer.status >= 500)) unanswered.set(same, { key, until: Date.now() + repeatMinutes * 60_000 });
  else unanswered.delete(same);
  return answer;
}

/** Les octets d'un fichier. Lus ici et non par la page : un refus s'écrit dans l'écran, comme les autres. */
export async function download(path: string): Promise<Answer<Blob>> {
  try {
    const response = await fetch(`/api${path}`, { credentials: 'same-origin', cache: 'no-store' });
    return response.ok ? { ok: true, status: response.status, data: await response.blob() } : await refusalOf(response);
  } catch {
    return { ok: false, status: 0, error: 'network' };
  }
}

/** Le jeton d'un lien reçu par e-mail : après « # », il n'est jamais envoyé à un serveur avec la page. */
export function tokenInLink(hash: string): string | null {
  return /^#([\w-]{43})$/.exec(hash)?.[1] ?? null;
}
