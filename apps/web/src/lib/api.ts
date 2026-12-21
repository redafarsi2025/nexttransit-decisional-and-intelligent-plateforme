// Appels du navigateur vers l'API, par /api sur la même origine. Le cookie de session reste fermé aux scripts.
import { errorCodes, type ErrorCode } from '@nexttransit/contracts';

export type Failure = ErrorCode | 'network';
/** Un refus : son code, et avec `rule_violated` la règle, avec `invalid_request` les champs. Jamais la valeur. */
export type Answer<T> =
  | { ok: true; status: number; data: T }
  | { ok: false; status: number; error: Failure; rule?: string; fields?: string[] };

const known = new Set<string>(errorCodes);

async function call<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<Answer<T>> {
  let response: Response;
  try {
    response = await fetch(`/api${path}`, {
      method,
      credentials: 'same-origin',
      cache: 'no-store',
      ...(method === 'POST' && {
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body ?? {}),
      }),
    });
  } catch {
    return { ok: false, status: 0, error: 'network' };
  }
  const isJson = response.headers.get('content-type')?.includes('application/json') ?? false;
  const data: unknown = isJson ? await response.json().catch(() => null) : null;
  if (response.ok) return { ok: true, status: response.status, data: data as T };
  const { error: code, rule, fields } = (data ?? {}) as { error?: unknown; rule?: unknown; fields?: unknown };
  return {
    ok: false,
    status: response.status,
    error: typeof code === 'string' && known.has(code) ? (code as ErrorCode) : 'internal',
    ...(typeof rule === 'string' && { rule }),
    ...(Array.isArray(fields) && { fields: fields.filter((field): field is string => typeof field === 'string') }),
  };
}

export const get = <T>(path: string) => call<T>('GET', path);
export const post = <T = null>(path: string, body?: unknown) => call<T>('POST', path, body);

/** Le jeton d'un lien reçu par e-mail : après « # », il n'est jamais envoyé à un serveur avec la page. */
export function tokenInLink(hash: string): string | null {
  return /^#([\w-]{43})$/.exec(hash)?.[1] ?? null;
}
