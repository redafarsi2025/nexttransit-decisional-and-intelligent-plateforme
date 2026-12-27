// Gasoil sans boîtier (§9.9, §17.2 M1, FL-10) : tout se lit dans les dépenses de carburant, à la lecture. La
// consommation se mesure entre deux pleins complets ; l'écart avec la référence du client se cumule, et aucune cause n'est
// nommée. Rien n'est proposé : sans réglage du client, rien n'est comparé.
// Les pleins sont ceux que la personne lit avec `fuel.read` : ses litres et ses compteurs, jamais ses montants, qui
// demandent `expense.read` (l'atelier voit la consommation, pas ce qu'elle coûte).
import {
  atAveragePrice,
  compareExact,
  fuelConsumption,
  fuelDrift,
  fuelIntervals,
  sumExact,
  type FillRole,
  type FuelFill,
  type FuelInterval,
} from '@nexttransit/calculation-engine';
import {
  indicatorLineLimit,
  indicatorMeters,
  type AssetFuelResponse,
  type FuelResponse,
  type FuelSettingMissing,
  type FuelSettingRequest,
  type IndicatorGap,
  type IndicatorLine,
  type IndicatorMeter,
  type IndicatorQuestion,
  type IndicatorReading,
} from '@nexttransit/contracts';
import { activeTenant, sql, tenantToday, type TenantTransaction } from '@nexttransit/database';
import { AccessDenied, type AssetId, type ExpenseId, type MembershipId, type OperationalEntityId, type OrgNodeId } from '@nexttransit/domain';
import { refuse, translated, type Caller, type Reader } from './caller.js';
import { countedBy } from './expenses.js';
import { usageMeterOf } from './indicators.js';
import { percent, positive, recentDay } from './values.js';

// ————— Réglages —————

/** Ajoute un réglage à partir d'un jour. Il vaut en entier ; le même jour, le dernier écrit l'emporte. */
export async function setFuelSetting(
  transaction: TenantTransaction,
  caller: Caller,
  assetId: AssetId,
  { validFrom, tankLitres, reference, marginPercent, limitLitres }: FuelSettingRequest,
): Promise<void> {
  // Inconnu ou hors de portée : la même réponse, pour ne pas dire ce qui existe ailleurs.
  const { rows } = await sql<{ id: AssetId }>`
    SELECT a.id FROM assets.asset a
    JOIN org.operational_entity e ON e.tenant_id = a.tenant_id AND e.id = a.entity_id
    WHERE a.id = ${assetId} AND e.org_node_id IN ${caller.visibleNodes('expense.manage')}`.execute(transaction);
  if (rows.length === 0) throw new AccessDenied();
  if ((marginPercent !== null && reference === null) || (limitLitres !== null && marginPercent === null)) {
    refuse('assets.fuel_setting_incomplete');
  }
  const values = {
    valid_from: recentDay(validFrom),
    tank_litres: tankLitres && positive(tankLitres),
    meter_kind: reference?.meter ?? null,
    reference: reference && positive(reference.value),
    margin_percent: marginPercent && percent(marginPercent),
    limit_litres: limitLitres && positive(limitLitres),
  };
  await translated(
    () =>
      transaction
        .insertInto('assets.fuel_setting')
        .values({ tenant_id: activeTenant, asset_id: assetId, ...values, created_by: caller.membershipId })
        .execute(),
    { fuel_setting_meter_fkey: 'assets.fuel_meter_absent' },
  );
}

interface Setting {
  validFrom: string;
  tankLitres: string | null;
  reference: { meter: IndicatorMeter; value: string } | null;
  marginPercent: string | null;
  limitLitres: string | null;
  createdBy: MembershipId;
  enteredAt: string;
}

