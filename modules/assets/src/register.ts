// Registre des actifs (§20) : un actif est créé dans un site, avec sa classe, ses compteurs, ses identifiants et,
// s'il est connu, son premier relevé. Rien n'est rempli d'office : un champ absent est montré comme manquant.
import { randomUUID } from 'node:crypto';
import {
  activeTenant,
  createOperationalEntity,
  sql,
  type AssetLifecycle,
  type IdentifierKind,
  type MeterKind,
  type TenantTransaction,
} from '@nexttransit/database';
import {
  AccessDenied,
  type AssetClassId,
  type AssetId,
  type LegalEntityId,
  type OrgNodeId,
} from '@nexttransit/domain';
import { refuse, translated, type Caller, type Reader } from './caller.js';
import { recordAssetEvent, type Provenance } from './outbox.js';
import { assetPlace, placeOf } from './places.js';
import { insertReadings, type ImportedFrom } from './readings.js';
import { calendarDate, identifierCode, modelYear, optionalName, reading, recentDay } from './values.js';

export interface NewAsset {
  siteNodeId: OrgNodeId;
  classId: AssetClassId;
  internalCode: string;
  /** Vide ou `null` : absent. */
  identifiers: Partial<Record<IdentifierKind, string | null>>;
  make?: string | null;
  model?: string | null;
  modelYear?: number | null;
  /** « AAAA-MM-JJ » */
  commissionedOn?: string | null;
  /** Premier relevé, facultatif : sans relevé, aucune échéance au compteur ne sera calculée. */
  readings: { kind: MeterKind; value: string; readAt: Date }[];
}

export interface Registration {
  assetId: AssetId;
}

