// Centre d'import (§9.8) : dépôt → correspondance des colonnes → contrôle → exclusion → publication.
// Tout passe par la transaction du client reçue de withTenant ; les droits viennent du module identity.
import { createHash } from 'node:crypto';
import { textLimits, type ImportRegistry, type RegistryBatch, type RegistryRow } from '@nexttransit/contracts';
import {
  activeTenant,
  recordProcessing,
  sql,
  type BatchStatus,
  type Expression,
  type ImportKind,
  type RecordStatus,
  type SourceLevel,
  type TenantTransaction,
} from '@nexttransit/database';
import {
  AccessDenied,
  RuleViolation,
  type IngestionBatchId,
  type LegalEntityId,
  type MembershipId,
  type OrgNodeId,
  type SourceRecordId,
  type SourceSystemId,
} from '@nexttransit/domain';
import {
  checkRows,
  compareRows,
  rankedKey,
  rankRepeats,
  sameValues,
  statusOf,
  validateMapping,
  type CheckedRow,
  type Issue,
  type Mapping,
  type Published,
  type PublishedRank,
} from './check.js';
import { kinds } from './kinds.js';
import { readCsv, type FileLimits } from './csv.js';

export type ImportPermission = 
  | 'import.read'
  | 'import.manage'
  | 'expense.read'
  | 'expense.manage'
  | 'contract.read'
  | 'contract.manage';

/** Un fichier de dépenses, de tiers ou de contrats porte des montants ou des noms : importer ne suffit pas, à aucune étape. */
const alsoDemanded: Partial<
  Record<ImportKind, { 'import.read': 'expense.read' | 'contract.read'; 'import.manage': 'expense.manage' | 'contract.manage' }>
> = {
  EXPENSE: { 'import.read': 'expense.read', 'import.manage': 'expense.manage' },
  THIRD_PARTY: { 'import.read': 'contract.read', 'import.manage': 'contract.manage' },
  CONTRACT: { 'import.read': 'contract.read', 'import.manage': 'contract.manage' },
};

/** Le droit que demande la lecture d'un fichier de cette nature, en plus de `import.read`. */
export const alsoToRead = (kind: ImportKind) => alsoDemanded[kind]?.['import.read'];

/** Refus d'une étape du centre d'import, par un code stable traduit à l'écran. */
export const stepRefusals = [
  'import.owner_inactive',
  'import.site_required',
  'import.site_outside_entity',
  'import.file_name_invalid',
  'import.reason_required',
  'import.record_closed',
  'import.batch_received',
  'import.batch_mapped',
  'import.batch_published',
  'import.batch_rejected',
] as const;
type StepRefusal = (typeof stepRefusals)[number];
const refuse = (code: StepRefusal): never => {
  throw new RuleViolation(code);
};

/** Ce que l'application fournit : la décision du module identity, et l'appartenance qui agit pour écrire. */
export interface Reader {
  can: (permission: ImportPermission, node: OrgNodeId | null) => Promise<boolean>;
}
export interface Caller extends Reader {
  membershipId: MembershipId;
}

/**
 * Le registre qui reçoit les lignes publiées (modules/assets, par l'application). Il contrôle ce que la ligne dit
 * du parc au moment du contrôle et de la publication, et écrit dans la transaction de la publication.
 */
export type Registry = ImportRegistry<TenantTransaction>;

async function demand(caller: Reader, permission: ImportPermission, node: OrgNodeId | null): Promise<void> {
  if (!(await caller.can(permission, node))) throw new AccessDenied();
}

async function demandForKind(
  caller: Reader,
  permission: 'import.read' | 'import.manage',
  kind: ImportKind,
  node: OrgNodeId,
): Promise<void> {
  await demand(caller, permission, node);
  const also = alsoDemanded[kind]?.[permission];
  if (also) await demand(caller, also, node);
}

// ————— Sources —————

export interface NewSource {
  name: string;
  sourceLevel: SourceLevel;
  /** Appartenance active qui répond de la source (§9.10). */
  ownerId: MembershipId;
  /** Intervalle PostgreSQL (« 7 days ») au-delà duquel la source est muette ; `null` : aucune cadence fixée. */
  expectedEvery: string | null;
}

