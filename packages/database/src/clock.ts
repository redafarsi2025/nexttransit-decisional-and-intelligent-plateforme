// Heure du client actif : les instants sont rangés en UTC, affichés et saisis dans le fuseau du client.
import { sql } from 'kysely';
import type { TenantTransaction } from './tenant.js';

/** Fuseau IANA du client de la transaction (« Africa/Algiers »). */
export async function tenantTimeZone(transaction: TenantTransaction): Promise<string> {
  const { timezone } = await transaction.selectFrom('iam.tenant').select('timezone').executeTakeFirstOrThrow();
  return timezone;
}

/**
 * Une heure locale du client (« 2026-12-21T08:30 » ou « …:45 », sans décalage) en instant UTC, par le fuseau du
 * client tenu en base. `null` : la date ou l'heure n'existe pas (31 février, 25 h). Jamais le fuseau du serveur.
 */
export async function tenantLocalTime(transaction: TenantTransaction, local: string): Promise<Date | null> {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(local);
  if (!match) return null;
  const [year, month, day, hour, minute, second] = [...match.slice(1, 6), match[6] ?? '0'].map(Number) as [
    number,
    number,
    number,
    number,
    number,
    number,
  ];
  const check = new Date(Date.UTC(year, month - 1, day, hour, minute, second));
  const same =
    check.getUTCFullYear() === year &&
    check.getUTCMonth() === month - 1 &&
    check.getUTCDate() === day &&
    check.getUTCHours() === hour &&
    check.getUTCMinutes() === minute &&
    check.getUTCSeconds() === second;
  if (!same) return null;
  const { rows } = await sql<{ at: Date }>`
    SELECT (${local}::timestamp AT TIME ZONE t.timezone) AS at FROM iam.tenant t`.execute(transaction);
  return rows[0]?.at ?? null;
}