/** Création d'un actif, saisie ou importée. Le droit se lit sur le site. */
export async function registerAsset(
  transaction: TenantTransaction,
  caller: Caller,
  asset: NewAsset,
  provenance: Provenance = { channel: caller.channel, correlationId: randomUUID() },
  importedFrom: ImportedFrom | null = null,
): Promise<Registration> {
  if (!(await caller.can('asset.manage', asset.siteNodeId))) throw new AccessDenied();
  const place = await placeOf(transaction, asset.siteNodeId);
  if (!place) throw new AccessDenied();
  if (place.type !== 'SITE') refuse('assets.not_a_site');
  const assetClass = await transaction
    .selectFrom('assets.asset_class')
    .select('id')
    .where('id', '=', asset.classId)
    .executeTakeFirst();
  if (!assetClass) throw new AccessDenied();
  const classMeters = await transaction
    .selectFrom('assets.asset_class_meter')
    .select('kind')
    .where('class_id', '=', asset.classId)
    .execute();
  const kinds = new Set(classMeters.map(({ kind }) => kind));
  for (const { kind, value, readAt } of asset.readings) {
    if (!kinds.has(kind)) refuse('assets.meter_not_in_class');
    reading(value);
    if (Number.isNaN(readAt.getTime())) refuse('assets.date_invalid');
    if (readAt.getTime() > Date.now()) refuse('assets.reading_future');
  }
  if (new Set(asset.readings.map(({ kind }) => kind)).size !== asset.readings.length) refuse('assets.value_invalid');

  const internalCode = identifierCode(asset.internalCode);
  const taken = await transaction
    .selectFrom('assets.asset')
    .select('id')
    .where('internal_code', '=', internalCode)
    .executeTakeFirst();
  if (taken) refuse('assets.asset_exists');
  const identifiers = Object.entries(asset.identifiers).flatMap(([kind, value]) =>
    value === null || value.trim() === '' ? [] : [{ kind: kind as IdentifierKind, value: identifierCode(value) }],
  );
  for (const { kind, value } of identifiers) {
    const holder = await transaction
      .selectFrom('assets.asset_identifier')
      .select('id')
      .where('kind', '=', kind)
      .where('value_normalized', '=', value)
      .where('valid_to', 'is', null)
      .executeTakeFirst();
    // Montré à une personne, jamais fusionné (§9.7, §20) : l'actif n'est pas créé.
    if (holder) refuse('assets.identifier_in_use');
  }

  const entityId = await createOperationalEntity(transaction, {
    entityType: 'ASSET',
    orgNodeId: asset.siteNodeId,
    label: internalCode,
    createdBy: caller.membershipId,
  });
  const created = await transaction
    .insertInto('assets.asset')
    .values({
      tenant_id: activeTenant,
      entity_id: entityId,
      class_id: asset.classId,
      internal_code: internalCode,
      make: optionalName(asset.make),
      model: optionalName(asset.model),
      model_year: modelYear(asset.modelYear),
      commissioned_on: calendarDate(asset.commissionedOn),
      source_record_id: importedFrom?.sourceRecordId ?? null,
      created_by: caller.membershipId,
    })
    .returning(['id', 'lifecycle', 'created_at'])
    .executeTakeFirstOrThrow();
  const meters =
    kinds.size === 0
      ? []
      : await transaction
          .insertInto('assets.asset_meter')
          .values(
            [...kinds].map((kind) => ({
              tenant_id: activeTenant,
              asset_id: created.id,
              class_id: asset.classId,
              kind,
              created_by: caller.membershipId,
            })),
          )
          .returning(['id', 'kind', 'unit_code'])
          .execute();
  if (identifiers.length > 0) {
    await transaction
      .insertInto('assets.asset_identifier')
      .values(
        identifiers.map(({ kind, value }) => ({
          tenant_id: activeTenant,
          asset_id: created.id,
          kind,
          value_normalized: value,
          created_by: caller.membershipId,
        })),
      )
      .execute();
  }
  await recordAssetEvent(transaction, {
    type: provenance.channel === 'import' ? 'AssetImported' : 'AssetCreated',
    aggregateType: 'asset',
    aggregateId: created.id,
    aggregateVersion: 1,
    payload: { entityId, classId: asset.classId, internalCode, lifecycle: created.lifecycle },
    occurredAt: created.created_at,
    actor: caller.userId,
    legalEntityId: place.legalEntityId,
    site: asset.siteNodeId,
    provenance,
  });
  const byKind = new Map(meters.map((meter) => [meter.kind, meter]));
  await insertReadings(
    transaction,
    caller,
    { assetId: created.id, site: asset.siteNodeId, legalEntityId: place.legalEntityId },
    asset.readings.flatMap(({ kind, value, readAt }) => {
      const meter = byKind.get(kind);
      return meter ? [{ meterId: meter.id, unitCode: meter.unit_code, value, readAt }] : [];
    }),
    provenance,
    importedFrom,
  );
  return { assetId: created.id };
}

/** Brouillon → Actif (annexe D). Un transfert, lui, ne change pas le cycle de vie (M-02). */
export async function activateAsset(transaction: TenantTransaction, caller: Caller, assetId: AssetId): Promise<void> {
  const asset = await assetPlace(transaction, assetId, true);
  if (!(await caller.can('asset.manage', asset.site))) throw new AccessDenied();
  if (asset.lifecycle !== 'DRAFT') refuse('assets.lifecycle_transition');
  const changed = await transaction
    .updateTable('assets.asset')
    .set({ lifecycle: 'ACTIVE', version: sql`version + 1` })
    .where('id', '=', assetId)
    .returning(['version'])
    .executeTakeFirstOrThrow();
  const place = await placeOf(transaction, asset.site);
  await recordAssetEvent(transaction, {
    type: 'AssetLifecycleChanged',
    aggregateType: 'asset',
    aggregateId: assetId,
    aggregateVersion: changed.version,
    payload: { from: 'DRAFT', to: 'ACTIVE' },
    occurredAt: new Date(),
    actor: caller.userId,
    legalEntityId: place?.legalEntityId ?? null,
    site: asset.site,
    provenance: { channel: caller.channel, correlationId: randomUUID() },
  });
}

/**
 * Actif → Sorti du parc (annexe D), pour toujours. `exitedOn` : le jour de la sortie s'il est connu ; `null` : inconnu,
 * et une dépense de cet actif est alors seulement à vérifier (règle 8). Refusé avec des travaux en cours.
 */
