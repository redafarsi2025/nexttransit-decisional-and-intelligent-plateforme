// La démonstration se charge à côté des vrais clients, montre des écrans remplis, puis se retire sans laisser de trace.
import {
  assetCustodyResponse,
  assetDocumentsResponse,
  custodyResponse,
  documentsResponse,
  alertResponse,
  alertRulesResponse,
  alertsResponse,
  approvalLimitsResponse,
  assetInspectionsResponse,
  availabilityResponse,
  decisionCaseResponse,
  decisionCasesResponse,
  defectsResponse,
  homeResponse,
  indicatorResponse,
  indicatorsResponse,
  mapResponse,
  positionsResponse,
  trackResponse,
  devicesResponse,
  assetFuelResponse,
  assetsResponse,
  assetServiceDuesResponse,
  assetSystemsResponse,
  batchesResponse,
  contractsResponse,
  downtimeCostsResponse,
  downtimeRatesResponse,
  downtimeSteps,
  exceptionsResponse,
  followUpResponse,
  measurementPointsResponse,
  measurementWatchResponse,
  expenseSummaryResponse,
  fuelResponse,
  serviceDuesResponse,
  servicePlansResponse,
  serviceStates,
  thirdPartiesResponse,
  toSettleResponse,
  unregisteredContractsResponse,
  workOrderResponse,
  workOrdersResponse,
} from '@nexttransit/contracts';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { routes } from '../../tools/demo/routes.ts';
import { sectors } from '../../tools/demo/sectors.ts';
import type { DemoTarget } from '../../tools/demo/session.ts';
import { emailOf, loadDemo, persons, removeDemo, targetFaults } from '../../tools/demo/tenants.ts';
import { setPlatformMode } from '../../tools/telemetry-settings.ts';
import { startStorageOnly } from './files.ts';
import { call, fleetOf } from './fleet.ts';
import { newSecondFactorKey, newSecret, startProduct, webOrigin, type Product } from './product.ts';

let product: Product;
let fileServices: Awaited<ReturnType<typeof startStorageOnly>>;
let admin: pg.Client;
let target: DemoTarget;
let before: Map<string, string>;
let during: Map<string, string>;
const password = newSecret();

/** L'empreinte de chaque table, avec ou sans les lignes de la démonstration : une ligne changée la change. */
async function fingerprints(withDemo: boolean): Promise<Map<string, string>> {
  const { rows: tables } = await admin.query<{ name: string; owned: boolean; person: boolean }>(
    `SELECT format('%I.%I', t.table_schema, t.table_name) AS name,
       bool_or(c.column_name = 'tenant_id') AS owned, bool_or(c.column_name = 'user_id') AS person
     FROM information_schema.tables t JOIN information_schema.columns c USING (table_schema, table_name)
     WHERE t.table_type = 'BASE TABLE' AND t.table_schema NOT IN ('pg_catalog', 'information_schema')
     GROUP BY 1 ORDER BY 1`,
  );
  const demo = `SELECT id FROM iam.user_identity WHERE email LIKE '%.demo.invalid'`;
  const result = new Map<string, string>();
  for (const { name, owned, person } of tables) {
    const filter = withDemo
      ? 'true'
      : owned
        ? `t.tenant_id NOT IN (SELECT tenant_id FROM iam.tenant WHERE name LIKE 'DÉMO %')`
        : name === 'iam.user_identity' || name === 'iam.account_token'
          ? `t.email NOT LIKE '%.demo.invalid'`
          : person
            ? `t.user_id NOT IN (${demo})`
            : 'true';
    const { rows } = await admin.query<{ print: string }>(
      `SELECT count(*)::text || ':' || coalesce(md5(string_agg(t::text, '|' ORDER BY t::text)), '') AS print FROM ${name} t WHERE ${filter}`,
    );
    result.set(name, rows[0]?.print ?? '');
  }
  return result;
}

