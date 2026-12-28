// Les indicateurs d'entretien et de réparation (annexe B, §16.4) : entretiens faits à temps (FL-03), en retard (FL-04),
// réparations répétées (FL-07), durée de réparation (FL-14) et usage entre deux pannes (FL-15). Chaque chiffre sort avec ses
// lignes, comptées ou écartées : ici on compte des ordres et des échéances, jamais une part estimée.
import { maintenanceFormulas, meanDuration, repairDuration, repeatedRepairs, shareOf, usagePerFailure } from '@nexttransit/calculation-engine';
import type { IndicatorGap, IndicatorLine, IndicatorQuestion, IndicatorReading, IndicatorSubject } from '@nexttransit/contracts';
import { activeTenant, sql, tenantToday, type RawBuilder, type TenantTransaction } from '@nexttransit/database';
import type { AssetId, OrgNodeId, WorkOrderId } from '@nexttransit/domain';
import type { Reader } from './caller.js';
import { closedRepairs, systemsOf, type ClosedRepair } from './repairs.js';
import { serviceDuesOf, withinTolerance, type AssetServiceDue, type ServicedAsset } from './service-dues.js';

type Outcome = IndicatorReading['outcome'];
type Missing = Extract<Outcome, { status: 'INSUFFICIENT_DATA' }>['missing'];

const missing = (what: Missing): Outcome => ({ status: 'INSUFFICIENT_DATA', missing: what });
const gap = (code: IndicatorGap['code'], count: number): IndicatorGap[] => (count > 0 ? [{ code, count }] : []);
const one = (counts: boolean) => ({ value: counts ? '1' : '0', unit: 'COUNT' as const });

/** Le sujet demandé contient-il ce fait ? */
const isIn = (subject: IndicatorSubject, assetId: string, nodeId: string): boolean =>
  subject.kind === 'ALL' || (subject.kind === 'NODE' ? subject.nodes.includes(nodeId as OrgNodeId) : subject.kind === 'ASSET' && subject.id === assetId);

const line = (more: Omit<IndicatorLine, 'startedAt' | 'endedAt' | 'origin'> & Partial<IndicatorLine>): IndicatorLine => ({
  startedAt: null,
  endedAt: null,
  origin: null,
  ...more,
});

// ————— FL-03 et FL-04 —————

type PlacedDue = AssetServiceDue & { nodeId: OrgNodeId };

/** Les échéances du jour des équipements du sujet, chacune à son site d'aujourd'hui. */
async function duesOf(transaction: TenantTransaction, { subject }: IndicatorQuestion, equipment: readonly ServicedAsset[]) {
  const mine = equipment.filter(({ id, siteId, lifecycle }) => (lifecycle === 'ACTIVE' || lifecycle === 'IN_TRANSFER') && isIn(subject, id, siteId));
  const siteOf = new Map(mine.map(({ id, siteId }) => [id, siteId]));
  const { dues } = await serviceDuesOf(transaction, mine);
  return dues.flatMap((due): PlacedDue[] => {
    const nodeId = siteOf.get(due.asset.id);
    return nodeId === undefined ? [] : [{ ...due, nodeId }];
  });
}

const dueLine = (due: PlacedDue, more: Pick<IndicatorLine, 'counted' | 'reason' | 'quantity' | 'base'>): IndicatorLine =>
  line({
    recordType: 'SERVICE',
    recordId: due.plan.id,
    parentId: due.asset.id,
    label: `${due.asset.internalCode} · ${due.plan.name}`,
    nodeId: due.nodeId,
    place: due.asset.siteName,
    day: due.dueOn,
    ...more,
  });
const unknownDue = (due: PlacedDue) => dueLine(due, { counted: false, reason: 'UNKNOWN_DUE', quantity: null, base: null });

/** Un compteur valide, lu au plus tard ce jour-là, avait-il atteint cette valeur ? */
const reachedBy = (tenant: RawBuilder<unknown>, asset: RawBuilder<unknown>, kind: RawBuilder<unknown>, value: RawBuilder<unknown>, day: string) =>
  sql<boolean>`EXISTS (SELECT FROM assets.meter_points(${tenant}, ${asset}, ${kind}) m WHERE m.day <= ${day}::date AND m.value >= ${value})`;