/** Réglages de ces équipements, du plus ancien au plus récent. Un réglage corrigé le même jour ne vaut plus. */
async function settingsOf(transaction: TenantTransaction, assetIds: readonly AssetId[]): Promise<Map<AssetId, Setting[]>> {
  const { rows } = await sql<Setting & { assetId: AssetId }>`
    SELECT s.asset_id AS "assetId", to_char(s.valid_from, 'YYYY-MM-DD') AS "validFrom",
      trim_scale(s.tank_litres)::text AS "tankLitres",
      CASE WHEN s.reference IS NOT NULL THEN
        json_build_object('meter', s.meter_kind, 'value', trim_scale(s.reference)::text) END AS reference,
      trim_scale(s.margin_percent)::text AS "marginPercent", trim_scale(s.limit_litres)::text AS "limitLitres",
      s.created_by AS "createdBy", to_json(s.created_at) #>> '{}' AS "enteredAt"
    FROM (
      SELECT DISTINCT ON (f.asset_id, f.valid_from) f.* FROM assets.fuel_setting f
      WHERE f.asset_id = ANY(${[...assetIds]}::uuid[])
      ORDER BY f.asset_id, f.valid_from, f.created_at DESC, f.id DESC
    ) s
    ORDER BY s.asset_id, s.valid_from`.execute(transaction);
  const settings = new Map<AssetId, Setting[]>();
  for (const { assetId, ...setting } of rows) settings.set(assetId, [...(settings.get(assetId) ?? []), setting]);
  return settings;
}

/** Qui a écrit ces réglages : lu à part, car le moteur d'alertes ne lit aucun nom. */
async function authorsOf(transaction: TenantTransaction, settings: readonly Setting[]): Promise<Map<MembershipId, string>> {
  const { rows } = await sql<{ id: MembershipId; name: string }>`
    SELECT author.membership_id AS id, author.display_name AS name FROM iam.tenant_member_view author
    WHERE author.membership_id = ANY(${settings.map(({ createdBy }) => createdBy)}::uuid[])`.execute(transaction);
  return new Map(rows.map(({ id, name }) => [id, name]));
}

const inForce = (settings: readonly Setting[], day: string): Setting | undefined => settings.findLast(({ validFrom }) => validFrom <= day);

/** Le premier jour de la référence et de l'écart admis en vigueur : changer le réservoir ou la limite n'efface pas le cumul. */
function comparedSince(settings: readonly Setting[], today: string): string | null {
  const known = settings.filter(({ validFrom }) => validFrom <= today);
  const current = known.at(-1);
  if (!current?.reference) return null;
  const same = ({ reference, marginPercent }: Setting) =>
    reference?.meter === current.reference?.meter && reference?.value === current.reference?.value && marginPercent === current.marginPercent;
  return known[known.findLastIndex((one) => !same(one)) + 1]?.validFrom ?? null;
}

/** Le compteur de la consommation : celui de la référence en vigueur, sinon le compteur d'usage de l'équipement. */
export async function fuelMeterOf(transaction: TenantTransaction, assetId: AssetId): Promise<IndicatorMeter | null> {
  const settings = (await settingsOf(transaction, [assetId])).get(assetId) ?? [];
  return inForce(settings, await tenantToday(transaction))?.reference?.meter ?? (await usageMeterOf(transaction, assetId));
}

// ————— Pleins —————

interface Fill extends FuelFill {
  id: ExpenseId;
  assetId: AssetId;
  /** `null` : la personne ne lit pas les dépenses de ce lieu. */
  amount: string | null;
  currency: string;
  category: string;
  nodeId: OrgNodeId;
  place: string;
  imported: boolean;
  cancelled: boolean;
}

/**
 * Dépenses de carburant de ces équipements, chacune avec son compteur écrit, s'il est utilisable. Une dépense a été
 * jugée à son écriture, mais un relevé arrivé depuis peut la contredire : les jours voisins sont revus ici, comme pour
 * le coût d'usage (FL-09).
 */
