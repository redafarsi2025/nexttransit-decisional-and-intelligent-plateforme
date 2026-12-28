// Heure du client actif : les instants sont rangés en UTC, affichés et saisis dans le fuseau du client.
import { sql } from 'kysely';
import type { TenantTransaction } from './tenant.js';

/** Fuseau IANA du client de la transaction (« Africa/Algiers »). */
export async function tenantTimeZone(transaction: TenantTransaction): Promise<string> {
  const { timezone } = await transaction.selectFrom('iam.tenant').select('timezone').executeTakeFirstOrThrow();
  return timezone;
}

/** Le jour qu'il est chez le client de la transaction, « AAAA-MM-JJ », à l'heure de la base. */
export async function tenantToday(transaction: TenantTransaction): Promise<string> {
  const { rows } = await sql<{ today: string }>`
    SELECT to_char(statement_timestamp() AT TIME ZONE t.timezone, 'YYYY-MM-DD') AS today FROM iam.tenant t`.execute(transaction);
  if (!rows[0]) throw new Error('Client introuvable');
  return rows[0].today;
}

/** Devise du client de la transaction (« DZD »), choisie à son inscription. */
export async function tenantCurrency(transaction: TenantTransaction): Promise<string> {
  const { currency } = await transaction.selectFrom('iam.tenant').select('currency').executeTakeFirstOrThrow();
  return currency;
}

/** Pays du client de la transaction (« DZ »), choisi à son inscription. */
export async function tenantCountry(transaction: TenantTransaction): Promise<string> {
  const { country_code: country } = await transaction.selectFrom('iam.tenant').select('country_code').executeTakeFirstOrThrow();
  return country;
}

/**
 * Une heure locale du client (« 2026-12-21T08:30 » ou « …:45 », sans décalage) en instant UTC, par le fuseau du
 * client tenu en base. `null` : la date ou l'heure n'existe pas (31 février, 25 h, heure sautée au printemps) ou désigne deux instants
 * (heure vécue deux fois à l'automne). Jamais le fuseau du serveur.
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
  // Au changement d'heure, PostgreSQL ne refuse rien : une heure sautée devient une autre heure, une heure vécue
  // deux fois devient l'une des deux, en silence. L'instant doit redonner l'heure saisie, et elle seule.
  const { rows } = await sql<{ at: Date; exact: boolean; twice: boolean }>`
    SELECT x.at,
      (x.at AT TIME ZONE x.zone) = x.local AS exact,
      EXISTS (
        SELECT FROM unnest(ARRAY['-2 hours', '-1 hour', '-30 minutes', '30 minutes', '1 hour', '2 hours']::interval[]) d
        WHERE ((x.at + d) AT TIME ZONE x.zone) = x.local
      ) AS twice
    FROM (
      SELECT ${local}::timestamp AS local, t.timezone AS zone, (${local}::timestamp AT TIME ZONE t.timezone) AS at
      FROM iam.tenant t
    ) x`.execute(transaction);
  const row = rows[0];
  return row?.exact === true && !row.twice ? row.at : null;
}

/** Une période en jours du client : ses bornes en instants (`to` exclu), et les jours vraiment couverts. */
export interface TenantPeriod {
  from: Date;
  to: Date;
  firstDay: string;
  lastDay: string;
}

/**
 * Du premier jour à minuit au dernier jour inclus, dans le fuseau du client, sans dépasser maintenant. Sans jours
 * donnés : le mois en cours. `null` : la période commence après aujourd'hui. Les jours doivent exister au calendrier.
 */
export async function tenantPeriod(
  transaction: TenantTransaction,
  days: { from: string; to: string } | null,
): Promise<TenantPeriod | null> {
  const { rows } = await sql<TenantPeriod & { started: boolean }>`
    SELECT d.first <= d.today AS started,
      d.first::timestamp AT TIME ZONE d.zone AS "from",
      least((d.last + 1)::timestamp AT TIME ZONE d.zone, statement_timestamp()) AS "to",
      to_char(d.first, 'YYYY-MM-DD') AS "firstDay", to_char(d.last, 'YYYY-MM-DD') AS "lastDay"
    FROM (
      SELECT t.zone, t.today, coalesce(${days?.from ?? null}::date, date_trunc('month', t.today)::date) AS first,
        least(coalesce(${days?.to ?? null}::date, t.today), t.today) AS last
      FROM (
        SELECT timezone AS zone, (statement_timestamp() AT TIME ZONE timezone)::date AS today FROM iam.tenant
      ) t
    ) d`.execute(transaction);
  const [found] = rows;
  if (!found?.started) return null;
  const { from, to, firstDay, lastDay } = found;
  return { from, to, firstDay, lastDay };
}

/** Le même jour décalé de `days` jours au calendrier, « AAAA-MM-JJ » ; négatif : avant. */
export function shiftDay(day: string, days: number): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}
