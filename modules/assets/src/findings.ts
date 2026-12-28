// Ce que ce module donne aux règles CAE (annexe H) : le coût d'un équipement face à sa classe (CAE-02), les documents qui
// expirent (CAE-05) et les relevés de compteur en quarantaine (CAE-06). Des faits datés et les limites du client : jamais
// une cause, une personne, un fournisseur ni un gain.
import { classMedian, documentCover, judgeCost, judgeDocument, judgeMeter, type MeterInput, type RuleResult } from '@nexttransit/calculation-engine';
import { judgedKey, ongoing, type RuleFinding, type RuleReport } from '@nexttransit/contracts';
import { shiftDay, sql, tenantCurrency, tenantTimeZone, tenantToday, type TenantTransaction } from '@nexttransit/database';
import type { AssetClassId, AssetId, OperationalEntityId, OrgNodeId } from '@nexttransit/domain';
import type { Reader } from './caller.js';
import { trackedOf } from './documents.js';

const isSignalled = (result: RuleResult) => result === 'FAIL' || result === 'REVIEW_REQUIRED';

/** Les réglages de CAE-02, tous donnés par le client. */
export interface CostLimits {
  costMultiple: string;
  minimumGroup: number;
  periodDays: number;
}

/**
 * CAE-02 : les dépenses d'un équipement sur les derniers jours, comparées à la médiane des équipements de sa classe, dans la
 * même entité juridique, en service depuis le début de ces jours. Celui qui n'a aucune dépense, ou une dans une autre devise
 * ou payée par une autre entité, n'entre pas dans la médiane : ce n'est pas un coût nul. Le total et la médiane réunissent
 * plusieurs sites : le constat ne se lit qu'avec le droit de lire les dépenses de toute l'entité.
 */