export async function retireAsset(
  transaction: TenantTransaction,
  caller: Caller,
  assetId: AssetId,
  exitedOn: string | null,
): Promise<void> {
  const asset = await assetPlace(transaction, assetId, true);
  if (!(await caller.can('asset.manage', asset.site))) throw new AccessDenied();
  if (asset.lifecycle === 'RETIRED') refuse('assets.asset_retired');
  if (asset.lifecycle !== 'ACTIVE') refuse('assets.lifecycle_transition');
  const changed = await translated(
    () =>
      transaction
        .updateTable('assets.asset')
        .set({ lifecycle: 'RETIRED', exited_on: exitedOn === null ? null : recentDay(exitedOn), version: sql`version + 1` })
        .where('id', '=', assetId)
        .returning(['version'])
        .executeTakeFirstOrThrow(),
    {
      asset_exit_future: 'assets.exit_future',
      asset_exit_before_commissioning: 'assets.exit_before_commissioning',
      asset_exit_unfinished: 'assets.exit_unfinished',
      asset_exit_custody: 'assets.exit_custody',
    },
  );
  const place = await placeOf(transaction, asset.site);
  await recordAssetEvent(transaction, {
    type: 'AssetLifecycleChanged',
    aggregateType: 'asset',
    aggregateId: assetId,
    aggregateVersion: changed.version,
    payload: { from: 'ACTIVE', to: 'RETIRED' },
    occurredAt: new Date(),
    actor: caller.userId,
    legalEntityId: place?.legalEntityId ?? null,
    site: asset.site,
    provenance: { channel: caller.channel, correlationId: randomUUID() },
  });
}

/** Champs d'un actif que la personne peut encore remplir ; leur absence ne bloque rien (partie 4). */
export type MissingField = 'make' | 'model' | 'modelYear' | 'commissionedOn' | IdentifierKind | `reading.${MeterKind}`;

export interface AssetSummary {
  id: AssetId;
  internalCode: string;
  classId: AssetClassId;
  classCode: string;
  className: string;
  lifecycle: AssetLifecycle;
  siteNodeId: OrgNodeId;
  siteName: string;
  legalEntityId: LegalEntityId | null;
  make: string | null;
  model: string | null;
  modelYear: number | null;
  commissionedOn: string | null;
  /** Jour de sortie du parc ; `null` : actif présent, ou jour inconnu. */
  exitedOn: string | null;
  identifiers: { kind: IdentifierKind; value: string }[];
  /** Dernier relevé valide de chaque compteur ; `null` : aucun relevé valide, jamais zéro. */
  meters: { kind: MeterKind; unitCode: string; lastValue: string | null; lastReadAt: Date | null }[];
  missing: MissingField[];
  imported: boolean;
}

interface SummaryRow {
  id: AssetId;
  internal_code: string;
  class_id: AssetClassId;
  class_code: string;
  class_name: string;
  required_identifiers: IdentifierKind[];
  lifecycle: AssetLifecycle;
  site_node_id: OrgNodeId;
  site_name: string;
  make: string | null;
  model: string | null;
  model_year: number | null;
  commissioned_on: string | null;
  exited_on: string | null;
  imported: boolean;
  identifiers: { kind: IdentifierKind; value: string }[];
  meters: { kind: MeterKind; unit_code: string; last_value: string | null; last_read_at: string | null }[];
}

