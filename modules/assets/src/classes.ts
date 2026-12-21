// Classes d'actifs, propres au client : elles fixent les compteurs et les identifiants réclamés.
// Aucune classe ni limite n'est créée d'office ; un pack sectoriel en proposera à l'étape 4.
import { activeTenant, sql, type IdentifierKind, type MeterKind, type TenantTransaction } from '@nexttransit/database';
import { AccessDenied, type AssetClassId } from '@nexttransit/domain';
import { refuse, type Caller, type Reader } from './caller.js';
import { classCode, dailyMaximum, requiredName } from './values.js';

export interface NewClassMeter {
  kind: MeterKind;
  /** Usage quotidien maximal, en décimale exacte ; `null` : aucune limite. Au-delà, un relevé est mis en quarantaine. */
  maxDailyUsage: string | null;
}
export interface NewClass {
  code: string;
  name: string;
  /** Zéro, un ou plusieurs compteurs : un porteur peut avoir kilomètres et heures moteur. */
  meters: NewClassMeter[];
  requiredIdentifiers: IdentifierKind[];
}

/** Une classe vaut pour tout le client : il faut le droit sur tout le client. */
export async function createClass(
  transaction: TenantTransaction,
  caller: Caller,
  { code, name, meters, requiredIdentifiers }: NewClass,
): Promise<AssetClassId> {
  if (!(await caller.can('asset.manage', null))) throw new AccessDenied();
  const kinds = new Set(meters.map(({ kind }) => kind));
  if (kinds.size !== meters.length) refuse('assets.value_invalid');
  const normalized = classCode(code);
  const taken = await transaction
    .selectFrom('assets.asset_class')
    .select('id')
    .where('code', '=', normalized)
    .executeTakeFirst();
  if (taken) refuse('assets.class_exists');
  const { id } = await transaction
    .insertInto('assets.asset_class')
    .values({
      tenant_id: activeTenant,
      code: normalized,
      name: requiredName(name),
      required_identifiers: [...new Set(requiredIdentifiers)],
      created_by: caller.membershipId,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  if (meters.length > 0) {
    await transaction
      .insertInto('assets.asset_class_meter')
      .values(
        meters.map(({ kind, maxDailyUsage }) => ({
          tenant_id: activeTenant,
          class_id: id,
          kind,
          max_daily_usage: dailyMaximum(maxDailyUsage),
          created_by: caller.membershipId,
        })),
      )
      .execute();
  }
  return id;
}

/**
 * Règle (ou retire, avec `null`) l'usage quotidien maximal d'un compteur de la classe. Les relevés déjà inscrits
 * gardent leur qualité ; la règle vaut pour les suivants.
 */
export async function setDailyMaximum(
  transaction: TenantTransaction,
  caller: Caller,
  { classId, kind, maxDailyUsage }: { classId: AssetClassId; kind: MeterKind; maxDailyUsage: string | null },
): Promise<void> {
  if (!(await caller.can('asset.manage', null))) throw new AccessDenied();
  const value = dailyMaximum(maxDailyUsage);
  // Une classe d'un autre client, ou inexistante : la même réponse qu'un refus de droit.
  const found = await transaction.selectFrom('assets.asset_class').select('id').where('id', '=', classId).executeTakeFirst();
  if (!found) throw new AccessDenied();
  const changed = await transaction
    .updateTable('assets.asset_class_meter')
    .set({ max_daily_usage: value })
    .where('class_id', '=', classId)
    .where('kind', '=', kind)
    .executeTakeFirst();
  if (changed.numUpdatedRows === 0n) refuse('assets.meter_not_in_class');
}

export interface ClassSummary {
  id: AssetClassId;
  code: string;
  name: string;
  requiredIdentifiers: IdentifierKind[];
  meters: { kind: MeterKind; maxDailyUsage: string | null }[];
}

/** Référentiel du client, sans donnée personnelle : lisible par tout membre qui lit des actifs quelque part. */
export async function listClasses(transaction: TenantTransaction, reader: Reader): Promise<ClassSummary[]> {
  // Les classes valent pour tout le client : un droit sur tout le client suffit, même avant le premier lieu.
  if (!(await reader.can('asset.read', null))) {
    const { rows } = await sql<{ allowed: boolean }>`
      SELECT EXISTS ${reader.visibleNodes('asset.read')} AS allowed`.execute(transaction);
    if (rows[0]?.allowed !== true) throw new AccessDenied();
  }
  const classes = await transaction
    .selectFrom('assets.asset_class')
    .select(['id', 'code', 'name', 'required_identifiers'])
    .orderBy('code')
    .execute();
  const meters = await transaction
    .selectFrom('assets.asset_class_meter')
    .select(['class_id', 'kind', 'max_daily_usage'])
    .orderBy('kind')
    .execute();
  return classes.map(({ id, code, name, required_identifiers }) => ({
    id,
    code,
    name,
    requiredIdentifiers: required_identifiers,
    meters: meters
      .filter(({ class_id }) => class_id === id)
      .map(({ kind, max_daily_usage }) => ({ kind, maxDailyUsage: max_daily_usage })),
  }));
}