async function fillsOf(
  transaction: TenantTransaction,
  reader: Reader,
  asked: readonly { assetId: AssetId; meter: IndicatorMeter | null; from: string }[],
  { to, limit }: { to: string; limit?: number },
): Promise<Map<AssetId, Fill[]>> {
  const { rows } = await sql<Fill>`
    WITH target AS MATERIALIZED (
      SELECT a.tenant_id, a.id AS asset_id, q.kind, q.first, l.max_daily_usage
      FROM jsonb_to_recordset(${JSON.stringify(asked.map(({ assetId, meter, from }) => ({ asset_id: assetId, kind: meter, first: from })))}::jsonb)
        AS q(asset_id uuid, kind text, first date)
      JOIN assets.asset a ON a.id = q.asset_id
      LEFT JOIN assets.asset_class_meter l ON l.tenant_id = a.tenant_id AND l.class_id = a.class_id AND l.kind = q.kind
    ),
    seen AS MATERIALIZED (
      SELECT d.asset_id, d.day,
        coalesce(d.low < lag(d.high) OVER w OR d.high - lag(d.high) OVER w > d.maximum * (d.day - lag(d.day) OVER w + 1), false)
        OR coalesce(lead(d.low) OVER w < d.high OR lead(d.high) OVER w - d.high > d.maximum * (lead(d.day) OVER w - d.day + 1), false)
          AS conflict
      FROM (
        SELECT t.asset_id, m.day, min(m.value) AS low, max(m.value) AS high, min(t.max_daily_usage) AS maximum
        FROM target t CROSS JOIN LATERAL assets.meter_points(t.tenant_id, t.asset_id, t.kind) m
        GROUP BY t.asset_id, m.day
      ) d
      WINDOW w AS (PARTITION BY d.asset_id ORDER BY d.day)
    )
    SELECT e.id, e.asset_id AS "assetId", to_char(e.spent_on, 'YYYY-MM-DD') AS day, trim_scale(e.litres)::text AS litres,
      e.full_tank AS "fullTank", 
      CASE WHEN e.org_node_id IN ${reader.visibleNodes('expense.read')} THEN trim_scale(e.amount)::text END AS amount, e.currency, c.name AS category,
      e.org_node_id AS "nodeId", n.name AS place, e.source_record_id IS NOT NULL AS imported,
      e.cancelled_at IS NOT NULL AS cancelled,
      CASE WHEN v.issue IS NULL AND s.conflict IS NOT TRUE THEN trim_scale(v.value)::text END AS meter,
      CASE WHEN v.value IS NULL THEN 'ABSENT' WHEN v.issue IS NOT NULL THEN 'SET_ASIDE' WHEN s.conflict THEN 'CONTRADICTED' END AS "meterGap"
    FROM target t
    JOIN assets.expense e ON e.tenant_id = t.tenant_id AND e.asset_id = t.asset_id AND e.spent_on >= t.first
    JOIN assets.expense_category c ON c.tenant_id = e.tenant_id AND c.id = e.category_id AND c.nature = 'FUEL'
    JOIN org.org_node n ON n.tenant_id = e.tenant_id AND n.id = e.org_node_id
    CROSS JOIN LATERAL (
      SELECT CASE t.kind WHEN 'KM' THEN e.km_value WHEN 'HOURS' THEN e.hours_value END AS value,
        CASE t.kind WHEN 'KM' THEN e.km_issue WHEN 'HOURS' THEN e.hours_issue END AS issue
    ) v
    LEFT JOIN seen s ON s.asset_id = e.asset_id AND s.day = e.spent_on
    WHERE ${countedBy(reader, { to }, 'fuel.read')}
    ORDER BY e.spent_on DESC, e.id DESC
    ${limit === undefined ? sql`` : sql`LIMIT ${limit}`}`.execute(transaction);
  const fills = new Map<AssetId, Fill[]>(asked.map(({ assetId }) => [assetId, []]));
  for (const row of rows) fills.get(row.assetId)?.push(row);
  return fills;
}

// ————— Ce que disent les pleins d'un équipement —————

interface Period {
  firstDay: string;
  lastDay: string;
}

