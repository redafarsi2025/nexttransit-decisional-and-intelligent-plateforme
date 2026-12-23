// Le registre des actifs vu par le centre d'import (packages/contracts, ImportRegistry) : ce qu'une ligne dit du parc
// est contrôlé avant la publication, puis écrit dans la transaction de la publication.
import type { ImportRegistry, RegistryBatch, RegistryIssue, RegistryRow } from '@nexttransit/contracts';
import { sql, type IdentifierKind, type MeterKind, type TenantTransaction } from '@nexttransit/database';
import {
  AccessDenied,
  RuleViolation,
  type AssetClassId,
  type AssetId,
  type AssetMeterId,
  type OrgNodeId,
  type SourceRecordId,
} from '@nexttransit/domain';
import type { Caller } from './caller.js';
import { applyExpenseRows, reviewExpenseRows, standingExpenses } from './expenses.js';
import { placeOf } from './places.js';
import { insertReadings } from './readings.js';
import { registerAsset } from './register.js';
import { calendarDate, identifierCode, modelYear, optionalName, reading } from './values.js';

/** Champs d'une ligne d'import et ce qu'ils désignent au registre. */
const readingFields = [
  ['km_value', 'KM'],
  ['hours_value', 'HOURS'],
] as const satisfies readonly (readonly [string, MeterKind])[];
const identifierFields = [
  ['registration', 'REGISTRATION'],
  ['chassis', 'CHASSIS'],
  ['serial_number', 'SERIAL_NUMBER'],
] as const satisfies readonly (readonly [string, IdentifierKind])[];

type Issues = Map<SourceRecordId, RegistryIssue[]>;
const add = (issues: Issues, row: RegistryRow, issue: RegistryIssue) => {
  issues.set(row.recordId, [...(issues.get(row.recordId) ?? []), issue]);
};

/** Vrai si la règle de saisie refuse la valeur : le contrôle du lot montre la ligne au lieu d'échouer à la publication. */
const refused = (check: () => unknown) => {
  try {
    check();
    return false;
  } catch (error) {
    if (error instanceof RuleViolation) return true;
    throw error;
  }
};
const refusedReadAt = (text: string | undefined) => {
  const time = text === undefined ? Number.NaN : new Date(text).getTime();
  return Number.isNaN(time) || time > Date.now();
};

// ————— Registre des actifs —————

/** Les règles de la saisie (values.ts), appliquées champ par champ. */
const registerChecks: readonly (readonly [string, (value: string) => unknown])[] = [
  ['internal_code', identifierCode],
  ...identifierFields.map(([field]) => [field, identifierCode] as const),
  ['make', optionalName],
  ['model', optionalName],
  ['model_year', (value: string) => modelYear(Number(value))],
  ['commissioned_on', calendarDate],
  ...readingFields.map(([field]) => [field, reading] as const),
];

async function classesByCode(transaction: TenantTransaction, codes: string[]) {
  if (codes.length === 0) return new Map<string, { id: AssetClassId; kinds: Set<MeterKind> }>();
  const rows = await transaction
    .selectFrom('assets.asset_class as c')
    .leftJoin('assets.asset_class_meter as m', (join) =>
      join.onRef('m.tenant_id', '=', 'c.tenant_id').onRef('m.class_id', '=', 'c.id'),
    )
    .select(['c.id', 'c.code', 'm.kind'])
    .where('c.code', 'in', codes)
    .execute();
  const found = new Map<string, { id: AssetClassId; kinds: Set<MeterKind> }>();
  for (const { id, code, kind } of rows) {
    const entry = found.get(code) ?? { id, kinds: new Set<MeterKind>() };
    if (kind) entry.kinds.add(kind);
    found.set(code, entry);
  }
  return found;
}