export async function costsAboveGroup(transaction: TenantTransaction, limits: CostLimits): Promise<RuleReport> {
  const today = await tenantToday(transaction);
  const currency = await tenantCurrency(transaction);
  const timeZone = await tenantTimeZone(transaction);
  const firstDay = shiftDay(today, 1 - limits.periodDays);
  const { rows } = await sql<{
    id: AssetId;
    entityId: OperationalEntityId;
    legalNode: OrgNodeId;
    code: string;
    classId: AssetClassId;
    className: string;
    whole: boolean;
    amount: string | null;
    cancelled: { spentOn: string; cancelledOn: string }[];
  }>`
    WITH RECURSIVE place AS (
      SELECT n.id, n.id AS root FROM org.org_node n WHERE n.parent_id IS NULL
      UNION ALL
      SELECT n.id, place.root FROM place JOIN org.org_node n ON n.parent_id = place.id
    )
    SELECT a.id, a.entity_id AS "entityId", h.root AS "legalNode", a.internal_code AS code, c.id AS "classId", c.name AS "className",
      (a.activated_at AT TIME ZONE ${timeZone}::text)::date <= ${firstDay}::date AS whole, s.amount, s.cancelled
    FROM assets.asset a
    JOIN assets.asset_class c ON c.tenant_id = a.tenant_id AND c.id = a.class_id
    JOIN org.operational_entity o ON o.tenant_id = a.tenant_id AND o.id = a.entity_id
    JOIN place h ON h.id = o.org_node_id
    CROSS JOIN LATERAL (
      SELECT CASE WHEN bool_and(e.currency = ${currency} AND p.root = h.root) FILTER (WHERE e.cancelled_at IS NULL)
          THEN trim_scale(sum(e.amount) FILTER (WHERE e.cancelled_at IS NULL))::text END AS amount,
        coalesce(json_agg(json_build_object('spentOn', to_char(e.spent_on, 'YYYY-MM-DD'),
          'cancelledOn', to_char(e.cancelled_at AT TIME ZONE ${timeZone}::text, 'YYYY-MM-DD'))) FILTER (WHERE e.cancelled_at IS NOT NULL), '[]') AS cancelled
      FROM assets.expense e JOIN place p ON p.id = e.org_node_id
      WHERE e.tenant_id = a.tenant_id AND e.asset_id = a.id AND e.spent_on BETWEEN ${firstDay}::date AND ${today}::date
    ) s
    WHERE a.lifecycle IN ('ACTIVE', 'IN_TRANSFER') ORDER BY a.id`.execute(transaction);
  const groupOf = ({ legalNode, classId }: Pick<(typeof rows)[number], 'legalNode' | 'classId'>) => `${legalNode} ${classId}`;
  const totals = new Map<string, { amounts: string[]; without: number }>();
  for (const row of rows) {
    if (!row.whole) continue;
    const group = totals.get(groupOf(row)) ?? { amounts: [], without: 0 };
    if (row.amount === null) group.without += 1;
    else group.amounts.push(row.amount);
    totals.set(groupOf(row), group);
  }
  const groups = new Map(
    [...totals].map(([key, { amounts, without }]) => [key, { compared: amounts.length, without, median: classMedian(amounts, limits.minimumGroup) }]),
  );
  // Un constat par équipement et par entité juridique : passé à une autre, il n'est plus comparé aux mêmes.
  const periodOf = (node: OrgNodeId) => node.toUpperCase();
  const { costMultiple, minimumGroup, periodDays } = limits;
  const settings = { costMultiple, minimumGroup, periodDays };
  const findings: RuleFinding[] = [];
  const insufficient: RuleReport['insufficient'] = [];
  const followed = new Set<string>();
  const known = new Map<string, (typeof rows)[number]>(rows.map((row) => [row.id, row]));
  let unseen = 0;
  for (const row of rows) {
    const { id, entityId, legalNode, code, className, whole, amount } = row;
    const group = groups.get(groupOf(row));
    // En service depuis trop peu de jours, ou sans dépense comparable : rien à dire de son coût.
    if (!whole || amount === null || group === undefined) {
      unseen += 1;
      continue;
    }
    followed.add(id);
    const { compared, without, median } = group;
    const result = judgeCost({ amount, median, without, multiple: costMultiple });
    if (result === 'INSUFFICIENT_DATA') insufficient.push({ recordId: id, periodKey: periodOf(legalNode) });
    if (!isSignalled(result) || median === null) continue;
    findings.push({
      recordType: 'ASSET',
      recordId: id,
      periodKey: periodOf(legalNode),
      subject: { entityId, readAt: legalNode },
      label: code,
      responsibleId: null,
      facts: {
        kind: 'COST_ABOVE_GROUP',
        className,
        amount,
        median: median.value,
        currency,
        compared,
        without,
        firstDay,
        lastDay: today,
        ...settings,
        doubt: result === 'REVIEW_REQUIRED' ? 'MISSING_COSTS' : null,
      },
      window: { from: firstDay, to: today },
    });
  }
  // Une dépense annulée depuis le constat, ou un passage à une autre entité : le coût n'a pas baissé.
  const undermined: RuleReport['undermined'] = (assetId, periodKey, facts) => {
    const row = known.get(assetId);
    if (row === undefined) return false;
    return (
      periodOf(row.legalNode) !== periodKey ||
      row.cancelled.some(({ spentOn, cancelledOn }) => cancelledOn >= String(facts['lastDay']) && spentOn >= String(facts['firstDay']))
    );
  };
  const periods = [...new Set(rows.map(({ legalNode }) => periodOf(legalNode)))];
  return { findings, periods, insufficient, unseen, settings, followed, undermined };
}

/**
 * CAE-05 : un document expiré, ou dont le préavis donné par le client a commencé. Sans préavis, seul un document expiré se
 * signale. Absent, sans date ou pas encore commencé : aucune échéance à comparer, l'écran des documents le dit. Aucune
 * échéance légale n'est calculée : les dates sont celles des documents saisis.
 */
export async function documentsEnding(transaction: TenantTransaction, reader: Reader): Promise<RuleReport> {
  const today = await tenantToday(transaction);
  const tracked = await trackedOf(transaction, reader, {});
  const findings: RuleFinding[] = [];
  const insufficient: RuleReport['insufficient'] = [];
  const judged = new Map<string, Readonly<Record<string, unknown>>>();
  const covers = new Map<string, ReturnType<typeof documentCover>>();
  let unseen = 0;
  for (const { assetId, entityId, code, type, documents } of tracked) {
    const { noticeDays } = type;
    const cover = documentCover({ today, noticeDays, documents });
    const { result, stage } = judgeDocument(cover, documents);
    // Un constat par équipement et par sorte de document : la clé de période porte la sorte.
    const periodKey = type.id.toUpperCase();
    covers.set(judgedKey(assetId, periodKey), cover);
    if (result === 'INSUFFICIENT_DATA') {
      if (cover.state === 'UNDATED') insufficient.push({ recordId: assetId, periodKey });
      else unseen += 1;
      continue;
    }
    judged.set(judgedKey(assetId, periodKey), { noticeDays });
    if (!isSignalled(result) || cover.until === null) continue;
    const expired = cover.state === 'EXPIRED';
    findings.push({
      recordType: 'ASSET',
      recordId: assetId,
      periodKey,
      subject: { entityId },
      label: code,
      responsibleId: null,
      facts: {
        kind: 'DOCUMENT_ENDING',
        document: type.name,
        until: cover.until,
        expired,
        noticeDays,
        stage: `${cover.until}/${String(stage)}`,
        doubt: result === 'REVIEW_REQUIRED' ? 'UNDATED_DOCUMENT' : null,
      },
      window: { from: expired ? cover.until : shiftDay(cover.until, -(noticeDays ?? 0)), to: null },
    });
  }
  // Rien n'est renouvelé si la fin n'est pas plus tardive : le document du constat a été écarté.
  const undermined: RuleReport['undermined'] = (assetId, periodKey, facts) => {
    const cover = covers.get(judgedKey(assetId, periodKey));
    return cover?.state === 'VALID' && cover.until !== null && cover.until <= String(facts['until']);
  };
  return {
    findings,
    periods: [...new Set(tracked.map(({ type }) => type.id.toUpperCase()))],
    insufficient,
    unseen,
    judged,
    undermined,
    awaiting: tracked.length === 0,
    proof: 'stage',
  };
}