/** Les échéances en retard aujourd'hui dont le seuil était déjà atteint ce jour-là : à sa date, ou sur un compteur lu. */
async function overdueSince<Due extends PlacedDue>(transaction: TenantTransaction, dues: readonly Due[], day: string): Promise<Due[]> {
  const reached = dues.flatMap((due, position) =>
    due.criteria.flatMap(({ state, kind, dueOn, dueValue }) =>
      state === 'OVERDUE' ? [{ position, asset_id: due.asset.id, kind, due_on: kind === 'DAYS' ? dueOn : null, due_value: dueValue }] : [],
    ),
  );
  const { rows } = await sql<{ position: number }>`
    SELECT DISTINCT r.position FROM jsonb_to_recordset(${JSON.stringify(reached)}::jsonb)
      AS r(position integer, asset_id uuid, kind text, due_on date, due_value numeric)
    WHERE CASE WHEN r.kind = 'DAYS' THEN r.due_on <= ${day}::date
      ELSE ${reachedBy(activeTenant, sql`r.asset_id`, sql`r.kind`, sql`r.due_value`, day)} END`.execute(transaction);
  const kept = new Set(rows.map(({ position }) => position));
  return dues.filter((_, position) => kept.has(position));
}

interface DoneService {
  id: WorkOrderId;
  assetId: AssetId;
  code: string;
  plan: string;
  doneOn: string;
  nodeId: OrgNodeId;
  place: string;
  onTime: boolean | null;
}

/**
 * Les entretiens faits par un ordre signé, au site où était l'équipement ce jour-là : ceux de la période, et ceux faits
 * après, hors tolérance, dont l'échéance était déjà passée au dernier jour. Un retard rattrapé depuis reste un retard.
 */
async function servicesDone(transaction: TenantTransaction, reader: Reader, { subject, period }: IndicatorQuestion): Promise<DoneService[]> {
  const nodes = reader.visibleNodes('asset.read');
  const { rows } = await sql<DoneService>`
    SELECT w.id, a.id AS "assetId", a.internal_code AS code, p.name AS plan, to_char(b.done_on, 'YYYY-MM-DD') AS "doneOn",
      n.id AS "nodeId", n.name AS place, ${withinTolerance} AS "onTime"
    FROM maintenance.service_baseline b
    JOIN maintenance.service_plan p ON p.tenant_id = b.tenant_id AND p.id = b.plan_id
    JOIN maintenance.work_order w ON w.tenant_id = b.tenant_id AND w.id = b.work_order_id
    JOIN assets.asset a ON a.tenant_id = b.tenant_id AND a.id = b.asset_id
    JOIN org.operational_entity e ON e.tenant_id = a.tenant_id AND e.id = a.entity_id
    JOIN assets.asset_stay s ON s.tenant_id = a.tenant_id AND s.asset_id = a.id
      AND (s.starts_at IS NULL OR s.starts_at <= w.closed_at) AND (s.ends_at IS NULL OR s.ends_at > w.closed_at)
    JOIN org.org_node n ON n.tenant_id = s.tenant_id AND n.id = s.org_node_id
    WHERE b.source = 'WORK_ORDER' AND b.done_on >= ${period.firstDay}::date AND (b.done_on <= ${period.lastDay}::date OR EXISTS (
        SELECT FROM maintenance.due_item d
        WHERE d.tenant_id = b.tenant_id AND d.work_order_id = b.work_order_id AND d.plan_id = b.plan_id AND NOT d.within_tolerance
          AND CASE WHEN d.kind = 'DAYS' THEN ${period.lastDay}::date - d.reference_on >= d.interval_value
            ELSE ${reachedBy(sql`d.tenant_id`, sql`d.asset_id`, sql`d.kind`, sql`d.reference_value + d.interval_value`, period.lastDay)} END))
      AND CASE WHEN ${subject.kind === 'ASSET' ? subject.id : null}::uuid IS NULL THEN s.org_node_id IN ${nodes}
        ELSE a.id = ${subject.kind === 'ASSET' ? subject.id : null}::uuid AND e.org_node_id IN ${nodes} END
    ORDER BY b.done_on DESC, w.number DESC, p.name`.execute(transaction);
  return rows.filter(({ assetId, nodeId }) => isIn(subject, assetId, nodeId));
}