async function reviewRegister(
  transaction: TenantTransaction,
  caller: Caller,
  batch: RegistryBatch,
  rows: readonly RegistryRow[],
): Promise<Issues> {
  // Le contrôle dit si un code ou un identifiant est déjà au registre du client : il demande le droit de créer
  // des actifs dans le site du lot, pas seulement celui d'importer.
  if (batch.siteNodeId === null || !(await caller.can('asset.manage', batch.siteNodeId))) throw new AccessDenied();
  const issues: Issues = new Map();
  const classes = await classesByCode(transaction, [...new Set(rows.flatMap(({ values }) => values['class_code'] ?? []))]);
  const codes = rows.flatMap(({ values }) => values['internal_code'] ?? []);
  const existing = new Set(
    codes.length === 0
      ? []
      : (
          await transaction.selectFrom('assets.asset').select('internal_code').where('internal_code', 'in', codes).execute()
        ).map(({ internal_code }) => internal_code),
  );
  const claimed = new Set<string>();
  const values = identifierFields.flatMap(([field]) => rows.flatMap(({ values: row }) => row[field] ?? []));
  if (values.length > 0) {
    const held = await transaction
      .selectFrom('assets.asset_identifier')
      .select(['kind', 'value_normalized'])
      .where('value_normalized', 'in', values)
      .where('valid_to', 'is', null)
      .execute();
    for (const { kind, value_normalized } of held) claimed.add(`${kind}:${value_normalized}`);
  }
  for (const row of rows) {
    const { values: line } = row;
    for (const [field, check] of registerChecks) {
      const value = line[field];
      if (value !== undefined && refused(() => check(value))) add(issues, row, { code: 'VALUE_REFUSED', severity: 'RED', field });
    }
    if (readingFields.some(([field]) => line[field] !== undefined) && refusedReadAt(line['reading_at'])) {
      add(issues, row, { code: 'VALUE_REFUSED', severity: 'RED', field: 'reading_at' });
    }
    const assetClass = classes.get(line['class_code'] ?? '');
    if (!assetClass) add(issues, row, { code: 'UNKNOWN_CLASS', severity: 'RED', field: 'class_code' });
    for (const [field, kind] of readingFields) {
      if (assetClass && line[field] !== undefined && !assetClass.kinds.has(kind)) {
        add(issues, row, { code: 'METER_NOT_IN_CLASS', severity: 'RED', field });
      }
    }
    if (existing.has(line['internal_code'] ?? '')) {
      add(issues, row, { code: 'ASSET_EXISTS', severity: 'RED', field: 'internal_code' });
    }
    // Déjà porté par un actif, ou par une ligne précédente du lot : la publication l'écrirait deux fois.
    for (const [field, kind] of identifierFields) {
      const value = line[field];
      if (value === undefined) continue;
      if (claimed.has(`${kind}:${value}`)) add(issues, row, { code: 'IDENTIFIER_IN_USE', severity: 'RED', field });
      claimed.add(`${kind}:${value}`);
    }
  }
  return issues;
}

async function applyRegister(
  transaction: TenantTransaction,
  caller: Caller,
  batch: RegistryBatch,
  rows: readonly RegistryRow[],
): Promise<void> {
  const site = batch.siteNodeId;
  if (site === null) throw new AccessDenied(); // refusé au dépôt ; ne passe jamais ici
  const classes = await classesByCode(transaction, [...new Set(rows.flatMap(({ values }) => values['class_code'] ?? []))]);
  for (const { recordId, values } of rows) {
    const assetClass = classes.get(values['class_code'] ?? '');
    if (!assetClass) throw new AccessDenied(); // contrôlé juste avant, sous le verrou de la source
    const readAt = values['reading_at'];
    await registerAsset(
      transaction,
      caller,
      {
        siteNodeId: site,
        classId: assetClass.id,
        internalCode: values['internal_code'] ?? '',
        identifiers: Object.fromEntries(
          identifierFields.flatMap(([field, kind]) => (values[field] === undefined ? [] : [[kind, values[field]]])),
        ),
        make: values['make'] ?? null,
        model: values['model'] ?? null,
        modelYear: values['model_year'] === undefined ? null : Number(values['model_year']),
        commissionedOn: values['commissioned_on'] ?? null,
        readings:
          readAt === undefined
            ? []
            : readingFields.flatMap(([field, kind]) => {
                const value = values[field];
                return value === undefined ? [] : [{ kind, value, readAt: new Date(readAt) }];
              }),
      },
      { channel: 'import', batchId: batch.batchId, sourceRecordId: recordId, sourceLevel: batch.sourceLevel },
      { sourceId: batch.sourceId, sourceRecordId: recordId, sourceLevel: batch.sourceLevel },
    );
  }
}

// ————— Relevés —————

interface Target {
  assetId: AssetId;
  site: OrgNodeId;
  meters: Map<MeterKind, { id: AssetMeterId; unitCode: string }>;
}

/**
 * Actifs que le lot peut viser : dans son site, ou sous son entité juridique sans site, et que la personne peut
 * relever. Un actif hors de cette portée est « inconnu », comme un actif qui n'existe pas.
 */