/** Ce qui se raconterait à l'envers, ou semblerait saisi le jour du chargement. */
async function misplaced(): Promise<unknown[]> {
  const { rows } = await admin.query<{ what: string }>(
    `SELECT 'anomalie ' || description AS what FROM maintenance.defect
       WHERE observed_at > reported_at OR triaged_at <= reported_at OR reported_at > now() - interval '6 hours'
     UNION ALL SELECT 'ordre ' || o.number FROM maintenance.work_order o JOIN maintenance.work_order p
         ON p.tenant_id = o.tenant_id AND p.number = o.number - 1
       WHERE o.proposed_at < p.proposed_at OR o.closed_at <= o.proposed_at
     UNION ALL SELECT 'dossier ' || c.number FROM decision.control_case c
       JOIN decision.case_transition s ON s.tenant_id = c.tenant_id AND s.case_id = c.id
       WHERE s.at < c.opened_at OR (s.from_status IS NOT NULL AND s.at = c.opened_at) OR c.opened_at > now() - interval '6 hours'
     UNION ALL SELECT 'site ' || n.name FROM org.org_node n JOIN assets.asset a ON a.tenant_id = n.tenant_id
       WHERE n.type = 'SITE' AND n.name LIKE '%(démo)' AND n.created_at > a.activated_at
     UNION ALL SELECT 'alerte ' || a.number FROM decision.alert a
       JOIN decision.alert_event h ON h.tenant_id = a.tenant_id AND h.alert_id = a.id
       WHERE h.at < a.raised_at OR (h.kind <> 'RAISED' AND h.at = a.raised_at) OR a.due_at <= a.raised_at OR a.window_from > a.raised_at
     UNION ALL SELECT 'décision du dossier ' || c.number FROM decision.control_case c
       JOIN decision.decision d ON d.tenant_id = c.tenant_id AND d.case_id = c.id
       WHERE d.decided_at < c.opened_at OR d.review_on <= d.decided_at::date
     UNION ALL SELECT 'action ' || a.summary FROM decision.action a JOIN decision.decision d ON d.tenant_id = a.tenant_id AND d.id = a.decision_id
       WHERE a.planned_at < d.decided_at OR a.due_on < a.planned_at::date OR a.done_on < d.decided_at::date
         OR a.done_on > (SELECT max(e.at)::date FROM decision.action_event e WHERE e.tenant_id = a.tenant_id AND e.action_id = a.id)
         OR a.done_on > a.due_on
         OR EXISTS (SELECT FROM decision.action_event e WHERE e.tenant_id = a.tenant_id AND e.action_id = a.id AND e.due_on <> a.due_on)
     UNION ALL SELECT 'résultat ' || r.observation FROM decision.outcome r JOIN decision.decision d ON d.tenant_id = r.tenant_id AND d.id = r.decision_id
       WHERE r.reviewed_at::date < d.review_on OR r.reviewed_at > now() - interval '6 hours'
     UNION ALL SELECT 'entretien ' || b.asset_id FROM maintenance.service_baseline b
       WHERE b.done_on > (b.created_at AT TIME ZONE 'Africa/Algiers')::date OR b.created_at > now() - interval '3 days'
     UNION ALL SELECT 'échéance traitée ' || d.kind FROM maintenance.due_item d
       WHERE d.done_on <> (d.completed_at AT TIME ZONE 'Africa/Algiers')::date OR d.completed_at > now() - interval '30 days'
     UNION ALL SELECT 'inspection ' || i.asset_id FROM maintenance.inspection i
       JOIN maintenance.inspection_measurement m ON m.tenant_id = i.tenant_id AND m.inspection_id = i.id
       WHERE i.inspected_at > i.recorded_at OR i.recorded_at > now() - interval '3 days' OR m.measured_at <> i.inspected_at
         OR m.discarded_at < i.recorded_at OR i.recorded_at - i.inspected_at > interval '1 day'
     UNION ALL SELECT 'réglage du gasoil ' || asset_id FROM assets.fuel_setting WHERE created_at > now() - interval '30 days'
     UNION ALL SELECT 'document ' || reference FROM assets.asset_document
       WHERE created_at > now() - interval '30 days' OR withdrawn_at < created_at OR valid_from > (created_at AT TIME ZONE 'Africa/Algiers')::date
     UNION ALL SELECT 'fichier ' || file_name FROM evidence.attachment WHERE created_at > now() - interval '6 hours'
     UNION ALL SELECT 'transfert ' || reason FROM assets.asset_movement
       WHERE departed_at > created_at OR arrived_at > received_at OR received_at < created_at OR created_at > now() - interval '6 hours'
     UNION ALL SELECT 'affectation ' || id FROM assets.asset_assignment
       WHERE starts_at > created_at OR created_at > now() - interval '3 days'
     UNION ALL SELECT 'coût d’arrêt ' || daily_cost FROM maintenance.downtime_rate WHERE created_at > now() - interval '30 days'`,
  );
  return rows;
}

beforeAll(async () => {
  [product, fileServices] = await Promise.all([startProduct(), startStorageOnly()]);
  const { database, valkey } = product;
  // Un vrai client, avec son parc et son fichier, que rien ne doit toucher.
  const owner = await product.signUp();
  await fleetOf(product, owner.cookie);
  await product.colleague(owner, 'FLEET_MANAGER');
  await product.stopWorker();
  admin = await database.connect();
  target = {
    api: {
      appDatabaseUrl: database.urlOf('nt_app'),
      authDatabaseUrl: database.urlOf('nt_auth'),
      traccarForwardToken: null,
      valkeyUrl: valkey.url,
      webOrigin,
      secondFactorKey: newSecondFactorKey(),
      importLimits: { maxBytes: 1024 * 1024, maxRows: 1000 },
      trustProxy: false,
      mapFile: null,
      files: fileServices.files,
    },
    workerDatabaseUrl: database.urlOf('nt_worker'),
    adminDatabaseUrl: database.urlOf('postgres'),
  };
  await setPlatformMode(admin, 'TEST_ONLY', { by: 'Essai', reason: 'Essai automatique' });
  before = await fingerprints(true);
  await loadDemo(target, password);
  during = await fingerprints(false);
  // Avec des statistiques à jour, comme après quelques minutes : PostgreSQL choisit alors d'autres plans.
  await admin.query('ANALYZE');
}, 300_000);

afterAll(async () => {
  await Promise.all([product.stop(), fileServices.stop()]);
});