/** Actifs que la personne peut lire, par identifiant interne. `assetId` : un seul. */
async function summaries(
  transaction: TenantTransaction,
  reader: Reader,
  { assetId, limit }: { assetId?: AssetId; limit: number },
): Promise<AssetSummary[]> {
  const { rows } = await sql<SummaryRow>`
    SELECT a.id, a.internal_code, a.class_id, c.code AS class_code, c.name AS class_name, c.required_identifiers,
      a.lifecycle, e.org_node_id AS site_node_id, n.name AS site_name, a.make, a.model, a.model_year,
      to_char(a.commissioned_on, 'YYYY-MM-DD') AS commissioned_on, to_char(a.exited_on, 'YYYY-MM-DD') AS exited_on,
      a.source_record_id IS NOT NULL AS imported,
      coalesce((SELECT json_agg(json_build_object('kind', i.kind, 'value', i.value_normalized) ORDER BY i.kind)
        FROM assets.asset_identifier i
        WHERE i.tenant_id = a.tenant_id AND i.asset_id = a.id AND i.valid_to IS NULL), '[]') AS identifiers,
      coalesce((SELECT json_agg(json_build_object('kind', m.kind, 'unit_code', m.unit_code,
          'last_value', last.value::text, 'last_read_at', last.read_at) ORDER BY m.kind)
        FROM assets.asset_meter m
        LEFT JOIN LATERAL (
          SELECT r.value, r.read_at FROM assets.meter_reading r
          WHERE r.tenant_id = m.tenant_id AND r.asset_meter_id = m.id AND r.quality = 'VALID'
          ORDER BY r.read_at DESC LIMIT 1
        ) last ON true
        WHERE m.tenant_id = a.tenant_id AND m.asset_id = a.id), '[]') AS meters
    FROM assets.asset a
    JOIN assets.asset_class c ON c.tenant_id = a.tenant_id AND c.id = a.class_id
    JOIN org.operational_entity e ON e.tenant_id = a.tenant_id AND e.id = a.entity_id
    JOIN org.org_node n ON n.tenant_id = e.tenant_id AND n.id = e.org_node_id
    WHERE e.org_node_id IN ${reader.visibleNodes('asset.read')}
      ${assetId === undefined ? sql`` : sql`AND a.id = ${assetId}`}
    ORDER BY a.internal_code
    LIMIT ${limit}`.execute(transaction);
  const places = new Map<OrgNodeId, LegalEntityId | null>();
  const result: AssetSummary[] = [];
  for (const row of rows) {
    if (!places.has(row.site_node_id)) {
      places.set(row.site_node_id, (await placeOf(transaction, row.site_node_id))?.legalEntityId ?? null);
    }
    const held = new Set(row.identifiers.map(({ kind }) => kind));
    const missing: MissingField[] = [
      ...(row.make === null ? (['make'] as const) : []),
      ...(row.model === null ? (['model'] as const) : []),
      ...(row.model_year === null ? (['modelYear'] as const) : []),
      ...(row.commissioned_on === null ? (['commissionedOn'] as const) : []),
      ...row.required_identifiers.filter((kind) => !held.has(kind)),
      ...row.meters.filter(({ last_value }) => last_value === null).map(({ kind }) => `reading.${kind}` as const),
    ];
    result.push({
      id: row.id,
      internalCode: row.internal_code,
      classId: row.class_id,
      classCode: row.class_code,
      className: row.class_name,
      lifecycle: row.lifecycle,
      siteNodeId: row.site_node_id,
      siteName: row.site_name,
      legalEntityId: places.get(row.site_node_id) ?? null,
      make: row.make,
      model: row.model,
      modelYear: row.model_year,
      commissionedOn: row.commissioned_on,
      exitedOn: row.exited_on,
      identifiers: row.identifiers,
      meters: row.meters.map(({ kind, unit_code, last_value, last_read_at }) => ({
        kind,
        unitCode: unit_code,
        lastValue: last_value,
        lastReadAt: last_read_at === null ? null : new Date(last_read_at),
      })),
      missing,
      imported: row.imported,
    });
  }
  return result;
}

export function listAssets(
  transaction: TenantTransaction,
  reader: Reader,
  { limit }: { limit: number },
): Promise<AssetSummary[]> {
  return summaries(transaction, reader, { limit });
}

/** Un actif, ou le refus commun à « interdit » et « inexistant ». */
export async function readAsset(transaction: TenantTransaction, reader: Reader, assetId: AssetId): Promise<AssetSummary> {
  const [found] = await summaries(transaction, reader, { assetId, limit: 1 });
  if (!found) throw new AccessDenied();
  return found;
}