async function targets(
  transaction: TenantTransaction,
  caller: Caller,
  batch: RegistryBatch,
  codes: string[],
): Promise<Map<string, Target>> {
  const found = new Map<string, Target>();
  if (codes.length === 0) return found;
  const scope =
    batch.siteNodeId === null
      ? sql<OrgNodeId>`(SELECT le.org_node_id FROM org.legal_entity le WHERE le.id = ${batch.legalEntityId})`
      : sql<OrgNodeId>`${batch.siteNodeId}::uuid`;
  const { rows } = await sql<{
    id: AssetId;
    internal_code: string;
    site: OrgNodeId;
    meter_id: AssetMeterId | null;
    kind: MeterKind | null;
    unit_code: string | null;
  }>`
    WITH RECURSIVE scope AS (
      SELECT n.tenant_id, n.id FROM org.org_node n WHERE n.id = ${scope}
      UNION ALL
      SELECT n.tenant_id, n.id FROM scope JOIN org.org_node n ON n.tenant_id = scope.tenant_id AND n.parent_id = scope.id
    )
    SELECT a.id, a.internal_code, e.org_node_id AS site, m.id AS meter_id, m.kind, m.unit_code
    FROM assets.asset a
    JOIN org.operational_entity e ON e.tenant_id = a.tenant_id AND e.id = a.entity_id
    LEFT JOIN assets.asset_meter m ON m.tenant_id = a.tenant_id AND m.asset_id = a.id
    WHERE a.internal_code = ANY(${codes}::text[]) AND a.lifecycle <> 'RETIRED'
      AND e.org_node_id IN (SELECT id FROM scope)
      AND e.org_node_id IN ${caller.visibleNodes('meter.record')}`.execute(transaction);
  for (const row of rows) {
    const target = found.get(row.internal_code) ?? { assetId: row.id, site: row.site, meters: new Map() };
    if (row.meter_id && row.kind && row.unit_code) target.meters.set(row.kind, { id: row.meter_id, unitCode: row.unit_code });
    found.set(row.internal_code, target);
  }
  return found;
}

interface Candidate {
  row: RegistryRow;
  field: string;
  meterId: AssetMeterId;
  value: string;
  readAt: string;
}

/** Pour chaque valeur : un relevé au même instant (même valeur ou non), et le motif de quarantaine qu'elle aurait. */
async function judge(transaction: TenantTransaction, candidates: Candidate[]) {
  if (candidates.length === 0) return [];
  const { rows } = await sql<{ index: number; existing: string | null; same: boolean | null; issue: string | null }>`
    SELECT v.index, r.id::text AS existing, r.value = v.value::numeric AS same,
      assets.reading_issue(v.meter_id, v.value::numeric, v.read_at::timestamptz) AS issue
    FROM jsonb_to_recordset(${JSON.stringify(
      candidates.map(({ meterId, value, readAt }, index) => ({ index, meter_id: meterId, value, read_at: readAt })),
    )}::jsonb) AS v(index integer, meter_id uuid, value text, read_at text)
    LEFT JOIN assets.meter_reading r ON r.asset_meter_id = v.meter_id AND r.read_at = v.read_at::timestamptz
    ORDER BY v.index`.execute(transaction);
  return rows;
}

function candidatesOf(rows: readonly RegistryRow[], found: Map<string, Target>, issues: Issues | null): Candidate[] {
  const candidates: Candidate[] = [];
  for (const row of rows) {
    const target = found.get(row.values['asset_code'] ?? '');
    if (!target) {
      if (issues) add(issues, row, { code: 'UNKNOWN_ASSET', severity: 'RED', field: 'asset_code' });
      continue;
    }
    for (const [field, kind] of readingFields) {
      const value = row.values[field];
      if (value === undefined) continue;
      const meter = target.meters.get(kind);
      if (!meter) {
        if (issues) add(issues, row, { code: 'METER_NOT_IN_CLASS', severity: 'RED', field });
        continue;
      }
      candidates.push({ row, field, meterId: meter.id, value, readAt: row.values['read_at'] ?? '' });
    }
  }
  return candidates;
}

