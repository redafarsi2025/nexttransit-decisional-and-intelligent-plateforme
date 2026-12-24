// Un résultat figé : écrit avec toutes ses lignes quand un dossier ou un rapport cite un chiffre, et relu tel quel. Une
// donnée corrigée ensuite ne le change pas. Il se lit avec les droits de ses données, sur le lieu de chacune de ses lignes.
import type { IndicatorPermission, IndicatorResponse, IndicatorSummary } from '@nexttransit/contracts';
import { activeTenant, sql, type TenantTransaction } from '@nexttransit/database';
import { AccessDenied, type KpiResultId, type OperationalEntityId, type OrgNodeId } from '@nexttransit/domain';
import { translated, type Caller, type Reader } from './caller.js';
import { lineToRead, targetReached, usedChoices, type CheckedReading, type ReadLine } from './readings.js';
import { demandReadable } from './registry.js';

/** Le sujet figé : une entité opérationnelle (équipement, contrat, chantier) ou un lieu. */
export interface FrozenSubject {
  entityId: OperationalEntityId | null;
  /** Le lieu lui-même, ou celui de l'entité. */
  nodeId: OrgNodeId;
}

/** Fige un calcul et toutes ses lignes, dans la transaction de ce qui le cite. */
export async function freezeReading(
  transaction: TenantTransaction,
  caller: Caller,
  { definition, question, reading }: CheckedReading,
  { entityId, nodeId }: FrozenSubject,
): Promise<KpiResultId> {
  await demandReadable(caller, definition, nodeId);
  const { outcome, lines, gaps } = reading;
  const computed = outcome.status === 'COMPUTED' ? outcome : null;
  const used = usedChoices(definition, question);
  const { id } = await translated(() =>
    transaction
      .insertInto('kpi.kpi_result')
      .values({
        tenant_id: activeTenant,
        kpi_code: definition.code,
        kpi_version: definition.version,
        entity_id: entityId,
        org_node_id: entityId === null ? nodeId : null,
        first_day: question.period.firstDay,
        last_day: question.period.lastDay,
        period_from: question.period.from,
        period_to: question.period.to,
        currency: used.currency,
        per_unit: used.meter,
        status: outcome.status,
        missing: outcome.status === 'COMPUTED' ? null : outcome.missing,
        value: computed?.value ?? null,
        numerator: computed?.numerator ?? null,
        denominator: computed?.denominator ?? null,
        target: definition.target,
        gaps: JSON.stringify(gaps),
        line_count: lines.length,
        computed_by: caller.membershipId,
      })
      .returning('id')
      .executeTakeFirstOrThrow(),
  );
  const packetRows = 2000; // lignes par ordre INSERT
  for (let first = 0; first < lines.length; first += packetRows) {
    const packet = lines.slice(first, first + packetRows).map((line, index) => ({
      ...lineToRead(line),
      position: first + index + 1,
      counted: line.counted,
      nodeId: line.nodeId,
    }));
    await sql`
      INSERT INTO kpi.kpi_input_link (tenant_id, result_id, position, counted, reason, record_type, record_id, parent_id, label,
        org_node_id, place, day, started_at, ended_at, quantity, unit, currency, base, origin)
      SELECT ${activeTenant}, ${id}, l.position, l.counted, l.reason, l."recordType", l."recordId", l."parentId", l.label,
        l."nodeId", l.place, l.day, l."startedAt", l."endedAt", l.quantity, l.unit, l.currency, l.base, l.origin
      FROM jsonb_to_recordset(${JSON.stringify(packet)}::jsonb) AS l(position integer, counted boolean, reason text,
        "recordType" text, "recordId" uuid, "parentId" uuid, label text, "nodeId" uuid, place text, day date,
        "startedAt" timestamptz, "endedAt" timestamptz, quantity numeric, unit text, currency text, base numeric, origin text)
      ORDER BY l.position`.execute(transaction);
  }
  return id;
}

type Outcome = { status: 'COMPUTED'; value: string; numerator: string; denominator: string | null } | { status: 'INSUFFICIENT_DATA'; missing: string };
interface ResultRow extends Omit<IndicatorSummary, 'outcome' | 'period'> {
  id: KpiResultId;
  permissions: IndicatorPermission[];
  /** Le lieu du sujet maintenant, et ceux de toutes ses lignes. */
  nodes: OrgNodeId[];
  first_day: string;
  last_day: string;
  period_from: Date;
  period_to: Date;
  outcome: Outcome;
  computed_at: Date;
  computed_by: string | null;
  rounding: string | null;
  counted: number;
  excluded: number;
}