/** Le registre des sources est celui de tout le client : il faut le droit sur tout le client. */
export async function createSource(
  transaction: TenantTransaction,
  caller: Caller,
  { name, sourceLevel, ownerId, expectedEvery }: NewSource,
): Promise<SourceSystemId> {
  await demand(caller, 'import.manage', null);
  const owner = await transaction
    .selectFrom('iam.tenant_membership')
    .select('status')
    .where('id', '=', ownerId)
    .executeTakeFirst();
  if (!owner) throw new AccessDenied();
  if (owner.status !== 'ACTIVE') refuse('import.owner_inactive');
  const { id } = await transaction
    .insertInto('ingest.source_system')
    .values({
      tenant_id: activeTenant,
      name: name.trim(),
      kind: 'FILE',
      source_level: sourceLevel,
      owner_id: ownerId,
      expected_every: expectedEvery,
      created_by: caller.membershipId,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  return id;
}

export interface SourceSummary {
  id: SourceSystemId;
  name: string;
  sourceLevel: SourceLevel;
  ownerId: MembershipId;
}

/** Sources du client, pour choisir où déposer. Il faut lire des imports quelque part chez le client. */
export async function listSources(
  transaction: TenantTransaction,
  reader: Reader,
  visible: Expression<OrgNodeId>,
): Promise<SourceSummary[]> {
  // Un droit sur tout le client suffit, même avant le premier lieu ; sinon, il faut un lieu permis.
  if (!(await reader.can('import.read', null))) {
    const { rows } = await sql<{ allowed: boolean }>`SELECT EXISTS ${visible} AS allowed`.execute(transaction);
    if (rows[0]?.allowed !== true) throw new AccessDenied();
  }
  return transaction
    .selectFrom('ingest.source_system')
    .select(['id', 'name', 'source_level as sourceLevel', 'owner_id as ownerId'])
    .orderBy('name')
    .orderBy('id')
    .execute();
}

// ————— Lots —————

interface BatchRow {
  id: IngestionBatchId;
  source_id: SourceSystemId;
  kind: ImportKind;
  status: BatchStatus;
  headers: string[];
  mapping_version: number | null;
  legal_entity_id: LegalEntityId;
  site_node_id: OrgNodeId | null;
  /** Nœud où se lisent les droits : le site s'il est donné, sinon l'entité juridique. */
  node: OrgNodeId;
}

const openStatuses: BatchStatus[] = ['RECEIVED', 'MAPPED', 'CHECKED'];
const closedRecords: RecordStatus[] = ['EXCLUDED', 'PUBLISHED', 'DUPLICATE'];

/** Lit un lot et vérifie le droit. Avec `lock`, les changements d'un même lot passent l'un après l'autre. */
async function batchFor(
  transaction: TenantTransaction,
  caller: Reader,
  permission: 'import.read' | 'import.manage',
  batchId: IngestionBatchId,
  lock = false,
): Promise<BatchRow> {
  if (lock) {
    await transaction.selectFrom('ingest.ingestion_batch').select('id').where('id', '=', batchId).forNoKeyUpdate().execute();
  }
  const found = await transaction
    .selectFrom('ingest.ingestion_batch as b')
    .innerJoin('org.legal_entity as le', (join) =>
      join.onRef('le.tenant_id', '=', 'b.tenant_id').onRef('le.id', '=', 'b.legal_entity_id'),
    )
    .select(['b.id', 'b.source_id', 'b.kind', 'b.status', 'b.headers', 'b.mapping_version'])
    .select(['b.legal_entity_id', 'b.site_node_id'])
    .select(sql<OrgNodeId>`coalesce(b.site_node_id, le.org_node_id)`.as('node'))
    .where('b.id', '=', batchId)
    .executeTakeFirst();
  if (!found) throw new AccessDenied();
  await demandForKind(caller, permission, found.kind, found.node);
  return found;
}

async function lockSource(transaction: TenantTransaction, sourceId: SourceSystemId): Promise<void> {
  await transaction.selectFrom('ingest.source_system').select('id').where('id', '=', sourceId).forNoKeyUpdate().execute();
}

function requireOpen(batch: BatchRow, allowed: BatchStatus[] = openStatuses): void {
  if (allowed.includes(batch.status)) return;
  const refusals: Record<BatchStatus, StepRefusal> = {
    RECEIVED: 'import.batch_received',
    MAPPED: 'import.batch_mapped',
    CHECKED: 'import.batch_published', // jamais atteint : toute étape ouverte accepte un lot contrôlé
    PUBLISHED: 'import.batch_published',
    REJECTED: 'import.batch_rejected',
  };
  refuse(refusals[batch.status]);
}

async function latestMapping(
  transaction: TenantTransaction,
  sourceId: SourceSystemId,
  kind: ImportKind,
): Promise<{ version: number; mapping: Mapping } | null> {
  const found = await transaction
    .selectFrom('ingest.column_mapping')
    .select(['version', 'mapping'])
    .where('source_id', '=', sourceId)
    .where('kind', '=', kind)
    .orderBy('version', 'desc')
    .limit(1)
    .executeTakeFirst();
  return found ? { version: found.version, mapping: found.mapping as Mapping } : null;
}

export interface NewFile {
  sourceId: SourceSystemId;
  kind: ImportKind;
  legalEntityId: LegalEntityId;
  /** Site de l'entité juridique, facultatif. */
  siteNodeId: OrgNodeId | null;
  fileName: string;
  bytes: Uint8Array;
}
export interface Deposit {
  batchId: IngestionBatchId;
  rowCount: number;
  headers: string[];
  /** Dernière correspondance de cette source pour cette nature, proposée pour ce fichier. */
  proposedMapping: Mapping | null;
}

/**
 * Un fichier de tiers peut porter des noms de personnes avant toute fiche, et les garder s'il n'est jamais publié. Une
 * page de lignes compte pour une lecture, avec le lot pour périmètre (§29.4).
 */
async function recordNames(
  transaction: TenantTransaction,
  operation: 'READ' | 'COLLECT',
  { id, kind }: { id: IngestionBatchId; kind: ImportKind },
): Promise<void> {
  if (!kinds[kind].namesPeople) return;
  await recordProcessing(transaction, { operation, purpose: 'contract_follow_up', subjectType: 'ingestion_batch', subjectIds: [id] });
}

/** Dépose un fichier : l'original et chaque ligne sont gardés tels quels. Un même fichier redéposé crée un nouveau lot. */
export async function depositFile(
  transaction: TenantTransaction,
  caller: Caller,
  file: NewFile,
  limits: FileLimits,
): Promise<Deposit> {
  const entity = await transaction
    .selectFrom('org.legal_entity')
    .select('org_node_id')
    .where('id', '=', file.legalEntityId)
    .executeTakeFirst();
  if (!entity) throw new AccessDenied();
  await demandForKind(caller, 'import.manage', file.kind, file.siteNodeId ?? entity.org_node_id);
  // Un actif se rattache à un site (schéma du noyau, partie 4) : le registre ne se dépose pas sans lui.
  if (file.kind === 'ASSET_REGISTER' && file.siteNodeId === null) refuse('import.site_required');
  if (file.siteNodeId !== null) {
    // Le site doit appartenir à l'entité juridique, directement ou par une unité.
    const { rows } = await sql<{ inside: boolean }>`
      WITH RECURSIVE line AS (
        SELECT n.tenant_id, n.id, n.parent_id FROM org.org_node n WHERE n.id = ${file.siteNodeId}
        UNION ALL
        SELECT n.tenant_id, n.id, n.parent_id
        FROM line JOIN org.org_node n ON n.tenant_id = line.tenant_id AND n.id = line.parent_id
      )
      SELECT EXISTS (SELECT FROM line WHERE id = ${entity.org_node_id}) AS inside`.execute(transaction);
    if (rows[0]?.inside !== true) refuse('import.site_outside_entity');
  }
  const source = await transaction
    .selectFrom('ingest.source_system')
    .select('id')
    .where('id', '=', file.sourceId)
    .executeTakeFirst();
  if (!source) throw new AccessDenied();
  const fileName = file.fileName.trim();
  if (fileName === '' || fileName.length > textLimits.fileName || fileName.includes('\0')) refuse('import.file_name_invalid');

  const csv = readCsv(file.bytes, limits);
  const original = Buffer.from(file.bytes);
  const { id } = await transaction
    .insertInto('ingest.ingestion_batch')
    .values({
      tenant_id: activeTenant,
      source_id: file.sourceId,
      kind: file.kind,
      legal_entity_id: file.legalEntityId,
      site_node_id: file.siteNodeId,
      file_name: fileName,
      file_hash: createHash('sha256').update(original).digest(),
      original,
      delimiter: csv.delimiter,
      headers: JSON.stringify(csv.headers),
      row_count: csv.rows.length,
      created_by: caller.membershipId,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  // Par paquets : PostgreSQL limite le nombre de paramètres d'une requête.
  for (let start = 0; start < csv.rows.length; start += 1000) {
    await transaction
      .insertInto('ingest.source_record')
      .values(
        csv.rows.slice(start, start + 1000).map(({ rowNumber, cells }) => ({
          tenant_id: activeTenant,
          batch_id: id,
          row_number: rowNumber,
          raw: JSON.stringify(cells),
          issues: '[]',
        })),
      )
      .execute();
  }
  await recordNames(transaction, 'COLLECT', { id, kind: file.kind });
  const proposed = await latestMapping(transaction, file.sourceId, file.kind);
  return { batchId: id, rowCount: csv.rows.length, headers: csv.headers, proposedMapping: proposed?.mapping ?? null };
}

/** jsonb range les clés à sa façon : la comparaison se fait champ par champ. */
const sameMapping = (a: Mapping, b: Mapping) =>
  a.dateOrder === b.dateOrder && a.decimalSeparator === b.decimalSeparator && sameValues(a.fields, b.fields);

/** Enregistre la correspondance des colonnes. Une correspondance identique à la dernière la reprend. */
export async function mapColumns(
  transaction: TenantTransaction,
  caller: Caller,
  batchId: IngestionBatchId,
  mapping: Mapping,
): Promise<void> {
  const batch = await batchFor(transaction, caller, 'import.manage', batchId, true);
  requireOpen(batch);
  validateMapping(batch.kind, batch.headers, mapping);
  // Deux correspondances enregistrées au même moment pour la même source prennent deux versions de suite.
  await lockSource(transaction, batch.source_id);
  const stored: Mapping = {
    fields: Object.fromEntries(Object.entries(mapping.fields).sort()),
    dateOrder: mapping.dateOrder,
    decimalSeparator: mapping.decimalSeparator,
  };
  const latest = await latestMapping(transaction, batch.source_id, batch.kind);
  let version = latest?.version ?? 0;
  if (!latest || !sameMapping(latest.mapping, stored)) {
    version += 1;
    await transaction
      .insertInto('ingest.column_mapping')
      .values({
        tenant_id: activeTenant,
        source_id: batch.source_id,
        kind: batch.kind,
        version,
        mapping: JSON.stringify(stored),
        created_by: caller.membershipId,
      })
      .execute();
  }
  await transaction
    .updateTable('ingest.ingestion_batch')
    .set({ mapping_version: version, status: 'MAPPED', version: sql`version + 1` })
    .where('id', '=', batchId)
    .execute();
}

export type RecordCounts = Record<RecordStatus, number>;

async function countRecords(transaction: TenantTransaction, batchId: IngestionBatchId): Promise<RecordCounts> {
  const rows = await transaction
    .selectFrom('ingest.source_record')
    .select(['status', (eb) => eb.fn.countAll<string>().as('count')])
    .where('batch_id', '=', batchId)
    .groupBy('status')
    .execute();
  const counts: RecordCounts = {
    RECEIVED: 0,
    VALID: 0,
    WARNING: 0,
    INVALID: 0,
    EXCLUDED: 0,
    PUBLISHED: 0,
    DUPLICATE: 0,
  };
  for (const { status, count } of rows) counts[status] = Number(count);
  return counts;
}

/** Le lot tel que le registre le reçoit. */
async function registryBatch(transaction: TenantTransaction, batch: BatchRow): Promise<RegistryBatch> {
  const source = await transaction
    .selectFrom('ingest.source_system')
    .select('source_level')
    .where('id', '=', batch.source_id)
    .executeTakeFirstOrThrow();
  return {
    kind: batch.kind,
    batchId: batch.id,
    sourceId: batch.source_id,
    sourceLevel: source.source_level,
    legalEntityId: batch.legal_entity_id,
    siteNodeId: batch.site_node_id,
  };
}

/**
 * Ajoute ce que le registre trouve aux lignes qui seraient publiées : la première de chaque identité, ni rouge, ni
 * déjà publiée par la source. Les autres ne lui sont pas montrées, car elles ne lui arriveront pas.
 */
async function withRegistry(
  transaction: TenantTransaction,
  batch: BatchRow,
  rows: CheckedRow[],
  idOf: ReadonlyMap<number, SourceRecordId>,
  published: Published,
  registry: Registry,
): Promise<CheckedRow[]> {
  const seen = new Set<string>();
  const fresh: RegistryRow[] = [];
  for (const row of rows) {
    const recordId = idOf.get(row.rowNumber);
    if (row.status === 'INVALID' || !row.key || !row.normalized || !recordId) continue;
    const hex = row.key.toString('hex');
    if (published.byKey.has(hex) || seen.has(hex)) continue;
    seen.add(hex);
    fresh.push({ recordId, rowNumber: row.rowNumber, values: row.normalized });
  }
  if (fresh.length === 0) return rows;
  const found = await registry.review(transaction, await registryBatch(transaction, batch), fresh);
  return rows.map((row) => {
    const recordId = idOf.get(row.rowNumber);
    const more = recordId ? found.get(recordId) : undefined;
    if (!more || more.length === 0) return row;
    const issues: Issue[] = [...row.issues, ...more];
    const status = statusOf(issues);
    return status === 'INVALID' ? { ...row, status, issues, normalized: null, key: null } : { ...row, status, issues };
  });
}

/** Valeurs publiées par la source, par clé en hexadécimal. */
async function publishedValues(transaction: TenantTransaction, sourceId: SourceSystemId, keys: string[]) {
  const found = new Map<string, { recordId: SourceRecordId; values: Record<string, string> }>();
  for (let start = 0; start < keys.length; start += 1000) {
    const rows = await transaction
      .selectFrom('ingest.idempotency_ledger as l')
      .innerJoin('ingest.source_record as r', (join) =>
        join.onRef('r.tenant_id', '=', 'l.tenant_id').onRef('r.id', '=', 'l.result_ref'),
      )
      .select(['l.key', 'r.id', 'r.normalized'])
      .where('l.source_id', '=', sourceId)
      .where('l.key', 'in', keys.slice(start, start + 1000).map((hex) => Buffer.from(hex, 'hex')))
      .execute();
    for (const { key, id, normalized } of rows) {
      if (normalized) found.set(key.toString('hex'), { recordId: id, values: normalized });
    }
  }
  return found;
}

/** Lignes déjà publiées de chaque identité, dans l'ordre de leur rang. Un rang publié suit toujours le précédent. */
async function publishedRanks(
  transaction: TenantTransaction,
  batch: BatchRow,
  identities: string[],
  registry: Registry,
): Promise<Map<string, PublishedRank[]>> {
  const found = new Map<string, { recordId: SourceRecordId; values: Record<string, string> }[]>();
  let open = identities;
  for (let rank = 1; open.length > 0; rank += 1) {
    const keyOf = new Map(open.map((hex) => [hex, rankedKey(Buffer.from(hex, 'hex'), rank).toString('hex')]));
    const values = await publishedValues(transaction, batch.source_id, [...keyOf.values()]);
    open = open.filter((hex) => {
      const one = values.get(keyOf.get(hex) ?? '');
      if (one) found.set(hex, [...(found.get(hex) ?? []), one]);
      return one !== undefined;
    });
  }
  const records = [...found.values()].flat().map(({ recordId }) => recordId);
  const standing = await registry.standing(transaction, batch.kind, records);
  return new Map(
    [...found].map(([hex, rows]) => [hex, rows.map(({ recordId, values }) => (standing.has(recordId) ? values : null))]),
  );
}

/** Contrôle les lignes encore ouvertes et écrit le résultat de chacune. */
async function runCheck(transaction: TenantTransaction, batch: BatchRow, registry: Registry): Promise<CheckedRow[]> {
  if (batch.mapping_version === null) refuse('import.batch_received');
  const mapping = await transaction
    .selectFrom('ingest.column_mapping')
    .select('mapping')
    .where('source_id', '=', batch.source_id)
    .where('kind', '=', batch.kind)
    .where('version', '=', batch.mapping_version)
    .executeTakeFirstOrThrow();
  const { rows: context } = await sql<{ now: Date; timezone: string }>`
    SELECT statement_timestamp() AS now, timezone FROM iam.tenant`.execute(transaction);
  const tenant = context[0];
  if (!tenant) throw new AccessDenied();
  const { now, timezone } = tenant;
  const records = await transaction
    .selectFrom('ingest.source_record')
    .select(['id', 'row_number', 'raw'])
    .where('batch_id', '=', batch.id)
    .where('status', 'not in', closedRecords)
    .orderBy('row_number')
    .execute();
  let checked = checkRows(
    batch.kind,
    batch.headers,
    mapping.mapping as Mapping,
    records.map(({ row_number, raw }) => ({ rowNumber: row_number, cells: raw })),
    { now, timeZone: timezone, place: batch.node },
  );
  const published: Published = { byKey: new Map(), identifiers: new Map() };
  const keys = [...new Set(checked.flatMap(({ key }) => (key ? [key.toString('hex')] : [])))];
  if (kinds[batch.kind].repeats) {
    const ranked = rankRepeats(checked, await publishedRanks(transaction, batch, keys, registry));
    checked = ranked.rows;
    published.byKey = ranked.published;
  } else {
    for (const [key, { values }] of await publishedValues(transaction, batch.source_id, keys)) published.byKey.set(key, values);
  }
  // Un identifiant unique se cherche chez tout le client, quelle que soit la source.
  const identifierFields = kinds[batch.kind].uniqueIdentifiers ?? [];
  const identifierValues = [
    ...new Set(checked.flatMap(({ normalized }) => identifierFields.flatMap((field) => normalized?.[field] ?? []))),
  ];
  if (identifierValues.length > 0) {
    const { rows: holders } = await sql<{ field: string; value: string; key: string }>`
      SELECT f.field, r.normalized ->> f.field AS value, encode(r.idempotency_key, 'hex') AS key
      FROM ingest.source_record r
      JOIN ingest.ingestion_batch b ON b.tenant_id = r.tenant_id AND b.id = r.batch_id
      CROSS JOIN unnest(${identifierFields}::text[]) AS f(field)
      WHERE r.status = 'PUBLISHED' AND b.kind = ${batch.kind}
        AND r.normalized ->> f.field = ANY(${identifierValues}::text[])`.execute(transaction);
    for (const { field, value, key } of holders) {
      const byValue = published.identifiers.get(field) ?? new Map<string, Set<string>>();
      byValue.set(value, (byValue.get(value) ?? new Set()).add(key));
      published.identifiers.set(field, byValue);
    }
  }
  const idOf = new Map(records.map(({ id, row_number }) => [row_number, id]));
  const compared = await withRegistry(
    transaction,
    batch,
    compareRows(batch.kind, checked, published),
    idOf,
    published,
    registry,
  );
  if (compared.length > 0) {
    const values = compared.map(({ rowNumber, status, normalized, issues, key }) => ({
      row_number: rowNumber,
      status,
      normalized,
      issues,
      key: key?.toString('hex') ?? null,
    }));
    await sql`
      UPDATE ingest.source_record r
      SET status = v.status, normalized = v.normalized, issues = v.issues,
        idempotency_key = decode(v.key, 'hex'), version = r.version + 1
      FROM jsonb_to_recordset(${JSON.stringify(values)}::jsonb)
        AS v(row_number integer, status text, normalized jsonb, issues jsonb, key text)
      WHERE r.batch_id = ${batch.id} AND r.row_number = v.row_number`.execute(transaction);
  }
  return compared;
}

/** Contrôle le lot. Peut être relancé après une exclusion ou une nouvelle correspondance. */
export async function checkBatch(
  transaction: TenantTransaction,
  caller: Caller,
  batchId: IngestionBatchId,
  registry: Registry,
): Promise<RecordCounts> {
  const batch = await batchFor(transaction, caller, 'import.manage', batchId, true);
  requireOpen(batch, ['MAPPED', 'CHECKED']);
  await runCheck(transaction, batch, registry);
  await transaction
    .updateTable('ingest.ingestion_batch')
    .set({ status: 'CHECKED', version: sql`version + 1` })
    .where('id', '=', batchId)
    .execute();
  return countRecords(transaction, batchId);
}

/** Exclut une ligne. Elle reste au journal avec son motif et son auteur, et ne sera jamais publiée. */
export async function excludeRecord(
  transaction: TenantTransaction,
  caller: Caller,
  recordId: SourceRecordId,
  reason: string,
): Promise<void> {
  const record = await transaction
    .selectFrom('ingest.source_record')
    .select(['batch_id'])
    .where('id', '=', recordId)
    .executeTakeFirst();
  if (!record) throw new AccessDenied();
  const batch = await batchFor(transaction, caller, 'import.manage', record.batch_id, true);
  requireOpen(batch);
  if (reason.trim() === '') refuse('import.reason_required');
  const changed = await transaction
    .updateTable('ingest.source_record')
    .set({
      status: 'EXCLUDED',
      excluded_by: caller.membershipId,
      exclusion_reason: reason.trim(),
      normalized: null,
      idempotency_key: null,
      version: sql`version + 1`,
    })
    .where('id', '=', recordId)
    .where('status', 'not in', closedRecords)
    .executeTakeFirst();
  if (changed.numUpdatedRows === 0n) refuse('import.record_closed');
}

export type Publication =
  | { outcome: 'PUBLISHED'; published: SourceRecordId[]; counts: RecordCounts }
  | { outcome: 'BLOCKED'; counts: RecordCounts }
  | { outcome: 'NEEDS_ACCEPTANCE'; counts: RecordCounts };

/**
 * Publie le lot. Le contrôle est refait juste avant, sous le verrou de la source : deux lots qui portent les mêmes
 * lignes, publiés au même moment, ne les publient qu'une fois. Rien n'est publié, et le lot reste contrôlé avec le
 * résultat du nouveau contrôle :
 * - tant qu'une ligne non exclue est rouge (`BLOCKED`) ;
 * - si le nombre de lignes ambre n'est pas celui que la personne a vu et accepté (`NEEDS_ACCEPTANCE`) : une ligne
 *   ambre demande une décision (§9.9), et la publication l'enregistre, avec son auteur et sa date.
 * Les identifiants rendus sont ceux des lignes publiées, pour la suite du parcours (actifs, relevés, événements).
 */
export async function publishBatch(
  transaction: TenantTransaction,
  caller: Caller,
  batchId: IngestionBatchId,
  { acceptedWarnings }: { acceptedWarnings: number },
  registry: Registry,
): Promise<Publication> {
  const batch = await batchFor(transaction, caller, 'import.manage', batchId, true);
  requireOpen(batch, ['CHECKED']);
  await lockSource(transaction, batch.source_id);
  const checked = await runCheck(transaction, batch, registry);
  if (checked.some(({ status }) => status === 'INVALID')) {
    return { outcome: 'BLOCKED', counts: await countRecords(transaction, batchId) };
  }
  const warnings = checked.filter(({ status }) => status === 'WARNING').length;
  if (warnings !== acceptedWarnings) {
    return { outcome: 'NEEDS_ACCEPTANCE', counts: await countRecords(transaction, batchId) };
  }
  const records = await transaction
    .selectFrom('ingest.source_record')
    .select(['id', 'idempotency_key'])
    .where('batch_id', '=', batchId)
    .where('status', 'in', ['VALID', 'WARNING'])
    .orderBy('row_number')
    .execute();
  // La première ligne d'une identité porte la clé ; les suivantes, et celles déjà publiées, sont des doublons.
  const firstOfKey = new Map<string, SourceRecordId>();
  for (const { id, idempotency_key } of records) {
    const hex = idempotency_key?.toString('hex');
    if (hex && !firstOfKey.has(hex)) firstOfKey.set(hex, id);
  }
  const published: SourceRecordId[] = [];
  const candidates = [...firstOfKey];
  for (let start = 0; start < candidates.length; start += 1000) {
    const inserted = await transaction
      .insertInto('ingest.idempotency_ledger')
      .values(
        candidates.slice(start, start + 1000).map(([hex, id]) => ({
          tenant_id: activeTenant,
          source_id: batch.source_id,
          key: Buffer.from(hex, 'hex'),
          result_ref: id,
        })),
      )
      .onConflict((conflict) => conflict.columns(['tenant_id', 'source_id', 'key']).doNothing())
      .returning('result_ref')
      .execute();
    published.push(...inserted.map(({ result_ref }) => result_ref));
  }
  const ids = records.map(({ id }) => id);
  if (ids.length > 0) {
    await transaction
      .updateTable('ingest.source_record')
      .set({
        status: sql<RecordStatus>`CASE WHEN id = ANY(${published}::uuid[]) THEN 'PUBLISHED' ELSE 'DUPLICATE' END`,
        version: sql`version + 1`,
      })
      .where('id', 'in', ids)
      .execute();
  }
  // Le registre écrit dans la même transaction : s'il refuse, rien n'est publié.
  if (published.length > 0) {
    const rows: RegistryRow[] = [];
    for (let start = 0; start < published.length; start += 1000) {
      const found = await transaction
        .selectFrom('ingest.source_record')
        .select(['id', 'normalized', 'row_number'])
        .where('id', 'in', published.slice(start, start + 1000))
        .execute();
      rows.push(
        ...found.flatMap(({ id, normalized, row_number }) =>
          normalized ? [{ recordId: id, rowNumber: row_number, values: normalized }] : [],
        ),
      );
    }
    const order = new Map(records.map(({ id }, index) => [id, index]));
    rows.sort((a, b) => (order.get(a.recordId) ?? 0) - (order.get(b.recordId) ?? 0));
    await registry.apply(transaction, await registryBatch(transaction, batch), rows);
  }
  await transaction
    .updateTable('ingest.ingestion_batch')
    .set({
      status: 'PUBLISHED',
      decided_by: caller.membershipId,
      accepted_warnings: warnings,
      version: sql`version + 1`,
    })
    .where('id', '=', batchId)
    .execute();
  return { outcome: 'PUBLISHED', published, counts: await countRecords(transaction, batchId) };
}

/** Rejette le lot entier, avec un motif. Rien n'en sera publié ; un nouveau dépôt crée un nouveau lot. */
export async function rejectBatch(
  transaction: TenantTransaction,
  caller: Caller,
  batchId: IngestionBatchId,
  reason: string,
): Promise<void> {
  const batch = await batchFor(transaction, caller, 'import.manage', batchId, true);
  // La base exige une correspondance pour tout lot sorti de « Déposé » (ingestion_batch_mapped_check) : un lot
  // seulement déposé se rejette après l'association de ses colonnes. Sans elle, il reste déposé et n'est rien publié.
  requireOpen(batch, ['MAPPED', 'CHECKED']);
  if (reason.trim() === '') refuse('import.reason_required');
  await transaction
    .updateTable('ingest.ingestion_batch')
    .set({
      status: 'REJECTED',
      decided_by: caller.membershipId,
      rejection_reason: reason.trim(),
      version: sql`version + 1`,
    })
    .where('id', '=', batchId)
    .execute();
}

// ————— Lecture —————

export interface BatchSummary {
  id: IngestionBatchId;
  sourceId: SourceSystemId;
  kind: ImportKind;
  fileName: string;
  /** Empreinte SHA-256 de l'original, en hexadécimal. */
  fileHash: string;
  rowCount: number;
  status: BatchStatus;
  mappingVersion: number | null;
  createdAt: Date;
  createdBy: MembershipId;
  decidedAt: Date | null;
  decidedBy: MembershipId | null;
  rejectionReason: string | null;
  /** Lignes ambre acceptées à la publication ; `null` avant. */
  acceptedWarnings: number | null;
}

const summaryColumns = [
  'b.id',
  'b.source_id as sourceId',
  'b.kind',
  'b.file_name as fileName',
  'b.file_hash',
  'b.row_count as rowCount',
  'b.status',
  'b.mapping_version as mappingVersion',
  'b.created_at as createdAt',
  'b.created_by as createdBy',
  'b.decided_at as decidedAt',
  'b.decided_by as decidedBy',
  'b.rejection_reason as rejectionReason',
  'b.accepted_warnings as acceptedWarnings',
] as const;

/**
 * Les filtres viennent du module identity : `authorize(…).visibleNodes('import.read')`, et le même pour
 * `expense.read`, demandé en plus pour un fichier de dépenses.
 */
export async function listBatches(
  transaction: TenantTransaction,
  visibleNodes: (permission: ImportPermission) => Expression<OrgNodeId>,
): Promise<BatchSummary[]> {
  const rows = await transaction
    .selectFrom('ingest.ingestion_batch as b')
    .innerJoin('org.legal_entity as le', (join) =>
      join.onRef('le.tenant_id', '=', 'b.tenant_id').onRef('le.id', '=', 'b.legal_entity_id'),
    )
    .select(summaryColumns)
    .where(sql<OrgNodeId>`coalesce(b.site_node_id, le.org_node_id)`, 'in', visibleNodes('import.read'))
    .where(
      sql.join(
        Object.entries(alsoDemanded).map(
          ([kind, also]) =>
            sql<boolean>`(b.kind <> ${kind} OR coalesce(b.site_node_id, le.org_node_id) IN ${visibleNodes(also['import.read'])})`,
        ),
        sql` AND `,
      ) as Expression<boolean>,
    )
    .orderBy('b.created_at', 'desc')
    .orderBy('b.id', 'desc')
    .execute();
  return rows.map(({ file_hash, ...row }) => ({ ...row, fileHash: file_hash.toString('hex') }));
}

export async function readBatch(
  transaction: TenantTransaction,
  caller: Reader,
  batchId: IngestionBatchId,
): Promise<BatchSummary & { headers: string[]; counts: RecordCounts }> {
  const batch = await batchFor(transaction, caller, 'import.read', batchId);
  const { file_hash, ...row } = await transaction
    .selectFrom('ingest.ingestion_batch as b')
    .select(summaryColumns)
    .where('b.id', '=', batchId)
    .executeTakeFirstOrThrow();
  return {
    ...row,
    fileHash: file_hash.toString('hex'),
    headers: batch.headers,
    counts: await countRecords(transaction, batchId),
  };
}

/**
 * Correspondance du lot ; avant la première, la dernière de la source pour cette nature, proposée à la personne.
 * `null` : aucune encore.
 */
export async function readMapping(
  transaction: TenantTransaction,
  caller: Reader,
  batchId: IngestionBatchId,
): Promise<Mapping | null> {
  const batch = await batchFor(transaction, caller, 'import.read', batchId);
  if (batch.mapping_version === null) return (await latestMapping(transaction, batch.source_id, batch.kind))?.mapping ?? null;
  const found = await transaction
    .selectFrom('ingest.column_mapping')
    .select('mapping')
    .where('source_id', '=', batch.source_id)
    .where('kind', '=', batch.kind)
    .where('version', '=', batch.mapping_version)
    .executeTakeFirstOrThrow();
  return found.mapping as Mapping;
}

export interface RecordSummary {
  id: SourceRecordId;
  rowNumber: number;
  /** Cellules telles qu'elles ont été lues. */
  raw: string[];
  status: RecordStatus;
  normalized: Record<string, string> | null;
  issues: Issue[];
  excludedAt: Date | null;
  excludedBy: MembershipId | null;
  exclusionReason: string | null;
}

/** Lignes d'un lot, par numéro, page après page (`afterRow`). */
export async function listRecords(
  transaction: TenantTransaction,
  caller: Reader,
  batchId: IngestionBatchId,
  { statuses, afterRow = 0, limit }: { statuses?: RecordStatus[]; afterRow?: number; limit: number },
): Promise<RecordSummary[]> {
  const { kind } = await batchFor(transaction, caller, 'import.read', batchId);
  let query = transaction
    .selectFrom('ingest.source_record')
    .select([
      'id',
      'row_number as rowNumber',
      'raw',
      'status',
      'normalized',
      'issues',
      'excluded_at as excludedAt',
      'excluded_by as excludedBy',
      'exclusion_reason as exclusionReason',
    ])
    .where('batch_id', '=', batchId)
    .where('row_number', '>', afterRow);
  if (statuses) query = query.where('status', 'in', statuses);
  const rows = await query.orderBy('row_number').limit(limit).execute();
  if (rows.length > 0) await recordNames(transaction, 'READ', { id: batchId, kind });
  // Un avertissement vu par une autre personne peut viser un lieu que celle-ci ne lit pas : elle sait qu'il existe,
  // sans ce qu'il dit.
  const readable = new Map<string, boolean>();
  const shown = async (issue: Issue): Promise<Issue> => {
    const place = issue.details?.['place'];
    if (place === undefined) return issue;
    const known = readable.get(place) ?? (await caller.can('expense.read', place as OrgNodeId));
    readable.set(place, known);
    return known ? issue : { code: 'RESTRICTED', severity: issue.severity };
  };
  const records: RecordSummary[] = [];
  for (const row of rows) {
    const issues: Issue[] = [];
    for (const issue of row.issues as Issue[]) issues.push(await shown(issue));
    records.push({ ...row, issues });
  }
  return records;
}