async function reviewReadings(
  transaction: TenantTransaction,
  caller: Caller,
  batch: RegistryBatch,
  rows: readonly RegistryRow[],
): Promise<Issues> {
  const issues: Issues = new Map();
  const found = await targets(transaction, caller, batch, [...new Set(rows.flatMap(({ values }) => values['asset_code'] ?? []))]);
  const valid = rows.filter((row) => {
    const faults = [
      ...readingFields.flatMap(([field]) => {
        const value = row.values[field];
        return value !== undefined && refused(() => reading(value)) ? [field] : [];
      }),
      ...(refusedReadAt(row.values['read_at']) ? ['read_at'] : []),
    ];
    for (const field of faults) add(issues, row, { code: 'VALUE_REFUSED', severity: 'RED', field });
    return faults.length === 0;
  });
  const candidates = candidatesOf(valid, found, issues);
  const verdicts = await judge(transaction, candidates);
  for (const { index, existing, same, issue } of verdicts) {
    const candidate = candidates[index];
    if (!candidate) continue;
    const { row, field } = candidate;
    if (existing !== null) {
      // Le même relevé, saisi ou importé ailleurs : rien de nouveau. Une autre valeur au même instant : contradiction.
      add(issues, row, same ? { code: 'READING_EXISTS', severity: 'AMBER', field } : { code: 'READING_CONFLICT', severity: 'RED', field });
    } else if (issue === 'DECREASE') {
      add(issues, row, { code: 'METER_DECREASE', severity: 'AMBER', field });
    } else if (issue === 'JUMP') {
      add(issues, row, { code: 'METER_JUMP', severity: 'AMBER', field });
    }
  }
  return issues;
}

async function applyReadings(
  transaction: TenantTransaction,
  caller: Caller,
  batch: RegistryBatch,
  rows: readonly RegistryRow[],
): Promise<void> {
  const found = await targets(transaction, caller, batch, [...new Set(rows.flatMap(({ values }) => values['asset_code'] ?? []))]);
  const candidates = candidatesOf(rows, found, null);
  if (candidates.length !== rows.reduce((count, { values }) => count + readingFields.filter(([field]) => values[field] !== undefined).length, 0)) {
    throw new AccessDenied(); // contrôlé juste avant, sous le verrou de la source
  }
  const verdicts = await judge(transaction, candidates);
  const legalEntities = new Map<OrgNodeId, Awaited<ReturnType<typeof placeOf>>>();
  for (const { index, existing, same } of verdicts) {
    const candidate = candidates[index];
    if (!candidate) continue;
    if (existing !== null && same === true) continue; // déjà au registre : accepté comme tel à la publication
    const target = found.get(candidate.row.values['asset_code'] ?? '');
    if (!target) throw new AccessDenied();
    if (!legalEntities.has(target.site)) legalEntities.set(target.site, await placeOf(transaction, target.site));
    const meter = [...target.meters.values()].find(({ id }) => id === candidate.meterId);
    await insertReadings(
      transaction,
      caller,
      { assetId: target.assetId, site: target.site, legalEntityId: legalEntities.get(target.site)?.legalEntityId ?? null },
      [{ meterId: candidate.meterId, unitCode: meter?.unitCode ?? '', value: candidate.value, readAt: new Date(candidate.readAt) }],
      { channel: 'import', batchId: batch.batchId, sourceRecordId: candidate.row.recordId, sourceLevel: batch.sourceLevel },
      { sourceId: batch.sourceId, sourceRecordId: candidate.row.recordId, sourceLevel: batch.sourceLevel },
    );
  }
}

/** Le registre, pour la personne qui publie : ses droits sur les actifs s'ajoutent à ceux de l'import. */
export function assetImportRegistry(caller: Caller): ImportRegistry<TenantTransaction> {
  const steps = {
    ASSET_REGISTER: { review: reviewRegister, apply: applyRegister },
    METER_READING: { review: reviewReadings, apply: applyReadings },
    EXPENSE: { review: reviewExpenseRows, apply: applyExpenseRows },
  };
  const step = (kind: RegistryBatch['kind']) => {
    if (kind === 'THIRD_PARTY' || kind === 'CONTRACT') throw new Error(`Nature d'un autre registre : ${kind}`);
    return steps[kind];
  };
  return {
    review: (transaction, batch, rows) => step(batch.kind).review(transaction, caller, batch, rows),
    standing: async (transaction, kind, records) =>
      kind === 'EXPENSE' ? standingExpenses(transaction, caller, records) : new Set(records),
    apply: (transaction, batch, rows) => step(batch.kind).apply(transaction, caller, batch, rows),
  };
}