/** Tout ce qui se lit des pleins d'un équipement : la mesure de la période, puis le cumul depuis la référence. */
function readFills(fills: readonly Fill[], settings: readonly Setting[], meter: IndicatorMeter | null, period: Period, today: string) {
  const current = inForce(settings, today);
  const since = comparedSince(settings, today);
  const { roles, intervals } = fuelIntervals(fills);
  const inPeriod = ({ from, to }: FuelInterval) => from.day >= period.firstDay && to.day <= period.lastDay;
  const during = fills.filter(({ day }) => day >= period.firstDay && day <= period.lastDay);
  const litres = during.flatMap((fill) => (fill.litres === null ? [] : [fill.litres]));

  const compared = since === null ? [] : intervals.filter(({ from }) => from.day >= since);
  const drift =
    current?.reference && since !== null
      ? fuelDrift({ kind: current.reference.meter, reference: current.reference.value, marginPercent: current.marginPercent, limitLitres: current.limitLitres }, compared)
      : null;
  const steps = new Map(compared.map((interval, index) => [interval, drift?.steps[index] ?? null]));
  const measured = compared.filter((interval) => interval.litres !== null);

  /** Au prix moyen payé pour ces mêmes pleins ; jamais entre deux devises. Un seul montant caché cache la valeur, et l'écran le dit. */
  const worthOf = (total: string | null): { worth: { amount: string; currency: string } | null; worthHidden: boolean } => {
    const nothing = { worth: null, worthHidden: false };
    if (total === null || total === '0') return nothing;
    const counted = new Set(measured.flatMap((interval) => interval.fills));
    const paid = fills.filter(({ id, litres: written }) => counted.has(id) && written !== null);
    const [currency, ...others] = [...new Set(paid.map((fill) => fill.currency))];
    const amounts = paid.flatMap(({ amount }) => amount ?? []);
    if (amounts.length < paid.length) return { worth: null, worthHidden: true };
    if (currency === undefined || others.length > 0) return nothing;
    const price = { amount: sumExact(amounts), litres: sumExact(paid.flatMap((fill) => fill.litres ?? [])) };
    return { worth: { amount: atAveragePrice(total, price), currency }, worthHidden: false };
  };

  const held = during.flatMap(({ id, day, litres: filled }) => {
    const tank = inForce(settings, day)?.tankLitres ?? null;
    return filled !== null && tank !== null ? [{ expenseId: id, day, litres: filled, tankLitres: tank }] : [];
  });
  const large = held.filter((one) => compareExact(one.litres, one.tankLitres) > 0);
  const missingSettings: FuelSettingMissing[] = [
    ...(current?.tankLitres ? [] : (['TANK'] as const)),
    ...(current?.reference ? [] : (['REFERENCE'] as const)),
    ...(current?.marginPercent ? [] : (['MARGIN'] as const)),
    ...(current?.limitLitres ? [] : (['LIMIT'] as const)),
  ];
  return {
    roles,
    intervals,
    inPeriod,
    during,
    large,
    nodeOf: new Map<string, OrgNodeId>(fills.map(({ id, nodeId }) => [id, nodeId])),
    stepOf: (interval: FuelInterval) => steps.get(interval) ?? null,
    isCompared: (interval: FuelInterval) => steps.has(interval),
    facts: {
      meter,
      fills: during.length,
      litres: litres.length === 0 ? null : sumExact(litres),
      withoutLitres: during.length - litres.length,
      notSaid: during.filter(({ fullTank }) => fullTank === null).length,
      consumption: fuelConsumption(meter, intervals.filter(inPeriod)).outcome,
      reference: current?.reference ?? null,
      overTank: large.length,
      tankCompared: held.length,
      missingSettings,
      drift:
        drift === null || since === null
          ? null
          : {
              since,
              total: drift.total,
              over: drift.over,
              compared: measured.length,
              notCompared: compared.length - measured.length,
              ...worthOf(drift.total),
            },
    },
  };
}

interface FuelAsset {
  assetId: AssetId;
  entityId: OperationalEntityId;
  nodeId: OrgNodeId;
  code: string;
  className: string;
  place: string;
  kinds: string[];
}

