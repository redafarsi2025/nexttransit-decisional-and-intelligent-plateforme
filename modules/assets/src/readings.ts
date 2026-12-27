// Relevés de compteur (§20, §21 « Calcul des échéances ») : saisis à la main ou importés, jamais modifiés.
// La qualité est posée par la base : un relevé en baisse ou en saut impossible reste en quarantaine (DQ-ODO-02).
import {
  activeTenant,
  type MeterKind,
  type QuarantineReason,
  type ReadingQuality,
  type SourceLevel,
  type TenantTransaction,
} from '@nexttransit/database';
import {
  AccessDenied,
  type AssetId,
  type AssetMeterId,
  type LegalEntityId,
  type MeterReadingId,
  type OrgNodeId,
  type SourceRecordId,
  type SourceSystemId,
} from '@nexttransit/domain';
import { randomUUID } from 'node:crypto';
import { refuse, type Caller, type Reader } from './caller.js';
import { recordAssetEvent, type Provenance } from './outbox.js';
import { assetPlace, placeOf } from './places.js';
import { reading } from './values.js';

export interface NewReading {
  meterId: AssetMeterId;
  unitCode: string;
  /** Décimale exacte, en texte. */
  value: string;
  readAt: Date;
}

export interface RecordedReading {
  id: MeterReadingId;
  quality: ReadingQuality;
  qualityReason: QuarantineReason | null;
}

export interface ReadingTarget {
  assetId: AssetId;
  site: OrgNodeId;
  legalEntityId: LegalEntityId | null;
}

/** Une ligne d'import : sa source et la ligne elle-même. */
export interface ImportedFrom {
  sourceId: SourceSystemId;
  sourceRecordId: SourceRecordId;
  sourceLevel: SourceLevel;
}

/**
 * Écrit des relevés d'un même actif, du plus ancien au plus récent : la base juge chacun d'après les relevés
 * valides qui l'encadrent, y compris ceux qui viennent d'être écrits. Un événement par relevé.
 */
export async function insertReadings(
  transaction: TenantTransaction,
  caller: Caller,
  target: ReadingTarget,
  readings: NewReading[],
  provenance: Provenance,
  importedFrom: ImportedFrom | null,
): Promise<RecordedReading[]> {
  const recorded: RecordedReading[] = [];
  for (const { meterId, unitCode, value, readAt } of [...readings].sort((a, b) => a.readAt.getTime() - b.readAt.getTime())) {
    const row = await transaction
      .insertInto('assets.meter_reading')
      .values({
        tenant_id: activeTenant,
        asset_meter_id: meterId,
        unit_code: unitCode,
        value: reading(value),
        read_at: readAt,
        source_level: importedFrom?.sourceLevel ?? 'N0',
        source_id: importedFrom?.sourceId ?? null,
        source_record_id: importedFrom?.sourceRecordId ?? null,
        created_by: caller.membershipId,
      })
      .returning(['id', 'value', 'quality', 'quality_reason', 'created_at'])
      .executeTakeFirstOrThrow();
    recorded.push({ id: row.id, quality: row.quality, qualityReason: row.quality_reason });
    await recordAssetEvent(transaction, {
      type: 'MeterReadingRecorded',
      aggregateType: 'meter_reading',
      aggregateId: row.id,
      aggregateVersion: 1,
      payload: {
        assetId: target.assetId,
        assetMeterId: meterId,
        value: row.value,
        unitCode,
        readAt: readAt.toISOString(),
        correctsId: null,
      },
      occurredAt: readAt,
      actor: caller.userId,
      legalEntityId: target.legalEntityId,
      site: target.site,
      provenance,
      quality: row.quality,
    });
  }
  return recorded;
}

export interface ManualReading {
  assetId: AssetId;
  kind: MeterKind;
  /** Décimale exacte, en texte (« 125000.5 »). */
  value: string;
  readAt: Date;
}