/**
 * FL-03 : les entretiens faits dans leur tolérance, sur ceux faits dans la période et ceux qui y étaient dus et ont dépassé
 * leur tolérance, faits depuis ou non : un mois passé ne s'améliore pas parce qu'un retard est rattrapé plus tard. Un
 * entretien dont la tolérance ne se vérifie pas est écarté et compté à part.
 */
async function servicesOnTime(
  transaction: TenantTransaction,
  reader: Reader,
  question: IndicatorQuestion,
  equipment: readonly ServicedAsset[],
): Promise<IndicatorReading> {
  const done = await servicesDone(transaction, reader, question);
  const dues = await duesOf(transaction, question, equipment);
  const late = await overdueSince(transaction, dues.filter(({ state }) => state === 'OVERDUE'), question.period.lastDay);
  const judged = done.filter(({ onTime }) => onTime !== null);
  const kept = judged.filter(({ onTime }) => onTime).length;
  const whole = judged.length + late.length;
  const value = shareOf(kept, whole, 'UP');
  return {
    formula: maintenanceFormulas['FL-03'],
    outcome: value === null ? missing('SERVICES') : { status: 'COMPUTED', value, numerator: String(kept), denominator: String(whole) },
    lines: [
      ...late.map((due) => dueLine(due, { counted: true, reason: 'OVERDUE', quantity: one(false), base: '1' })),
      ...done.map(({ id, assetId, code, plan, doneOn, nodeId, place, onTime }) =>
        line({
          counted: onTime !== null,
          reason: onTime === null ? 'UNKNOWN_TOLERANCE' : onTime ? 'ON_TIME' : 'LATE',
          recordType: 'WORK_ORDER',
          recordId: id,
          parentId: assetId,
          label: `${code} · ${plan}`,
          nodeId,
          place,
          day: doneOn,
          quantity: onTime === null ? null : one(onTime),
          base: onTime === null ? null : '1',
        }),
      ),
    ],
    gaps: gap('UNKNOWN_TOLERANCE', done.length - judged.length),
    currencies: [],
  };
}

/** FL-04 : les entretiens en retard aujourd'hui, tolérance passée. Le passé ne se recompte pas : la période doit contenir ce jour. */
async function servicesOverdue(
  transaction: TenantTransaction,
  _reader: Reader,
  question: IndicatorQuestion,
  equipment: readonly ServicedAsset[],
): Promise<IndicatorReading> {
  const formula = maintenanceFormulas['FL-04'];
  if (question.period.lastDay < (await tenantToday(transaction))) return { formula, outcome: missing('TODAY'), lines: [], gaps: [], currencies: [] };
  const dues = await duesOf(transaction, question, equipment);
  const unknown = dues.filter(({ state }) => state === 'UNKNOWN');
  const late = dues.filter(({ state }) => state === 'OVERDUE');
  const known = dues.length > unknown.length;
  return {
    formula,
    outcome: known
      ? { status: 'COMPUTED', value: String(late.length), numerator: String(late.length), denominator: null }
      : missing(dues.length === 0 ? 'SERVICE_PLANS' : 'KNOWN_DUES'),
    lines: [...late.map((due) => dueLine(due, { counted: true, reason: 'OVERDUE', quantity: one(true), base: null })), ...unknown.map(unknownDue)],
    gaps: gap('UNKNOWN_DUES', unknown.length),
    currencies: [],
  };
}

/** `equipment` : les équipements en service que la personne lit, avec leurs compteurs. */
export const serviceIndicators = { 'FL-03': servicesOnTime, 'FL-04': servicesOverdue };

// ————— FL-07 et FL-14 —————

const repairLine = (repair: ClosedRepair, more: Pick<IndicatorLine, 'counted' | 'reason' | 'quantity' | 'base'>): IndicatorLine =>
  line({
    recordType: 'WORK_ORDER',
    recordId: repair.id,
    parentId: repair.assetId,
    label: repair.code,
    nodeId: repair.nodeId,
    place: repair.place,
    day: null,
    startedAt: repair.openedAt,
    endedAt: repair.closedAt,
    ...more,
  });

/** Les réparations closes du sujet que la personne lit, de la plus récente à la plus ancienne. */
const repairsOf = (all: readonly ClosedRepair[], { subject }: IndicatorQuestion) =>
  all.filter(({ readable, assetId, nodeId }) => readable && isIn(subject, assetId, nodeId)).reverse();