/** Équipements dont la personne lit le carburant : un seul, ceux qui sont en service, ou ceux qui ont du carburant à lire ou un réglage. */
async function fuelAssets(transaction: TenantTransaction, reader: Reader, which: { assetId: AssetId } | 'IN_SERVICE' | Period): Promise<FuelAsset[]> {
  const fuelled = ({ firstDay, lastDay }: Partial<Period>) => sql`(EXISTS (SELECT FROM assets.fuel_setting f WHERE f.asset_id = a.id) OR a.id IN (
    SELECT e.asset_id FROM assets.expense e
    JOIN assets.expense_category c ON c.tenant_id = e.tenant_id AND c.id = e.category_id AND c.nature = 'FUEL'
    WHERE e.cancelled_at IS NULL AND ${countedBy(reader, { from: firstDay, to: lastDay }, 'fuel.read')}))`;
  const chosen =
    which === 'IN_SERVICE'
      ? sql`a.lifecycle IN ('ACTIVE', 'IN_TRANSFER') AND ${fuelled({})}`
      : 'assetId' in which
        ? sql`a.id = ${which.assetId}`
        : fuelled(which);
  const { rows } = await sql<FuelAsset>`
    SELECT a.id AS "assetId", a.entity_id AS "entityId", o.org_node_id AS "nodeId", a.internal_code AS code, k.name AS "className", n.name AS place,
      ARRAY(SELECT m.kind FROM assets.asset_meter m WHERE m.tenant_id = a.tenant_id AND m.asset_id = a.id) AS kinds
    FROM assets.asset a
    JOIN assets.asset_class k ON k.tenant_id = a.tenant_id AND k.id = a.class_id
    JOIN org.operational_entity o ON o.tenant_id = a.tenant_id AND o.id = a.entity_id
    JOIN org.org_node n ON n.tenant_id = o.tenant_id AND n.id = o.org_node_id
    WHERE o.org_node_id IN ${reader.visibleNodes('fuel.read')} AND ${chosen}
    ORDER BY a.internal_code`.execute(transaction);
  return rows;
}

const metersOf = ({ kinds }: FuelAsset): IndicatorMeter[] => indicatorMeters.filter((meter) => kinds.includes(meter));

/** Les pleins de chaque équipement, lus une fois pour la période et pour le cumul. */
async function readAll(transaction: TenantTransaction, reader: Reader, assets: readonly FuelAsset[], period: Period, today: string) {
  const settings = await settingsOf(transaction, assets.map(({ assetId }) => assetId));
  const asked = assets.map((asset) => {
    const own = settings.get(asset.assetId) ?? [];
    const since = comparedSince(own, today);
    return {
      asset,
      settings: own,
      assetId: asset.assetId,
      meter: inForce(own, today)?.reference?.meter ?? metersOf(asset)[0] ?? null,
      from: since !== null && since < period.firstDay ? since : period.firstDay,
    };
  });
  const fills = await fillsOf(transaction, reader, asked, { to: today });
  return asked.map((one) => ({
    ...one,
    ...readFills((fills.get(one.assetId) ?? []).filter(({ cancelled }) => !cancelled), one.settings, one.meter, period, today),
  }));
}

/** Pour le moteur d'alertes : chaque équipement en service qui prend du carburant, son réglage du jour et ses litres à expliquer. */
export async function driftsInService(transaction: TenantTransaction, reader: Reader) {
  const today = await tenantToday(transaction);
  const read = await readAll(transaction, reader, await fuelAssets(transaction, reader, 'IN_SERVICE'), { firstDay: today, lastDay: today }, today);
  return read.map(({ asset: { assetId, entityId, code, nodeId }, settings, intervals, stepOf, nodeOf, facts: { drift } }) => {
    const counted = intervals.flatMap((interval) => {
      const total = stepOf(interval)?.total ?? null;
      return total === null ? [] : [{ lastFillId: interval.to.id as ExpenseId, total, fills: interval.fills }];
    });
    return {
      assetId,
      entityId,
      code,
      setting: inForce(settings, today) ?? null,
      drift,
      /** Le cumul après chaque intervalle comparé, par le plein qui le termine. */
      totals: new Map(counted.map(({ lastFillId, total }) => [lastFillId, total])),
      lastFillId: counted.at(-1)?.lastFillId ?? null,
      otherSites: counted.flatMap((one) => one.fills).filter((id) => nodeOf.get(id) !== nodeId).length,
    };
  });
}

const formula = fuelConsumption(null, []).formula;