/** Saisie d'un relevé, sans télématique (niveau N0). Rend la qualité posée par la base. */
export async function recordReading(
  transaction: TenantTransaction,
  caller: Caller,
  { assetId, kind, value, readAt }: ManualReading,
): Promise<RecordedReading> {
  const asset = await assetPlace(transaction, assetId);
  if (!(await caller.can('meter.record', asset.site))) throw new AccessDenied();
  if (asset.lifecycle === 'RETIRED') refuse('assets.asset_retired');
  const meter = await transaction
    .selectFrom('assets.asset_meter')
    .select(['id', 'unit_code'])
    .where('asset_id', '=', assetId)
    .where('kind', '=', kind)
    .executeTakeFirst();
  if (!meter) refuse('assets.meter_not_in_class');
  const valid = reading(value);
  if (Number.isNaN(readAt.getTime())) refuse('assets.date_invalid');
  if (readAt.getTime() > Date.now()) refuse('assets.reading_future');
  const taken = await transaction
    .selectFrom('assets.meter_reading')
    .select('id')
    .where('asset_meter_id', '=', meter.id)
    .where('read_at', '=', readAt)
    .executeTakeFirst();
  if (taken) refuse('assets.reading_exists');
  const place = await placeOf(transaction, asset.site);
  const [recorded] = await insertReadings(
    transaction,
    caller,
    { assetId, site: asset.site, legalEntityId: place?.legalEntityId ?? null },
    [{ meterId: meter.id, unitCode: meter.unit_code, value: valid, readAt }],
    { channel: caller.channel, correlationId: randomUUID() },
    null,
  );
  if (!recorded) throw new Error('Relevé non écrit');
  return recorded;
}

export interface ReadingSummary {
  id: MeterReadingId;
  kind: MeterKind;
  unitCode: string;
  value: string;
  readAt: Date;
  sourceLevel: SourceLevel;
  imported: boolean;
  quality: ReadingQuality;
  qualityReason: QuarantineReason | null;
}

/** Relevés d'un actif, du plus récent au plus ancien, quarantaine comprise et marquée. */
export async function listReadings(
  transaction: TenantTransaction,
  reader: Reader,
  assetId: AssetId,
  { limit }: { limit: number },
): Promise<ReadingSummary[]> {
  const rows = await transaction
    .selectFrom('assets.meter_reading as r')
    .innerJoin('assets.asset_meter as m', (join) =>
      join.onRef('m.tenant_id', '=', 'r.tenant_id').onRef('m.id', '=', 'r.asset_meter_id'),
    )
    .innerJoin('assets.asset as a', (join) => join.onRef('a.tenant_id', '=', 'm.tenant_id').onRef('a.id', '=', 'm.asset_id'))
    .innerJoin('org.operational_entity as e', (join) =>
      join.onRef('e.tenant_id', '=', 'a.tenant_id').onRef('e.id', '=', 'a.entity_id'),
    )
    .select(['r.id', 'm.kind', 'r.unit_code', 'r.value', 'r.read_at', 'r.source_level', 'r.source_id'])
    .select(['r.quality', 'r.quality_reason'])
    .where('a.id', '=', assetId)
    .where('e.org_node_id', 'in', reader.visibleNodes('asset.read'))
    .orderBy('r.read_at', 'desc')
    .limit(limit)
    .execute();
  return rows.map((row) => ({
    id: row.id,
    kind: row.kind,
    unitCode: row.unit_code,
    value: row.value,
    readAt: row.read_at,
    sourceLevel: row.source_level,
    imported: row.source_id !== null,
    quality: row.quality,
    qualityReason: row.quality_reason,
  }));
}

export interface ReadingAt {
  kind: MeterKind;
  value: string;
  readAt: Date;
  quality: ReadingQuality;
}

/** Relevés d'un actif pris exactement à ces heures : le compteur du moment où une inspection a été faite. */
export async function readingsAt(
  transaction: TenantTransaction,
  reader: Reader,
  assetId: AssetId,
  instants: readonly Date[],
): Promise<ReadingAt[]> {
  if (instants.length === 0) return [];
  const rows = await transaction
    .selectFrom('assets.meter_reading as r')
    .innerJoin('assets.asset_meter as m', (join) =>
      join.onRef('m.tenant_id', '=', 'r.tenant_id').onRef('m.id', '=', 'r.asset_meter_id'),
    )
    .innerJoin('assets.asset as a', (join) => join.onRef('a.tenant_id', '=', 'm.tenant_id').onRef('a.id', '=', 'm.asset_id'))
    .innerJoin('org.operational_entity as e', (join) =>
      join.onRef('e.tenant_id', '=', 'a.tenant_id').onRef('e.id', '=', 'a.entity_id'),
    )
    .select(['m.kind', 'r.value', 'r.read_at', 'r.quality'])
    .where('a.id', '=', assetId)
    .where('e.org_node_id', 'in', reader.visibleNodes('asset.read'))
    .where('r.read_at', 'in', [...new Set(instants)])
    .orderBy('m.kind', 'desc')
    .execute();
  return rows.map(({ kind, value, read_at, quality }) => ({ kind, value, readAt: read_at, quality }));
}
