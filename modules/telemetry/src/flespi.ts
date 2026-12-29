// Un message de Flespi, jugé champ par champ : tout ce qui arrive vient de l'extérieur. Rien d'autre que ces champs n'est
// demandé ni gardé ; la vitesse n'en fait pas partie.
import { textLimits } from '@nexttransit/contracts';

export const flespiFields = [
  'ident',
  'timestamp',
  'server.timestamp',
  'rest.timestamp',
  'position.latitude',
  'position.longitude',
  'position.valid',
] as const;
type Field = (typeof flespiFields)[number];

/**
 * Ce qui se garde d'un message : les champs demandés, chacun dans son seul type. `null` : le champ était là, illisible.
 * Aucun autre texte que le numéro du boîtier n'entre, et un texte que la base refuserait ne bloque pas la page.
 */
export type FlespiPayload = { ident?: string; 'position.valid'?: boolean | null } & Partial<Record<Exclude<Field, 'ident' | 'position.valid'>, number | null>>;
export interface ReceivedMessage {
  /** Heure de la mesure, donnée par le boîtier. */
  measuredAt: Date;
  /** Heure où Flespi l'a reçu ; `null` : il ne la dit pas. */
  receivedAt: Date | null;
  payload: FlespiPayload;
}

/** Des secondes depuis 1970, parfois avec une fraction ; `null` : ce n'est pas une heure. */
function instant(value: unknown): Date | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return null;
  const date = new Date(Math.round(value * 1000));
  // Au-delà de l'an 9999, la base et les écrans n'écrivent plus une date de la même façon.
  return Number.isNaN(date.getTime()) || date.getUTCFullYear() > 9999 ? null : date;
}

const identPattern = /^[!-~]+$/;
/** Un numéro de boîtier que la base peut garder : des lettres, chiffres et signes simples, sans espace. */
export const isDeviceIdent = (value: unknown): value is string => typeof value === 'string' && value.length <= textLimits.deviceIdent && identPattern.test(value);

/** Le message, réduit aux champs demandés ; `null` : sans heure, ou d'un numéro illisible, il ne se range nulle part. */
export function readFlespiMessage(message: Readonly<Record<string, unknown>>): ReceivedMessage | null {
  const measuredAt = instant(message['timestamp']);
  if (!measuredAt) return null;
  const payload: FlespiPayload = {};
  for (const field of flespiFields) {
    const value = message[field];
    if (value === undefined || value === null) continue;
    if (field === 'ident') {
      if (!isDeviceIdent(value)) return null;
      payload.ident = value;
    } else if (field === 'position.valid') payload[field] = typeof value === 'boolean' ? value : null;
    else payload[field] = typeof value === 'number' && Number.isFinite(value) ? value : null;
  }
  // Un message envoyé par l'interface de Flespi (TrackBox) porte `rest.timestamp` à la place de `server.timestamp`.
  return { measuredAt, receivedAt: instant(message['server.timestamp']) ?? instant(message['rest.timestamp']), payload };
}

export type Fix = { kind: 'PLACE'; latitude: number; longitude: number } | { kind: 'SIGNAL_ONLY' } | { kind: 'UNREADABLE' };

/**
 * Où était le boîtier. Sans satellite, beaucoup répètent leur dernière position avec `position.valid` à faux, ou envoient
 * zéro et zéro : ce n'est pas une position, seulement un signe de vie.
 */
export function fixOf(payload: Readonly<Record<string, unknown>>): Fix {
  const latitude = payload['position.latitude'];
  const longitude = payload['position.longitude'];
  if (latitude === undefined && longitude === undefined) return { kind: 'SIGNAL_ONLY' };
  if (payload['position.valid'] === null) return { kind: 'UNREADABLE' };
  if (typeof latitude !== 'number' || typeof longitude !== 'number' || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) {
    return { kind: 'UNREADABLE' };
  }
  if (payload['position.valid'] === false || (latitude === 0 && longitude === 0)) return { kind: 'SIGNAL_ONLY' };
  return { kind: 'PLACE', latitude, longitude };
}