/** Les réparations closes d'une période, et celles qui en répètent une autre. Se lit une fois, pour un lieu ou pour tous. */
export interface RepairHistory {
  repairs: readonly ClosedRepair[];
  repeated: ReadonlySet<string>;
  windowDays: number | null;
}
/** `windowDays` : les jours que le client a donnés à la règle CAE-03 ; `null` : pas réglé. */
export async function repairHistory(
  transaction: TenantTransaction,
  reader: Reader,
  { from, to }: Pick<IndicatorQuestion['period'], 'from' | 'to'>,
  windowDays: number | null,
): Promise<RepairHistory> {
  const repairs = await closedRepairs(transaction, reader, { from, to });
  const named = repairs.filter((repair) => systemsOf(repair).length > 0);
  if (windowDays === null || named.length === 0) return { repairs, repeated: new Set(), windowDays };
  // Comparées à celles d'avant la période, aussi loin que la fenêtre remonte depuis l'ouverture la plus ancienne.
  const earliest = Math.min(...named.map(({ openedAt }) => openedAt.getTime())) - windowDays * 86_400_000;
  const before = earliest < from.getTime() ? await closedRepairs(transaction, reader, { from: new Date(earliest), to: from }) : [];
  const repeated = repeatedRepairs(
    [...before, ...repairs].flatMap((repair) =>
      systemsOf(repair).map((system) => ({
        id: repair.id,
        key: `${repair.assetId} ${system}`,
        openedAt: repair.openedAt.getTime(),
        closedAt: repair.closedAt.getTime(),
      })),
    ),
    windowDays,
  );
  return { repairs, repeated, windowDays };
}

/**
 * FL-07 : les réparations d'un système déjà réparé peu avant sur le même équipement, sur toutes celles dont le système est
 * nommé. Sans fenêtre donnée par le client, aucun chiffre.
 */
export function repairsRepeated({ repairs, repeated, windowDays }: RepairHistory, question: IndicatorQuestion): IndicatorReading {
  const mine = repairsOf(repairs, question);
  const named = mine.filter((repair) => systemsOf(repair).length > 0);
  const again = named.filter(({ id }) => repeated.has(id)).length;
  const value = windowDays === null ? null : shareOf(again, named.length, 'DOWN');
  return {
    formula: maintenanceFormulas['FL-07'],
    outcome:
      value !== null
        ? { status: 'COMPUTED', value, numerator: String(again), denominator: String(named.length) }
        : missing(windowDays === null ? 'REPAIR_WINDOW' : 'NAMED_REPAIRS'),
    lines: mine.map((repair) => {
      if (systemsOf(repair).length === 0) return repairLine(repair, { counted: false, reason: 'UNNAMED_SYSTEM', quantity: null, base: null });
      if (windowDays === null) return repairLine(repair, { counted: false, reason: 'NO_WINDOW', quantity: null, base: null });
      const isAgain = repeated.has(repair.id);
      return repairLine(repair, { counted: true, reason: isAgain ? 'REPEATED' : 'NOT_REPEATED', quantity: one(isAgain), base: '1' });
    }),
    gaps: [...gap('REPAIR_WINDOW', windowDays ?? 0), ...gap('UNNAMED_SYSTEM', mine.length - named.length)],
    currencies: [],
  };
}

/** FL-14 : du début des travaux à la remise en service, sans l'attente de pièces, en moyenne par réparation close. */
export async function repairTime(transaction: TenantTransaction, reader: Reader, question: IndicatorQuestion): Promise<IndicatorReading> {
  const { from, to } = question.period;
  const measured = repairsOf(await closedRepairs(transaction, reader, { from, to }), question).map((repair) => ({
    repair,
    lasted: repairDuration(repair.steps.map(({ status, at }) => ({ status, at: Date.parse(at) })), repair.closedAt.getTime()),
  }));
  const durations = measured.flatMap(({ lasted }) => (lasted === null ? [] : [lasted]));
  const result = meanDuration(durations);
  return {
    formula: maintenanceFormulas['FL-14'],
    outcome:
      result === null
        ? missing('REPAIRS')
        : { status: 'COMPUTED', value: String(result.mean), numerator: String(result.total), denominator: String(durations.length) },
    lines: measured.map(({ repair, lasted }) =>
      lasted === null
        ? repairLine(repair, { counted: false, reason: 'NEVER_STARTED', quantity: null, base: null })
        : repairLine(repair, { counted: true, reason: 'REPAIRED', quantity: { value: String(lasted), unit: 'DURATION' }, base: '1' }),
    ),
    gaps: gap('NEVER_STARTED', measured.length - durations.length),
    currencies: [],
  };
}