async function resultRows(transaction: TenantTransaction, ids: readonly KpiResultId[]): Promise<ResultRow[]> {
  const { rows } = await sql<ResultRow>`
    SELECT r.id, r.kpi_code AS code, r.kpi_version AS version, to_char(v.since, 'YYYY-MM-DD') AS since, v.assumption,
      d.domain, d.steward, d.unit, d.direction, d.nature, d.aggregation, d.subjects, d.accepts_target AS "acceptsTarget", d.permissions,
      trim_scale(r.target)::text AS target,
      json_build_object('kind', coalesce(e.entity_type, 'NODE'), 'id', r.org_node_id, 'label', coalesce(e.label, n.name)) AS subject,
      l.nodes || coalesce(e.org_node_id, r.org_node_id) AS nodes,
      to_char(r.first_day, 'YYYY-MM-DD') AS first_day, to_char(r.last_day, 'YYYY-MM-DD') AS last_day, r.period_from, r.period_to,
      r.currency, r.per_unit AS meter,
      CASE r.status WHEN 'COMPUTED' THEN json_build_object('status', r.status, 'value', r.value::text,
        'numerator', trim_scale(r.numerator)::text, 'denominator', trim_scale(r.denominator)::text)
      ELSE json_build_object('status', r.status, 'missing', r.missing) END AS outcome,
      r.gaps, r.computed_at, m.display_name AS computed_by,
      CASE WHEN r.numerator <> l.sum THEN trim_scale(r.numerator - l.sum)::text END AS rounding, l.counted, l.excluded
    FROM kpi.kpi_result r
    JOIN kpi.kpi_definition d ON d.code = r.kpi_code
    JOIN kpi.kpi_version v ON v.kpi_code = r.kpi_code AND v.version = r.kpi_version
    LEFT JOIN org.operational_entity e ON e.tenant_id = r.tenant_id AND e.id = r.entity_id
    LEFT JOIN org.org_node n ON n.tenant_id = r.tenant_id AND n.id = r.org_node_id
    LEFT JOIN iam.tenant_member_view m ON m.tenant_id = r.tenant_id AND m.membership_id = r.computed_by
    CROSS JOIN LATERAL (
      SELECT coalesce(array_agg(DISTINCT i.org_node_id), '{}') AS nodes, coalesce(sum(i.quantity) FILTER (WHERE i.counted), 0) AS sum,
        (count(*) FILTER (WHERE i.counted))::integer AS counted, (count(*) FILTER (WHERE NOT i.counted))::integer AS excluded
      FROM kpi.kpi_input_link i WHERE i.tenant_id = r.tenant_id AND i.result_id = r.id
    ) l
    WHERE r.id = ANY(${[...ids]}::uuid[])`.execute(transaction);
  return rows;
}

/** Un seul lieu fermé à la personne suffit à refuser tout le résultat : sa valeur en dirait le contenu. */
async function isReadable(reader: Reader, { permissions, nodes }: ResultRow): Promise<boolean> {
  for (const permission of permissions) {
    if (await reader.can(permission, null)) continue;
    for (const node of new Set(nodes)) if (!(await reader.can(permission, node))) return false;
  }
  return true;
}

function summaryOf(row: ResultRow): IndicatorSummary {
  const { code, version, since, assumption, domain, steward, unit, direction, nature, aggregation, subjects, acceptsTarget } = row;
  return {
    ...{ code, version, since, assumption, domain, steward, unit, direction, nature, aggregation, subjects, acceptsTarget },
    target: row.target,
    subject: row.subject,
    period: { firstDay: row.first_day, lastDay: row.last_day, from: row.period_from.toISOString(), to: row.period_to.toISOString() },
    currency: row.currency,
    meter: row.meter,
    outcome: (row.outcome.status === 'COMPUTED'
      ? { ...row.outcome, targetReached: targetReached(row, row.outcome.value, row.target) }
      : row.outcome) as IndicatorSummary['outcome'],
    gaps: row.gaps,
  };
}

/** Les résultats que la personne a le droit de lire ; les autres n'y sont pas. */
export async function readSummaries(
  transaction: TenantTransaction,
  reader: Reader,
  ids: readonly KpiResultId[],
): Promise<Map<KpiResultId, IndicatorSummary>> {
  const readable = new Map<KpiResultId, IndicatorSummary>();
  if (ids.length === 0) return readable;
  for (const row of await resultRows(transaction, ids)) if (await isReadable(reader, row)) readable.set(row.id, summaryOf(row));
  return readable;
}

/** Le panneau d'un résultat figé, avec les lignes de ce jour-là. */
export async function readResult(
  transaction: TenantTransaction,
  reader: Reader,
  id: KpiResultId,
  { part, page, size }: { part: 'counted' | 'excluded'; page: number; size: number },
): Promise<IndicatorResponse> {
  const [row] = await resultRows(transaction, [id]);
  if (!row || !(await isReadable(reader, row))) throw new AccessDenied();
  const { rows: lines } = await sql<Omit<ReadLine, 'startedAt' | 'endedAt'> & { startedAt: Date | null; endedAt: Date | null }>`
    SELECT i.reason, i.record_type AS "recordType", i.record_id AS "recordId", i.parent_id AS "parentId", i.label, i.place,
      to_char(i.day, 'YYYY-MM-DD') AS day, i.started_at AS "startedAt", i.ended_at AS "endedAt",
      trim_scale(i.quantity)::text AS quantity, i.unit, i.currency, trim_scale(i.base)::text AS base, i.origin
    FROM kpi.kpi_input_link i WHERE i.result_id = ${id} AND i.counted = ${part === 'counted'}
    ORDER BY i.position LIMIT ${size} OFFSET ${(page - 1) * size}`.execute(transaction);
  const total = part === 'counted' ? row.counted : row.excluded;
  return {
    ...summaryOf(row),
    responsible: null,
    currencies: [],
    frozen: { id, computedAt: row.computed_at.toISOString(), computedBy: row.computed_by },
    rounding: row.rounding,
    counts: { counted: row.counted, excluded: row.excluded },
    part,
    lines: lines.map((line) => ({ ...line, startedAt: line.startedAt?.toISOString() ?? null, endedAt: line.endedAt?.toISOString() ?? null })),
    page,
    pages: Math.max(1, Math.ceil(total / size)),
  };
}