describe('Données de démonstration', () => {
  it('ne change aucune ligne d’un autre client', () => {
    expect(before.size).toBeGreaterThan(40);
    expect(during).toEqual(before);
  });

  it.each(sectors.map((sector) => [sector.slug, sector] as const))('%s : chaque écran montre des faits', async (_slug, sector) => {
    const cookie = await product.logIn(emailOf(sector, 'parc'), password);
    const get = (url: string) => call(product, cookie, 'GET', url);

    const assets = assetsResponse.parse(await get('/assets')).items;
    // Un parc entier, dont un équipement sorti et un brouillon.
    expect(assets).toHaveLength(sector.vehicles.length + 1);

    const { from, to } = (() => {
      const day = (daysAgo: number) => new Date(Date.now() - daysAgo * 86_400_000).toISOString().slice(0, 10);
      return { from: day(150), to: day(1) };
    })();
    const costs = expenseSummaryResponse.parse(await get(`/expense-summary?from=${from}&to=${to}`));
    const [dinars, ...others] = costs.currencies;
    expect(others).toEqual([]);
    expect(dinars?.currency).toBe('DZD');
    expect(dinars?.categories.length).toBeGreaterThan(8);
    expect(dinars?.contracts.length).toBeGreaterThan(1);
    expect(dinars?.assets.every(({ perUse }) => perUse.every(({ conflict }) => conflict === null))).toBe(true);

    // Chaque contrat a sa fiche et ses dépenses ; une seule fiche attend sa confirmation, un seul code sa fiche.
    const { items: contracts } = contractsResponse.parse(await get('/contracts'));
    expect(contracts.map(({ code }) => code).sort()).toEqual(sector.contracts.map(({ code }) => code).sort());
    expect(contracts.filter(({ confirmed }) => !confirmed).map(({ code }) => code)).toEqual([sector.contracts.at(-1)?.code]);
    const spentOn = new Set(dinars?.contracts.flatMap(({ contractId }) => contractId ?? []));
    expect(contracts.every(({ id }) => spentOn.has(id))).toBe(true);
    const { items: parties } = thirdPartiesResponse.parse(await get('/third-parties'));
    expect(parties).toHaveLength(sector.customers.length + 6);
    expect(parties.every(({ name }) => name.endsWith('(fictif)'))).toBe(true);
    const missing = unregisteredContractsResponse.parse(await get('/unregistered-contract-codes'));
    expect(missing.items.map(({ code }) => code)).toEqual(['DEMO-CT-SANS-FICHE']);

    const availability = availabilityResponse.parse(await get(`/availability?from=${from}&to=${to}`));
    expect(JSON.stringify(availability)).toContain(sector.cast.repeat);

    // Les jours d'arrêt en dinars pour les finances ; l'atelier voit les mêmes jours, sans l'argent.
    const costsOfStops = async (as: string) => downtimeCostsResponse.parse(await call(product, as, 'GET', `/downtime-costs?from=${from}&to=${to}`));
    const finances = await product.logIn(emailOf(sector, 'finances'), password);
    const stops = await costsOfStops(finances);
    expect(stops.steps.map(({ step }) => step)).toEqual(downtimeSteps);
    expect(stops.total.costs.map(({ currency }) => currency)).toEqual(['DZD']);
    expect(stops.total.hidden).toBe(0);
    // Écrit en dur : une seule classe, au BTPH, montre ce que dit l'écran quand un coût manque.
    const unset = sector.slug === 'btph' ? ['Compacteur'] : [];
    expect(stops.withoutCost.map(({ className }) => className)).toEqual(unset);
    const withoutMoney = await costsOfStops(await product.logIn(emailOf(sector, 'atelier'), password));
    expect(withoutMoney.total).toMatchObject({ unplanned: stops.total.unplanned, costs: [] });
    expect(withoutMoney.total.hidden).toBeGreaterThan(0);

    const rates = downtimeRatesResponse.parse(await call(product, finances, 'GET', '/downtime-rates'));
    expect(rates.classes.filter(({ history }) => history.length === 0).map(({ name }) => name)).toEqual(unset);
    const costOf = (amount: number) => [{ cost: { amount: String(amount), currency: 'DZD' } }];
    for (const { name, dailyStop } of sector.classes) {
      if (dailyStop !== null) expect(rates.classes.find((one) => one.name === name)?.history, name).toMatchObject(costOf(dailyStop));
    }
    expect(rates.assets).toMatchObject([{ internalCode: sector.cast.repeat, history: costOf(sector.amounts.repeatStop) }]);
    // Déjà en vigueur : un coût à venir ne chiffrerait aucun arrêt.
    const starts = [...rates.classes, ...rates.assets].flatMap(({ history }) => history.map(({ validFrom }) => validFrom));
    expect(starts.every((start) => start < rates.today)).toBe(true);

    // Chaque panne réparée nomme son système, celui du conducteur et celui de l'atelier. Sans système : celle à trier en direct, et au BTPH
    // une vibration que personne n'a su expliquer.
    const known = assetSystemsResponse.parse(await get('/asset-systems')).items.map(({ code }) => code);
    const idOf = (code: string) => assets.find(({ internalCode }) => internalCode === code)?.id ?? '';
    const defectsOf = async (code: string) => defectsResponse.parse(await get(`/assets/${idOf(code)}/defects`)).items;
    const { failure, toSign, wear, falseAlarm, uncertain } = sector.systems;
    const told: [string, string | null][] = [
      ...[1, 2, 3].map((): [string, string] => [sector.cast.repeat, failure.reported]),
      [sector.cast.toSign, toSign.reported],
      [sector.cast.wear, wear.reported],
      [sector.cast.falseAlarm, falseAlarm],
      [sector.cast.uncertain, uncertain],
      // Le conducteur, puis le technicien : la même panne, à trancher.
      [sector.cast.toTriage, null],
      [sector.cast.toTriage, null],
      [sector.cast.retired, 'ELECTRICAL'],
      [sector.cast.thirsty, 'COOLING'],
    ];
    // Un même équipement peut tenir deux rôles dans l'histoire.
    for (const code of new Set(told.map(([asset]) => asset))) {
      const expected = told.filter(([asset]) => asset === code).map(([, system]) => system);
      expect((await defectsOf(code)).map(({ systemCode }) => systemCode).sort(), code).toEqual(expected.sort());
      for (const system of expected) if (system !== null) expect(known).toContain(system);
    }
    const { conflicts, doubles } = toSettleResponse.parse(await call(product, await product.logIn(emailOf(sector, 'atelier'), password), 'GET', '/to-settle'));
    expect(doubles.map(({ assetCode, canSettle }) => [assetCode, canSettle])).toEqual([[sector.cast.toTriage, true]]);
    expect(conflicts).toMatchObject([{ assetCode: sector.cast.repeat, workOrder: { requested: 'IN_PROGRESS', seen: 'APPROVED', status: 'WAITING_PARTS' }, canSettle: true }]);
    // L'accueil de l'atelier a de quoi montrer chaque geste, et celui du parc une décision à prendre.
    const homeOf = async (role: 'atelier' | 'parc') => homeResponse.parse(await call(product, await product.logIn(emailOf(sector, role), password), 'GET', '/home'));
    const workshop = await homeOf('atelier');
    expect(workshop.question).toBe('WORKSHOP');
    expect(workshop.cards.find(({ kind }) => kind === 'ORDERS')).toMatchObject({ release: 1, approve: 1, work: 1 });
    expect(workshop.cards.find(({ kind }) => kind === 'DEFECTS')).toMatchObject({ toTriage: 2 });
    expect(workshop.cards.find(({ kind }) => kind === 'SETTLE')).toMatchObject({ toSettle: 2 });
    const fleet = await homeOf('parc');
    expect([fleet.question, fleet.start]).toEqual(['DECIDE', null]);
    expect(fleet.cards.find(({ kind }) => kind === 'CASES')).toMatchObject({ toDecide: 2 });
    const orders = workOrdersResponse.parse(await get(`/assets/${idOf(sector.cast.toSign)}/work-orders`)).items;
    const signed = await Promise.all(orders.map(async ({ id }) => workOrderResponse.parse(await get(`/work-orders/${id}`))));
    expect(signed.flatMap(({ findings }) => findings.map(({ systemCode }) => systemCode))).toContain(toSign.repaired);

    // Les cinq états d'un entretien le même jour, en km et en heures moteur, sans rien supposer du dernier inconnu.
    const plans = servicePlansResponse.parse(await get('/service-plans'));
    expect(plans.items).toHaveLength(sector.services.length + 1);
    expect(plans.setting?.usageDays).toBe(sector.usageDays);
    const dues = serviceDuesResponse.parse(await get('/service-dues'));
    for (const state of serviceStates) expect(dues.counts[state], state).toBeGreaterThan(0);
    expect(dues.likelyReached).toBeGreaterThan(0);
    expect(dues.assetsWithoutPlan).toBe(sector.slug === 'btph' ? 1 : 0);
    expect(dues.items.filter(({ workOrder }) => workOrder !== null).length).toBeGreaterThan(0);
    const planned = assetServiceDuesResponse.parse(await get(`/assets/${idOf(sector.cast.slot)}/service-dues`));
    expect(planned.history).toMatchObject([{ planName: sector.services[0]?.name, withinTolerance: true }]);
    expect(planned.history[0]?.meters.length).toBeGreaterThan(0);

    // Une limite atteinte, d'autres mesures proches ou à refaire, une corrigée, et une sans limite donc sans jugement.
    const points = measurementPointsResponse.parse(await get('/measurement-points'));
    expect(points.items).toHaveLength(sector.inspections.length);
    expect(points.items.reduce((sum, { assetsWithOwn }) => sum + assetsWithOwn, 0)).toBe(1);
    const watched = measurementWatchResponse.parse(await get('/measurements-to-watch'));
    expect(watched.counts.CRITICAL).toBe(1);
    expect(watched.counts.WARNING).toBeGreaterThan(1);
    expect(new Set(watched.items.flatMap(({ redo }) => redo ?? []))).toEqual(new Set(['EXPIRED', 'NEVER']));
    const misread = sector.inspections.find((point) => point.misread)?.misread;
    const inspectionsOf = async (code: string) => assetInspectionsResponse.parse(await get(`/assets/${idOf(code)}/inspections`));
    const corrected = (await inspectionsOf(misread?.asset ?? '')).inspections[0]?.measurements ?? [];
    expect(corrected.filter(({ discarded }) => discarded !== null)).toMatchObject([{ value: misread?.typed, discarded: { reason: misread?.reason } }]);
    expect(corrected.filter(({ correction }) => correction)).toHaveLength(1);
    const unjudged = sector.inspections.find(({ lowLimit, highLimit }) => lowLimit === undefined && highLimit === undefined);
    const [measuredOne] = Object.keys(unjudged?.values ?? {});
    expect((await inspectionsOf(measuredOne ?? '')).points.map(({ latest }) => latest?.verdict)).toContain('NO_LIMIT');
    expect((await inspectionsOf(sector.cast.slot)).inspections[0]?.readings).toMatchObject([{ quality: 'VALID' }]);

    // Le gasoil : un seul équipement dérive un peu à chaque plein, un seul plein dépasse le réservoir, un seul n'a pas de réglage.
    const fuel = fuelResponse.parse(await get(`/fuel?from=${from}&to=${to}`));
    const fuelOf = (code: string) => fuel.assets.find((one) => one.code === code);
    expect(fuel.assets.every(({ consumption }) => consumption.status === 'COMPUTED')).toBe(true);
    expect(fuel.assets.filter(({ drift }) => drift?.over === true).map(({ code }) => code).sort()).toEqual([sector.cast.thirsty, sector.cast.slot].sort());
    expect(fuel.assets.filter(({ overTank }) => overTank > 0)).toMatchObject([{ code: sector.cast.slot, overTank: 1 }]);
    expect(fuelOf(sector.cast.uncertain)).toMatchObject({ drift: null, missingSettings: ['TANK', 'REFERENCE', 'MARGIN', 'LIMIT'] });
    const drifting = assetFuelResponse.parse(await get(`/fuel/${idOf(sector.cast.thirsty)}?from=${from}&to=${to}`));
    const totals = drifting.intervals.flatMap(({ gap }) => (gap?.total ? [Number(gap.total)] : []));
    // Du plus récent au plus ancien : le cumul monte à chaque plein, il ne saute pas.
    expect(totals.filter((total) => total > 0).length).toBeGreaterThan(5);
    expect(totals).toEqual(totals.toSorted((one, other) => other - one));

    // Les papiers : expiré, bientôt et absent le même jour, une date à retrouver, un renouvellement et une saisie écartée.
    const papers = documentsResponse.parse(await get('/documents'));
    expect(papers.counts).toMatchObject({ EXPIRED: 1, EXPIRING: 1, UNDATED: 1, UPCOMING: 0 });
    // L'équipement neuf, encore en brouillon, n'a lui non plus aucun papier.
    const absent = documentsResponse.parse(await get('/documents?state=ABSENT')).items.map(({ code }) => code);
    expect(absent.filter((code) => sector.vehicles.some((one) => one.code === code))).toEqual([sector.cast.uncertain]);
    expect(papers.nothingRequired).toBe(false);
    const renewed = assetDocumentsResponse.parse(await get(`/assets/${idOf(sector.cast.inspection)}/documents`));
    expect(renewed.states.map(({ state }) => state)).not.toContain('EXPIRED');
    expect(renewed.documents.filter(({ withdrawn }) => withdrawn !== null)).toHaveLength(1);

    // Un transfert attend son arrivée, et une date dit qui avait l'équipement. La direction ne lit aucun nom.
    const held = custodyResponse.parse(await get('/custody'));
    expect(held.enRoute).toMatchObject([{ canReceive: true }]);
    // Les deux que personne n'a reçus, et le brouillon.
    expect(held.free).toBe(3);
    const day = (daysAgo: number) => new Date(Date.now() - daysAgo * 86_400_000).toISOString().slice(0, 10);
    const askedOn = async (daysAgo: number) =>
      assetCustodyResponse.parse(await get(`/assets/${idOf(sector.cast.slot)}/custody?at=${day(daysAgo)}T12:00`)).answer.holder?.name;
    expect([await askedOn(60), await askedOn(20)]).toEqual(['Conducteur démo 1 (fictif)', 'Conducteur démo 2 (fictif)']);
    const executive = await product.logIn(emailOf(sector, 'direction'), password);
    const unnamed = await call(product, executive, 'GET', '/custody');
    expect(custodyResponse.parse(unnamed).canReadNames).toBe(false);
    expect(JSON.stringify(unnamed)).not.toContain('Conducteur démo');

    // La carte : chaque site qui a une position fictive y est, l'autre attend d'être placé en direct ; un départ d'hier est
    // « en transfert », pas « sur le site ».
    const { sites } = mapResponse.parse(await get('/map'));
    expect(sites.map(({ code, position }) => [code, position !== null]).sort()).toEqual(sector.sites.map(({ code, position }) => [code, position !== null]).sort());
    expect(sites.every(({ canPlace, alerts }) => canPlace && alerts !== null)).toBe(true);
    expect(sites.reduce((sum, { equipment }) => sum + equipment.inTransfer, 0)).toBe(1);

    // Les positions GPS, toutes en essai : un véhicule en route, un boîtier qui s'est tu, un boîtier passé d'un équipement
    // à l'autre, et un dernier que rien ne porte encore.
    const route = routes[sector.slug];
    const gps = positionsResponse.parse(await get('/positions'));
    expect(gps.mode).toBe('TEST_ONLY');
    expect(gps.vehicles.map(({ code }) => code).sort()).toEqual([route?.travelling.asset, route?.silent.asset, route?.moved.from, route?.moved.to].sort());
    expect(gps.vehicles.every(({ position }) => position?.trial)).toBe(true);
    expect(gps.vehicles.filter(({ detachedAt }) => detachedAt !== null).map(({ code }) => code)).toEqual([route?.moved.from]);
    const travelling = gps.vehicles.find(({ code }) => code === route?.travelling.asset);
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Algiers' }).format(new Date());
    const yesterday = new Date(Date.parse(today) - 86_400_000).toISOString().slice(0, 10);
    const [last, whole] = (await Promise.all([today, yesterday].map((day) => get(`/positions/assets/${travelling?.assetId ?? ''}/track?day=${day}`)))).map((one) => trackResponse.parse(one));
    expect(last?.received).toBeGreaterThan(0);
    // Hier : un aller et un retour, séparés par une halte sans signal.
    expect(whole?.points.filter(({ afterGap }) => afterGap).length).toBeGreaterThan(0);
    const { devices } = devicesResponse.parse(await get('/devices'));
    expect(devices.map(({ periods }) => periods.length).sort()).toEqual([0, 1, 1, 2]);

    const { items: cases } = decisionCasesResponse.parse(await get('/decision-cases'));
    expect(cases.map(({ status }) => status).sort()).toEqual(['ABSTAINED', 'DECIDED', 'DECIDED', 'DECIDED', 'DECIDED', 'PREPARED', 'PREPARED']);

    // Un registre réglé par la direction, et des chiffres figés dans le dossier d'un équipement et dans celui d'un contrat.
    const { indicators } = indicatorsResponse.parse(await get('/indicators'));
    expect(indicators.every(({ readable }) => readable)).toBe(true);
    expect(indicators.find(({ code }) => code === 'FL-01')).toMatchObject({ target: '95', responsible: { name: 'Responsable de parc démo (fictif)' } });
    // Le même montant dans le registre et sur l'écran des jours d'arrêt.
    const stopCost = indicatorResponse.parse(await call(product, finances, 'GET', `/indicators/FL-20?from=${from}&to=${to}`));
    expect(stopCost).toMatchObject({ currency: 'DZD', outcome: { status: 'COMPUTED', value: stops.total.costs[0]?.amount } });
    const cited = await Promise.all(cases.map(async ({ id }) => decisionCaseResponse.parse(await get(`/decision-cases/${id}`))));
    const figures = cited.flatMap(({ evidence }) => evidence.flatMap((one) => (one.kind === 'INDICATOR' ? [one.result] : [])));
    expect(figures.map((result) => result?.code).sort()).toEqual(['DP-01', 'FL-02', 'FL-02', 'FL-02', 'FL-08']);
    for (const result of figures) expect(result?.outcome).toMatchObject({ status: 'COMPUTED' });
    expect(figures.map((result) => result?.outcome.status === 'COMPUTED' && Number(result.outcome.value) > 0)).not.toContain(false);

    // De la décision au résultat : les trois verdicts, une leçon chacun, une action oubliée, et des plafonds.
    const followed = followUpResponse.parse(await get('/decision-follow-up'));
    expect(followed.results).toEqual({ confirmed: 1, notConfirmed: 1, notMeasurable: 1 });
    expect(followed.lessons).toHaveLength(3);
    expect(followed.actions).toMatchObject([{ overdue: true, mine: true }]);
    expect(followed.reviews).toMatchObject([{ stage: 'IN_ACTION', overdue: false }]);
    // Une fuite de moins se lit dans le chiffre ; la panne revenue aussi.
    const measured = cited.flatMap(({ followUp }) => followUp?.outcomes ?? []);
    expect(
      Object.fromEntries(
        measured.map(({ result, measure }) => [
          result,
          measure.state === 'READ' && measure.result.outcome.status === 'COMPUTED' ? Number(measure.result.outcome.value) > 0 : null,
        ]),
      ),
    ).toEqual({ CONFIRMED: false, NOT_CONFIRMED: true, NOT_MEASURABLE: null });
    // Quatre choix chiffrés côte à côte, sans ligne manquante ; attendre dix jours coûte exactement dix journées d'arrêt.
    const priced = cited.find(({ options }) => options.some(({ course }) => course === 'REPLACE'));
    const net = (course: string | null) => Number(priced?.options.find((one) => one.course === course && one.kind !== 'INSPECT')?.costs?.net);
    expect(priced?.subjectNow?.stoppedSince).not.toBeNull();
    expect(net('POSTPONE') - net('REPAIR')).toBe(10 * sector.amounts.repeatStop);
    expect(net('REPLACE')).toBe(sector.amounts.replacement - sector.amounts.tradeIn + 40 * sector.amounts.repeatStop);
    expect(net(null)).toBe(30 * sector.amounts.repeatStop);
    // Un équipement qui roulait : la panne reste possible si on le laisse, et rien ne la chiffre.
    expect(cited.flatMap(({ options }) => options.filter(({ breakdownRisk }) => breakdownRisk)).length).toBeGreaterThan(0);
    // Coût prévu et coût réel de la réparation déjà jugée : pièce et main-d'œuvre enregistrées, et ses jours d'arrêt.
    expect(followed.costs).toHaveLength(1);
    expect(Number(followed.costs[0]?.expected)).toBe(sector.amounts.part + sector.amounts.labour + 5 * sector.amounts.repeatStop);
    const spent = measured.flatMap(({ cost }) => (cost.state === 'READ' ? cost.lines : []));
    expect(spent.map(({ kind }) => kind).sort()).toEqual(['EXPENSE', 'EXPENSE', 'STOP']);
    // Chaque chiffre mène à ses lignes.
    for (const { measure } of measured) if (measure.state === 'READ') await get(`/indicator-results/${measure.resultId}`);
    const limits = approvalLimitsResponse.parse(await call(product, await product.logIn(emailOf(sector, 'direction'), password), 'GET', '/approval-limits'));
    expect(limits.policy?.limits).toContainEqual({ role: 'FLEET_MANAGER', amount: '200000' });

    // Des alertes de plusieurs domaines, rapprochées, avec un responsable ; un registre vérifié, un verdict déjà noté.
    const alerts = alertsResponse.parse(await get('/alerts'));
    expect(alerts.items.map(({ ruleCode }) => ruleCode)).toEqual(expect.arrayContaining(['HU-OBS-01', 'CN-END-01', 'DC-ACT-01']));
    // Relues ici depuis les valeurs du secteur : ce que la dernière tournée a trouvé à la limite, dans la règle de son système.
    const limitRule = ({ systemCode }: { systemCode: string | null }) =>
      ({ BRAKES: 'P0-INS-02', WHEELS_TYRES: 'P0-INS-03' })[systemCode ?? ''] ?? 'P0-INS-04';
    const atLimit = sector.inspections.flatMap((point) =>
      Object.entries(point.values).flatMap(([asset, values]) => {
        const limits = point.own?.asset === asset ? point.own : point;
        const last = Number(values.at(-1) ?? Number.NaN);
        const reached = last <= Number(limits.lowLimit ?? Number.NaN) || last >= Number(limits.highLimit ?? Number.NaN);
        return reached ? [`${limitRule(point)} ${asset}`] : [];
      }),
    );
    expect(atLimit.length).toBeGreaterThan(0);
    // Levée hier soir : le délai d'une mesure critique, quatre heures, est déjà passé, et la direction la voit.
    const critical = atLimit.filter((one) => !one.startsWith('P0-INS-04')).length;
    expect(alerts.open).toMatchObject({ unowned: 0, overdue: critical, critical });
    const complaint = alerts.items.find(({ ruleCode }) => ruleCode === 'HU-OBS-01');
    const { related } = alertResponse.parse(await get(`/alerts/${complaint?.id ?? ''}`));
    // Au chantier, l'action en retard touche le même lieu ; une limite atteinte aussi, selon le site de l'équipement.
    const codes = related.map(({ alert }) => alert.ruleCode).filter((code) => code !== 'DC-ACT-01' && !/^(P0|CAE)-/.test(code));
    // Le véhicule à l'arrêt mais utilisé s'y rapproche aussi quand il est du même site que le contrat contesté.
    const vehicle = sector.vehicles.find(({ code }) => code === sector.cast.toSign);
    const sameSite = sector.contracts.find(({ endsIn }) => endsIn < 0)?.site === vehicle?.site;
    expect(codes.sort()).toEqual(['CN-END-01', ...(sameSite ? ['CX-STP-01'] : [])]);
    const exceptions = exceptionsResponse.parse(await get('/exceptions'));
    // Un site sous la cible s'y ajoute selon le mois écoulé.
    expect(exceptions.items.map(({ ruleCode }) => ruleCode)).toEqual(expect.arrayContaining(['CN-END-01', 'DQ-IMP-01']));
    expect(exceptions.checks.every(({ succeededAt, failed }) => succeededAt !== null && !failed)).toBe(true);
    // Le véhicule encore à l'arrêt qui a pris du gasoil et roulé : une alerte haute. La réparation sans ordre reste au
    // registre. Aucune autre contradiction, sinon la démonstration raconterait une histoire que personne n'a écrite.
    const crossed = exceptions.items.filter(({ ruleCode }) => ruleCode.startsWith('CX-'));
    expect(crossed.map(({ ruleCode, record }) => `${ruleCode} ${record.label}`).sort()).toEqual([
      `CX-STP-01 ${sector.cast.toSign}`,
      `CX-WKO-01 ${sector.cast.falseAlarm}`,
    ]);
    // Les limites du client alertent d'elles-mêmes, chacune sur l'équipement dont la démonstration raconte l'histoire.
    const reached = exceptions.items.filter(({ ruleCode }) => ruleCode.startsWith('P0-'));
    expect(reached.map(({ ruleCode, record, alert }) => `${ruleCode} ${record.label} ${alert?.status ?? 'sans alerte'}`).sort()).toEqual(
      // Un plein plus grand que le réservoir laisse aussi des litres à expliquer : deux constats, un même équipement.
      [`P0-FUL-01 ${sector.cast.thirsty}`, `P0-FUL-01 ${sector.cast.slot}`, `P0-FUL-02 ${sector.cast.slot}`, ...atLimit].map((one) => `${one} RAISED`).sort(),
    );
    // Les règles CAE : la panne qui revient, les deux équipements arrêtés, des entretiens et des documents à prévoir.
    const followedUp = exceptions.items.filter(({ ruleCode }) => ruleCode.startsWith('CAE-'));
    expect(new Set(followedUp.map(({ alert }) => alert?.status))).toEqual(new Set(['RAISED']));
    const watchedBy = (code: string) => followedUp.filter(({ ruleCode }) => ruleCode === code).map(({ record }) => record.label).sort();
    expect(watchedBy('CAE-03')).toEqual([sector.cast.repeat]);
    expect(watchedBy('CAE-04')).toEqual([sector.cast.repeat, sector.cast.toSign].sort());
    expect(watchedBy('CAE-01').length).toBeGreaterThan(2);
    expect(watchedBy('CAE-05')).toHaveLength(2);
    expect(watchedBy('CAE-06')).toEqual([]);
    const used = alerts.items.find(({ ruleCode }) => ruleCode === 'CX-STP-01');
    expect(used).toMatchObject({ severity: 'HIGH', owner: { name: 'Responsable de parc démo (fictif)' }, facts: { fuelEntries: 1 } });
    expect(used?.facts?.kind === 'USED_WHILE_STOPPED' && (used.facts.advancedKm ?? used.facts.advancedHours)).toBeTruthy();
    // Une entreprise qui n'a limité aucun point de freins ou de pneus le voit écrit : la règle attend, elle ne dit pas « rien ».
    const limited = new Set(sector.inspections.filter(({ lowLimit, highLimit }) => lowLimit ?? highLimit).map(limitRule));
    expect(exceptions.checks.filter(({ awaiting }) => awaiting).map(({ ruleCode }) => ruleCode).sort()).toEqual(
      ['P0-INS-02', 'P0-INS-03', 'P0-INS-04'].filter((code) => !limited.has(code)),
    );
    const { policy, rules } = alertRulesResponse.parse(await get('/alert-rules'));
    expect(policy).not.toBeNull();
    expect(rules.find(({ code }) => code === 'HU-OBS-01')?.verdicts).toEqual({ confirmed: 0, notConfirmed: 1, unknown: 0, open: 1 });

    const batches = batchesResponse.parse(await get('/import/batches'));
    expect(batches.filter(({ status }) => status === 'CHECKED')).toHaveLength(1);
    expect(batches.filter(({ status }) => status === 'PUBLISHED').length).toBeGreaterThan(10);
  });

  it('porte sa marque : le client et chaque personne sont dits fictifs, aucune adresse ne peut recevoir d’e-mail', async () => {
    const { rows } = await admin.query<{ tenant: string; person: string; email: string }>(
      `SELECT t.name AS tenant, u.display_name AS person, u.email FROM iam.tenant t
       JOIN iam.tenant_membership m USING (tenant_id) JOIN iam.user_identity u ON u.id = m.user_id
       WHERE t.name LIKE 'DÉMO %'`,
    );
    expect(rows).toHaveLength(sectors.length * persons.length);
    for (const { tenant, person, email } of rows) {
      expect(tenant).toMatch(/\(données fictives\)$/);
      expect(person).toMatch(/\(fictif\)$/);
      expect(email).toMatch(/\.demo\.invalid$/);
    }
  });

  it('raconte dans l’ordre : les faits datent d’avant le chargement', async () => {
    expect(await misplaced()).toEqual([]);
  });

  // Après « raconte dans l'ordre » : le dossier s'ouvre maintenant, pas pendant l'histoire.
  it('« Décider » sur les litres à expliquer, par l’atelier : la consommation entre au dossier, aucun coût', async () => {
    const [sector] = sectors;
    if (!sector) throw new Error('aucun secteur');
    const workshop = await product.logIn(emailOf(sector, 'atelier'), password);
    const { items } = alertsResponse.parse(await call(product, workshop, 'GET', '/alerts'));
    const thirsty = items.find(({ ruleCode }) => ruleCode === 'P0-FUL-01');
    const request = { question: 'Que faire ?', dueAt: '2099-12-31T08:00', related: [], causes: ['Cause possible'], options: [] };
    const { indicators } = await call<{ indicators: { code: string; state: string }[] }>(product, workshop, 'POST', `/alerts/${thirsty?.id ?? ''}/case`, request);
    expect(indicators.map(({ code, state }) => `${code} ${state}`).sort()).toEqual(['FL-02 CITED', 'FL-08 NOT_READABLE', 'FL-10 CITED', 'FL-20 NOT_READABLE']);
  });

  it('ne se charge pas deux fois', async () => {
    await expect(loadDemo(target, password)).rejects.toThrow('déjà chargée');
  });

  it('garde un vrai client du même nom, où l’administrateur fictif n’est qu’invité, et la personne invitée ici', async () => {
    const sector = sectors[0];
    if (!sector) throw new Error('Aucun secteur');
    const names = (await admin.query<{ id: string; name: string }>(`SELECT id, name FROM iam.tenant WHERE name NOT LIKE 'DÉMO %'`)).rows;
    const [real] = names;
    if (!real) throw new Error('Aucun vrai client');
    const asSuperuser = async (sql: string, values: unknown[]) => {
      await admin.query('BEGIN');
      await admin.query('SET LOCAL session_replication_role = replica');
      await admin.query(sql, values);
      await admin.query('COMMIT');
    };
    await asSuperuser('UPDATE iam.tenant SET name = $1 WHERE id = $2', [sector.tenantName, real.id]);
    await asSuperuser(
      `INSERT INTO iam.tenant_membership (tenant_id, user_id, status, created_by)
       SELECT $1, u.id, 'ACTIVE', (SELECT id FROM iam.tenant_membership WHERE tenant_id = $1 AND created_by IS NULL LIMIT 1)
       FROM iam.user_identity u WHERE u.email = $2`,
      [real.id, emailOf(sector, 'admin')],
    );
    await expect(removeDemo(target)).rejects.toThrow('Rien n’a été retiré');
    await asSuperuser(
      `DELETE FROM iam.tenant_membership WHERE tenant_id = $1 AND user_id = (SELECT id FROM iam.user_identity WHERE email = $2)`,
      [real.id, emailOf(sector, 'admin')],
    );
    await asSuperuser('UPDATE iam.tenant SET name = $1 WHERE id = $2', [real.name, real.id]);
    // Une vraie personne invitée dans la démonstration : l'essai du retrait vérifie que son compte reste intact.
    await asSuperuser(
      `INSERT INTO iam.tenant_membership (tenant_id, user_id, status, created_by)
       SELECT t.tenant_id, m.user_id, 'ACTIVE', m.id FROM iam.tenant t, iam.tenant_membership m
       WHERE t.name = $1 AND m.tenant_id = $2 AND m.created_by IS NULL`,
      [sector.tenantName, real.id],
    );
  });

  it('refuse de retirer un compte de démonstration entré chez un vrai client', async () => {
    const sector = sectors[0];
    if (!sector) throw new Error('Aucun secteur');
    await admin.query('BEGIN');
    await admin.query('SET LOCAL session_replication_role = replica');
    const { rows } = await admin.query<{ id: string }>(
      `INSERT INTO iam.tenant_membership (tenant_id, user_id, status)
       SELECT t.tenant_id, u.id, 'ACTIVE' FROM iam.tenant t, iam.user_identity u
       WHERE t.name NOT LIKE 'DÉMO %' AND u.email = $1 RETURNING id`,
      [emailOf(sector, 'parc')],
    );
    await admin.query('COMMIT');
    expect(rows).toHaveLength(1);
    await expect(removeDemo(target)).rejects.toThrow('Rien n’a été retiré');
    const { rows: kept } = await admin.query(`SELECT FROM iam.tenant WHERE name LIKE 'DÉMO %'`);
    expect(kept).toHaveLength(sectors.length);
    await admin.query('BEGIN');
    await admin.query('SET LOCAL session_replication_role = replica');
    await admin.query('DELETE FROM iam.tenant_membership WHERE id = $1', [rows[0]?.id]);
    await admin.query('COMMIT');
  });

  it('montre des fichiers de chaque genre, dont un prouve une action ; leurs octets sont dans le stockage', async () => {
    const { rows } = await admin.query<{ tenant: string; natures: string[]; count: number; proven: number }>(
      `SELECT f.tenant_id AS tenant, array_agg(DISTINCT f.nature ORDER BY f.nature) AS natures, count(*)::int AS count,
         (SELECT count(*)::int FROM decision.action a WHERE a.tenant_id = f.tenant_id AND a.proof_kind = 'FILE') AS proven
       FROM evidence.attachment f GROUP BY f.tenant_id`,
    );
    expect(rows).toHaveLength(sectors.length);
    for (const { tenant, natures, count, proven } of rows) {
      expect(natures).toEqual(['INVOICE', 'PHOTO', 'PHOTO_AFTER', 'QUOTE', 'SIGNED_DOCUMENT']);
      expect(proven).toBe(1);
      expect(await fileServices.stored(tenant)).toHaveLength(count);
    }
  });

  it('se retire sans laisser une ligne ni un fichier, et sans en changer une seule', async () => {
    const { rows: tenants } = await admin.query<{ id: string }>('SELECT DISTINCT tenant_id AS id FROM evidence.attachment');
    expect(await removeDemo(target)).toBe(sectors.length);
    for (const { id } of tenants) expect(await fileServices.stored(id)).toEqual([]);
    expect(await fingerprints(true)).toEqual(before);
    expect(await removeDemo(target)).toBe(0);
  });

  it('se charge sans aucun fichier quand l’antivirus n’est pas prêt, et le dit', async () => {
    const said = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const antivirus = { ...target.api.files.antivirus, port: 1 };
    const without = { ...target, api: { ...target.api, files: { ...target.api.files, antivirus } }, antivirusWaitSeconds: 0 };
    await loadDemo(without, password, { only: sectors.slice(0, 1) });
    expect(said).toHaveBeenCalledWith(expect.stringContaining('Antivirus injoignable'));
    said.mockRestore();
    expect((await admin.query('SELECT FROM evidence.attachment')).rowCount).toBe(0);
    expect(await removeDemo(target)).toBe(1);
  });

  it('un chargement interrompu ne laisse rien', async () => {
    const small = { ...target, api: { ...target.api, importLimits: { maxBytes: 1024 * 1024, maxRows: 20 } } };
    await expect(loadDemo(small, password, { only: sectors.slice(0, 1) })).rejects.toThrow('/import/batches');
    expect(await fingerprints(true)).toEqual(before);
  });

  // L'histoire évite le jour de repos : selon le jour du chargement, ses gestes se décalent. Le jour d'un rendez-vous
  // chez un client n'est pas celui où un chapitre a été écrit.
  it.each([0, 1, 2, 3, 4, 5, 6])('se charge quel que soit le jour de la semaine (repos décalé : %i)', async (restDay) => {
    await expect(loadDemo(target, password, { only: sectors.slice(restDay % 3, (restDay % 3) + 1), restDay })).resolves.toHaveLength(1);
    expect(await misplaced()).toEqual([]);
    expect(await removeDemo(target)).toBe(1);
  });

  it('ne se charge que sur la base d’un poste ou d’un serveur déclaré d’essai', () => {
    const local = { WEB_ORIGIN: 'http://127.0.0.1:3100', DATABASE_URL_APP: 'postgresql://nt_app@127.0.0.1:5442/nexttransit' };
    expect(targetFaults(local)).toEqual([]);
    expect(targetFaults({})).toHaveLength(1);
    expect(targetFaults({ ...local, NODE_ENV: 'production' })).toHaveLength(1);
    expect(targetFaults({ ...local, WEB_ORIGIN: 'https://client.invalid' })).toEqual(['WEB_ORIGIN ne désigne pas ce poste.']);
    const remote = targetFaults({ ...local, DATABASE_URL_APP: `postgresql://nt_app:${password}@db.invalid/nexttransit` });
    expect(remote).toEqual(['DATABASE_URL_APP ne désigne pas ce poste.']);
    expect(targetFaults({ ...local, DATABASE_URL_APP: `${local.DATABASE_URL_APP}?host=db.invalid` })).toEqual(remote);
    const trial = { ...local, WEB_ORIGIN: 'https://essai.invalid', TRIAL_SITE_ORIGIN: 'https://essai.invalid' };
    expect(targetFaults(trial)).toEqual([]);
    expect(targetFaults({ ...trial, TRIAL_SITE_ORIGIN: 'https://autre.invalid' })).toEqual(['WEB_ORIGIN ne désigne pas ce poste.']);
    // Déclarer un serveur d'essai n'ouvre jamais une base distante.
    expect(targetFaults({ ...trial, DATABASE_URL_APP: `postgresql://nt_app:${password}@db.invalid/nexttransit` })).toEqual(remote);
  });
});