// ————— FL-15 —————

/** L'usage mesuré d'un équipement de la classe ; le module des actifs le donne. */
export interface ClassUse {
  assetId: AssetId;
  code: string;
  nodeId: OrgNodeId;
  place: string;
  first: { day: string } | null;
  last: { day: string } | null;
  usage: string | null;
}

/**
 * FL-15 : l'usage de la classe divisé par ses pannes. Une panne est un ordre correctif non annulé, ouvert entre les deux
 * compteurs qui mesurent l'usage : une panne sans usage mesuré fausserait la moyenne. Sous l'effectif minimal, aucun chiffre.
 */
export async function usageBetweenFailures(
  transaction: TenantTransaction,
  reader: Reader,
  _question: IndicatorQuestion,
  uses: readonly ClassUse[],
  minimumFailures: number,
): Promise<IndicatorReading> {
  const measured = uses.filter(({ usage }) => usage !== null);
  const spans = measured.map(({ assetId, first, last }) => ({ asset_id: assetId, first_day: first?.day, last_day: last?.day }));
  const { rows: failures } = await sql<{ id: WorkOrderId; assetId: AssetId; day: string }>`
    SELECT w.id, w.asset_id AS "assetId", to_char(o.day, 'YYYY-MM-DD') AS day
    FROM jsonb_to_recordset(${JSON.stringify(spans)}::jsonb) AS u(asset_id uuid, first_day date, last_day date)
    JOIN maintenance.work_order w ON w.asset_id = u.asset_id AND w.kind = 'CORRECTIVE' AND w.status <> 'CANCELLED'
    JOIN iam.tenant t ON t.tenant_id = w.tenant_id
    CROSS JOIN LATERAL (SELECT (w.proposed_at AT TIME ZONE t.timezone)::date AS day) o
    WHERE o.day > u.first_day AND o.day <= u.last_day
    ORDER BY w.proposed_at DESC, w.id`.execute(transaction);
  const result = usagePerFailure(measured.flatMap(({ usage }) => usage ?? []), failures.length, minimumFailures);
  const counted = result.status === 'COMPUTED';
  const aside = counted || result.missing === 'ENOUGH_FAILURES' ? 'TOO_FEW_FAILURES' : 'NO_USAGE';
  const useOf = new Map(measured.map((use) => [use.assetId, use]));
  const assetLine = ({ assetId, code, nodeId, place, last, usage }: ClassUse): IndicatorLine =>
    line({
      counted: counted && usage !== null,
      reason: usage === null ? 'NO_USAGE' : counted ? 'USED' : aside,
      recordType: 'ASSET',
      recordId: assetId,
      parentId: null,
      label: code,
      nodeId,
      place,
      day: last?.day ?? null,
      quantity: usage === null ? null : { value: usage, unit: 'USE' },
      base: null,
    });
  return {
    formula: maintenanceFormulas['FL-15'],
    outcome: counted
      ? { status: 'COMPUTED', value: result.value, numerator: result.usage, denominator: String(failures.length) }
      : missing(result.missing),
    lines: [
      ...uses.map(assetLine),
      ...failures.flatMap(({ id, assetId, day }) => {
        const use = useOf.get(assetId);
        if (!use) return [];
        const { code, nodeId, place } = use;
        const common = { recordType: 'WORK_ORDER' as const, recordId: id, parentId: assetId, label: code, nodeId, place, day, quantity: null };
        return [line({ ...common, counted, reason: counted ? 'FAILURE' : aside, base: '1' })];
      }),
    ],
    gaps: [
      ...gap('MINIMUM_FAILURES', !counted && result.missing === 'ENOUGH_FAILURES' ? minimumFailures : 0),
      ...gap('WITHOUT_USAGE', uses.length - measured.length),
      ...((await reader.can('asset.read', null)) ? [] : [{ code: 'READABLE_PLACES_ONLY' as const }]),
    ],
    currencies: [],
  };
}