/**
 * CAE-06 : les équipements dont le dernier relevé d'un compteur est en quarantaine, parce qu'il recule ou avance de plus que
 * le maximum quotidien de la classe. Un relevé valide plus récent a déjà répondu à la question.
 */
export async function findQuarantinedReadings(transaction: TenantTransaction): Promise<RuleReport> {
  const timeZone = await tenantTimeZone(transaction);
  const { rows } = await sql<{ id: AssetId; entityId: OperationalEntityId; code: string; meters: (MeterInput & { firstDay: string | null })[] }>`
    SELECT a.id, a.entity_id AS "entityId", a.internal_code AS code, m.meters
    FROM assets.asset a
    CROSS JOIN LATERAL (
      SELECT coalesce(json_agg(json_build_object('lastValidAt', to_char(v.at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
        'quarantined', q.readings, 'firstDay', q.first_day)), '[]') AS meters
      FROM assets.asset_meter k
      CROSS JOIN LATERAL (
        SELECT max(r.read_at) AS at FROM assets.meter_reading r
        WHERE r.tenant_id = k.tenant_id AND r.asset_meter_id = k.id AND r.quality = 'VALID'
      ) v
      CROSS JOIN LATERAL (
        SELECT coalesce(json_agg(json_build_object('at', to_char(r.read_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
            'reason', r.quality_reason)), '[]') AS readings,
          to_char(min(r.read_at) AT TIME ZONE ${timeZone}::text, 'YYYY-MM-DD') AS first_day
        FROM assets.meter_reading r
        WHERE r.tenant_id = k.tenant_id AND r.asset_meter_id = k.id AND r.quality = 'QUARANTINED' AND (v.at IS NULL OR r.read_at >= v.at)
      ) q
      WHERE k.tenant_id = a.tenant_id AND k.asset_id = a.id
    ) m
    WHERE a.lifecycle <> 'RETIRED' ORDER BY a.id`.execute(transaction);
  const findings: RuleFinding[] = [];
  let unseen = 0;
  for (const { id, entityId, code, meters } of rows) {
    const judgements = meters.map((meter) => ({ meter, ...judgeMeter(meter) }));
    const waiting = judgements.filter(({ result }) => isSignalled(result));
    const lastAt = waiting.flatMap(({ meter }) => meter.quarantined.map(({ at }) => at)).sort().at(-1);
    const from = waiting.flatMap(({ meter }) => meter.firstDay ?? []).sort()[0];
    if (lastAt === undefined || from === undefined) {
      if (judgements.length > 0 && judgements.every(({ result }) => result === 'INSUFFICIENT_DATA')) unseen += 1;
      continue;
    }
    findings.push({
      recordType: 'ASSET',
      recordId: id,
      periodKey: ongoing,
      subject: { entityId },
      label: code,
      responsibleId: null,
      facts: {
        kind: 'READINGS_QUARANTINED',
        readings: waiting.reduce((sum, { pending }) => sum + pending, 0),
        lastAt,
        doubt: waiting.every(({ result }) => result === 'REVIEW_REQUIRED') ? 'METER_REPLACED' : null,
      },
      window: { from, to: null },
    });
  }
  return { findings, periods: [ongoing], insufficient: [], unseen, followed: new Set(rows.map(({ id }) => id)), proof: 'lastAt' };
}