/** Le carburant de tout ce que la personne lit, ce qui demande un regard d'abord. */
export async function listFuel(transaction: TenantTransaction, reader: Reader, period: Period, { limit }: { limit: number }): Promise<FuelResponse> {
  const today = await tenantToday(transaction);
  const assets = await fuelAssets(transaction, reader, period);
  const read = (await readAll(transaction, reader, assets, period, today)).map(({ asset: { assetId, code, className, place }, facts }) => ({ assetId, code, className, place, ...facts }));
  type Shown = (typeof read)[number];
  const by = (pick: (one: Shown) => string) => (a: Shown, b: Shown) => compareExact(pick(b), pick(a));
  const order = [
    by(({ drift }) => (drift?.over === true ? '1' : '0')),
    by(({ overTank }) => (overTank > 0 ? '1' : '0')),
    by(({ drift }) => drift?.total ?? '0'),
  ];
  const sorted = read.sort((a, b) => order.reduce((found, compare) => found || compare(a, b), 0) || (a.code < b.code ? -1 : 1));
  const { rows } = await sql<{ without: number }>`
    SELECT count(*)::integer AS without FROM assets.asset a
    JOIN org.operational_entity o ON o.tenant_id = a.tenant_id AND o.id = a.entity_id
    WHERE a.lifecycle IN ('ACTIVE', 'IN_TRANSFER') AND coalesce(a.commissioned_on <= ${period.lastDay}::date, true)
      AND o.org_node_id IN ${reader.visibleNodes('fuel.read')}
      AND a.id <> ALL (${read.filter(({ fills }) => fills > 0).map(({ assetId }) => assetId)}::uuid[])`.execute(transaction);
  return {
    formula,
    period: { firstDay: period.firstDay, lastDay: period.lastDay },
    assets: sorted.slice(0, limit),
    truncated: sorted.length > limit,
    withoutFuel: rows[0]?.without ?? 0,
    partial: !(await reader.can('fuel.read', null)),
  };
}

/** Le carburant d'un équipement : ses intervalles, ses écarts, ses pleins à vérifier et ses réglages. */
export async function readAssetFuel(transaction: TenantTransaction, reader: Reader, assetId: AssetId, period: Period): Promise<AssetFuelResponse> {
  const today = await tenantToday(transaction);
  const [asset] = await fuelAssets(transaction, reader, { assetId });
  if (!asset) throw new AccessDenied();
  const [read] = await readAll(transaction, reader, [asset], period, today);
  if (!read) throw new AccessDenied();
  const { settings, facts, intervals, inPeriod, isCompared, stepOf, during, roles, large } = read;
  const { rows: managed } = await sql<{ allowed: boolean }>`
    SELECT o.org_node_id IN ${reader.visibleNodes('expense.manage')} AS allowed
    FROM assets.asset a JOIN org.operational_entity o ON o.tenant_id = a.tenant_id AND o.id = a.entity_id
    WHERE a.id = ${assetId}`.execute(transaction);
  const current = inForce(settings, today);
  const authors = await authorsOf(transaction, settings);
  return {
    formula,
    period: { firstDay: period.firstDay, lastDay: period.lastDay },
    assetId,
    code: asset.code,
    className: asset.className,
    place: asset.place,
    ...facts,
    partial: !(await reader.can('fuel.read', null)),
    meters: metersOf(asset),
    intervals: intervals
      .filter((interval) => inPeriod(interval) || isCompared(interval))
      .map((interval) => {
        const { from, to, fills, litres, usage } = interval;
        const { outcome } = fuelConsumption(facts.meter, [interval]);
        const step = stepOf(interval);
        return {
          from: { day: from.day, meter: from.meter },
          to: { day: to.day, meter: to.meter },
          fills: fills.length,
          litres,
          usage,
          value: outcome.status === 'COMPUTED' ? outcome.value : null,
          inPeriod: inPeriod(interval),
          gap: step && { expected: step.expected, litres: step.gap, total: step.total, over: step.over },
        };
      })
      .reverse(),
    largeFills: large,
    unusedFullTanks: during.flatMap(({ id, day }) => {
      const role = roles.get(id);
      return role === 'NO_METER' || role === 'SET_ASIDE' || role === 'CONTRADICTED' || role === 'SAME_DAY' ? [{ expenseId: id, day, reason: role }] : [];
    }),
    settings: settings
      .map((setting) => {
        const { createdBy, ...values } = setting;
        return { ...values, enteredBy: authors.get(createdBy) ?? null, enteredAt: new Date(setting.enteredAt).toISOString(), current: setting === current };
      })
      .reverse(),
    canManage: managed[0]?.allowed === true,
    today,
  };
}

// ————— Au registre des indicateurs —————

/** FL-10 : chaque plein compté avec ses litres ; celui qui ferme un intervalle porte aussi son usage. */
export async function litresPerUse(transaction: TenantTransaction, reader: Reader, { subject, period, meter }: IndicatorQuestion): Promise<IndicatorReading> {
  if (subject.kind !== 'ASSET') throw new Error('FL-10 se calcule pour un équipement');
  const assetId = subject.id as AssetId;
  const all = (await fillsOf(transaction, reader, [{ assetId, meter, from: period.firstDay }], { to: period.lastDay, limit: indicatorLineLimit + 1 })).get(assetId) ?? [];
  const live = all.filter(({ cancelled }) => !cancelled);
  const { roles, intervals } = fuelIntervals(live);
  const { formula: used, outcome } = fuelConsumption(meter, intervals);
  const computed = outcome.status === 'COMPUTED';
  const intervalOf = new Map(intervals.flatMap((interval) => interval.fills.map((id) => [id, interval] as const)));
  // Les pleins sont rangés dans l'ordre où ils ont été lus : même sans intervalle, un plein vient avant ou après la dernière borne.
  const order = [...roles.keys()];
  const last = order.findLastIndex((id) => roles.get(id) === 'BOUNDARY');
  const verdict = ({ id, cancelled }: Fill): { reason: IndicatorLine['reason']; counted: boolean; base: string | null } => {
    const interval = intervalOf.get(id);
    if (cancelled) return { reason: 'CANCELLED', counted: false, base: null };
    if (!interval) return { reason: last >= 0 && order.indexOf(id) > last ? 'AFTER_FULL_TANK' : 'BEFORE_FULL_TANK', counted: false, base: null };
    if (interval.litres === null) return { reason: 'NOT_MEASURED', counted: false, base: null };
    if (!computed) return { reason: 'NO_USAGE', counted: false, base: null };
    return { reason: 'FUEL_USED', counted: true, base: interval.to.id === id ? interval.usage : null };
  };
  const having = (...wanted: FillRole[]) => live.filter(({ id }) => wanted.includes(roles.get(id) ?? 'BOUNDARY')).length;
  const counts = [
    ['FULL_TANK_NOT_SAID', having('NOT_SAID')],
    ['FULL_TANK_WITHOUT_METER', having('NO_METER', 'SAME_DAY')],
    ['SET_ASIDE_METERS', having('SET_ASIDE', 'CONTRADICTED')],
    ['WITHOUT_LITRES', live.filter(({ litres }) => litres === null).length],
  ] as const;
  const gaps: IndicatorGap[] = counts.flatMap(([code, count]) => (count > 0 ? [{ code, count }] : []));
  return {
    formula: used,
    outcome: computed ? { status: 'COMPUTED', value: outcome.value, numerator: outcome.litres, denominator: outcome.usage } : outcome,
    lines: all.map((fill) => ({
      ...verdict(fill),
      recordType: 'EXPENSE',
      recordId: fill.id,
      parentId: assetId,
      label: fill.category,
      nodeId: fill.nodeId,
      place: fill.place,
      day: fill.day,
      startedAt: null,
      endedAt: null,
      quantity: fill.litres === null ? null : { value: fill.litres, unit: 'LITRES' },
      origin: fill.imported ? 'IMPORT' : 'ENTRY',
    })),
    // Un plein peut porter le même équipement dans un lieu que la personne ne lit pas : la mesure serait trop basse.
    gaps: [...gaps, ...((await reader.can('fuel.read', null)) ? [] : [{ code: 'READABLE_PLACES_ONLY' as const }])],
    currencies: [],
  };
}
