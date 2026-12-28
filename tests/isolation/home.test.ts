// Accueil de chaque personne (mission 3.29), avec la vraie base et l'API réelle : ce qui attend un geste d'elle, dans son
// périmètre seulement ; chaque compte s'ouvre sur les mêmes lignes ; au plus huit cartes ; aucun nom de personne ; un client
// neuf reçoit un parcours et non des zéros ; rien ne passe d'un client à l'autre.
import {
  alertsResponse,
  decisionCaseResponse,
  decisionCasesResponse,
  defectsToTriageResponse,
  followUpResponse,
  homeResponse,
  listLimits,
  openWorkOrdersResponse,
  serviceDuesResponse,
  stoppedAssetsResponse,
  toSettleResponse,
  type HomeCard,
  type HomeCardOf,
  type HomeResponse,
} from '@nexttransit/contracts';
import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { dayIn } from './decision-inputs.ts';
import { call, fleetOf } from './fleet.ts';
import { testPolicy } from './policy.ts';
import { startProduct, type Product } from './product.ts';

let product: Product;
let admin: pg.Client;
beforeAll(async () => {
  product = await startProduct();
  admin = await product.database.connect();
});
afterAll(async () => {
  await (product as Product | undefined)?.stop();
});

const get = (cookie: string, url: string) => call<unknown>(product, cookie, 'GET', url);
const post = <T = null>(cookie: string, url: string, body: unknown = {}) => call<T>(product, cookie, 'POST', url, body);
const homeOf = async (cookie: string): Promise<HomeResponse> => homeResponse.parse(await get(cookie, '/home'));
const kindsOf = ({ cards }: HomeResponse) => cards.map(({ kind }) => kind);
function cardIn<K extends HomeCard['kind']>({ cards }: HomeResponse, kind: K): HomeCardOf<K> {
  const card = cards.find((one) => one.kind === kind);
  if (!card) throw new Error(`Carte ${kind} absente`);
  return card as HomeCardOf<K>;
}

const defect = (more: Record<string, unknown> = {}) => ({
  severity: 'MEDIUM',
  description: 'Anomalie fictive',
  observedAt: `${dayIn(-1)}T08:00`,
  immobilize: false,
  ...more,
});
const report = async (cookie: string, assetId: string, more = {}) =>
  (await post<{ defectId: string }>(cookie, `/assets/${assetId}/defects`, defect(more))).defectId;
const triage = (cookie: string, defectId: string, severity = 'MEDIUM') => post(cookie, `/defects/${defectId}/triage`, { severity, reason: null });
const order = async (cookie: string, assetId: string, defectIds: string[] = []) =>
  (await post<{ workOrderId: string }>(cookie, `/assets/${assetId}/work-orders`, { kind: 'CORRECTIVE', description: 'Travail fictif', defectIds })).workOrderId;
const move = (cookie: string, workOrderId: string, to: string) => post(cookie, `/work-orders/${workOrderId}/status`, { to, reason: null });

/** Mène un ordre jusqu'à « À vérifier ». */
async function finish(cookie: string, workOrderId: string) {
  await move(cookie, workOrderId, 'IN_PROGRESS');
  await post(cookie, `/work-orders/${workOrderId}/labour`, { startedAt: `${dayIn(-1)}T08:00`, endedAt: `${dayIn(-1)}T09:00` });
  await post(cookie, `/work-orders/${workOrderId}/no-parts`, { reason: 'Réglage seul' });
  await post(cookie, `/work-orders/${workOrderId}/findings`, { cause: 'Usure', confidence: 'POSSIBLE' });
  await move(cookie, workOrderId, 'TO_VERIFY');
}

const option = { kind: 'INSPECT', summary: 'Mesurer', consequences: 'Une heure', estimatedCost: '10.00', estimatedDelayHours: 1 };
/** Un dossier ouvert depuis une anomalie triée ; `prepared` : soumis par celui qui l'ouvre. */
async function openCase(cookie: string, assetId: string, defectId: string, prepared: boolean): Promise<string> {
  const { caseId } = await post<{ caseId: string }>(cookie, `/assets/${assetId}/decision-cases`, {
    defectId,
    question: 'Que faire de cet équipement ?',
    dueAt: '2099-12-31T08:00',
  });
  if (!prepared) return caseId;
  await post(cookie, `/decision-cases/${caseId}/options`, option);
  await post(cookie, `/decision-cases/${caseId}/options`, { ...option, kind: 'DO_NOTHING', summary: 'Laisser', estimatedCost: '0.00', estimatedDelayHours: null });
  await post(cookie, `/decision-cases/${caseId}/status`, { to: 'PREPARED', reason: null, reliability: 'LOW', strength: 'WEAK', strengthReason: 'Un seul constat' });
  return caseId;
}

/** Deux dépôts du même client, un équipement en service dans chacun, et leurs équipes. */
async function twoDepots() {
  const boss = await product.signUp();
  const here = await fleetOf(product, boss.cookie);
  const { nodeId: there } = await post<{ nodeId: string }>(boss.cookie, '/organization/sites', {
    parentId: here.entity.nodeId,
    code: `DEP-${randomUUID().slice(0, 8)}`,
    name: 'Second dépôt fictif',
  });
  const { assetId: far } = await post<{ assetId: string }>(boss.cookie, '/assets', {
    siteNodeId: there,
    classId: here.classId,
    internalCode: `LOIN-${randomUUID().slice(0, 8)}`,
    identifiers: { REGISTRATION: randomUUID().slice(0, 12), CHASSIS: null, SERIAL_NUMBER: null },
    make: null,
    model: null,
    modelYear: null,
    commissionedOn: null,
    readings: [{ kind: 'KM', value: '1000', readAt: '2026-12-01T08:00' }],
  });
  for (const id of [here.assetId, far]) await post(boss.cookie, `/assets/${id}/activate`);
  return { boss, near: here.assetId, nearCode: here.internalCode.toUpperCase(), far, site: here.site, there, classId: here.classId };
}

describe("un client qui s'installe (§31.7)", () => {
  it('reçoit un parcours, qui avance avec lui, et jamais de chiffres vides', async () => {
    const boss = await product.signUp();
    const empty = await homeOf(boss.cookie);
    expect(empty).toMatchObject({ question: 'DECIDE', scope: { places: [], more: 0 }, triage: [] });
    expect(empty.start).toEqual(['ORGANIZATION', 'ASSETS', 'READINGS', 'PLAN', 'DEFECT'].map((step) => ({ step, done: false })));
    expect(kindsOf(empty)).not.toContain('FIGURES');
    // Rien n'est suivi : la réponse le dit, au lieu de laisser croire que tout va bien.
    expect(cardIn(empty, 'ALERTS')).toMatchObject({ waiting: 0, activeRules: 0, checkedAt: null });
    expect(cardIn(empty, 'SERVICES')).toMatchObject({ waiting: 0, plans: 0 });

    const fleet = await fleetOf(product, boss.cookie);
    const done = async () => (await homeOf(boss.cookie)).start?.filter((one) => one.done).map(({ step }) => step);
    expect(await done()).toEqual(['ORGANIZATION']);
    await post(boss.cookie, `/assets/${fleet.assetId}/activate`);
    expect(await done()).toEqual(['ORGANIZATION', 'ASSETS', 'READINGS']);
    // Le parcours appartient à qui installe le client : un technicien ne le voit pas.
    const technician = await product.colleague(boss, 'TECHNICIAN', fleet.site);
    expect((await homeOf(technician.cookie)).start).toBeNull();

    await report(boss.cookie, fleet.assetId);
    const criteria = [{ kind: 'DAYS', interval: '180', notice: '10', tolerance: '5' }];
    await post(boss.cookie, '/service-plans', { classId: fleet.classId, assetId: null, replacesId: null, name: 'Vidange', work: 'Vidanger', systemCode: null, criteria });
    const settled = await homeOf(boss.cookie);
    expect(settled.start).toBeNull();
    expect(kindsOf(settled)).toContain('FIGURES');
  });
});

describe('ce que voit chaque rôle', () => {
  it('une question et des cartes tirées de ses droits, huit au plus', async () => {
    const { boss, site, near } = await twoDepots();
    await report(boss.cookie, near);
    const criteria = [{ kind: 'DAYS', interval: '180', notice: '10', tolerance: '5' }];
    await post(boss.cookie, '/service-plans', { classId: null, assetId: near, replacesId: null, name: 'Vidange', work: 'Vidanger', systemCode: null, criteria });
    const seen = async (role: string) => {
      const { cookie } = await product.colleague(boss, role, site);
      const home = await homeOf(cookie);
      return [home.question, ...kindsOf(home)];
    };
    expect(await seen('FLEET_MANAGER')).toEqual(['DECIDE', 'CASES', 'FOLLOW_UP', 'ALERTS', 'SERVICES', 'SETTLE', 'STOPPED', 'FIGURES']);
    expect(await seen('WORKSHOP_MANAGER')).toEqual(['WORKSHOP', 'ORDERS', 'DEFECTS', 'SETTLE', 'SERVICES', 'ALERTS', 'FOLLOW_UP', 'CASES', 'FIGURES']);
    expect(await seen('TECHNICIAN')).toEqual(['REPAIR', 'ORDERS', 'SETTLE', 'SERVICES', 'FIGURES']);
    expect(await seen('OPERATOR')).toEqual(['REPORT', 'STOPPED', 'SETTLE', 'FIGURES']);
    expect(await seen('CONTROLLER')).toEqual(['TREAT', 'FOLLOW_UP', 'ALERTS', 'STOPPED', 'FIGURES']);
    expect(await seen('AUDITOR')).toEqual(['READ', 'STOPPED', 'FIGURES']);
    // L'administrateur a tous les droits : c'est lui qui tient la limite.
    const all = await homeOf(boss.cookie);
    expect(kindsOf(all)).toHaveLength(listLimits.homeCards);
    expect(kindsOf(all)).toEqual(['CASES', 'FOLLOW_UP', 'ALERTS', 'ORDERS', 'DEFECTS', 'SERVICES', 'SETTLE', 'FIGURES']);
  });
});

describe('chaque compte s’ouvre sur ses propres lignes', () => {
  it('ordres et anomalies : le geste, le lieu, et un seul dépôt pour qui n’en a qu’un', async () => {
    const { boss, near, nearCode, far, site } = await twoDepots();
    const chief = await product.colleague(boss, 'WORKSHOP_MANAGER', site);
    const technician = await product.colleague(boss, 'TECHNICIAN', site);
    // Au dépôt : une anomalie à trier, un ordre proposé, un en cours, un à signer. Au loin : une anomalie et un ordre proposé.
    const quiet = await report(technician.cookie, near, { severity: 'LOW' });
    const grave = await report(technician.cookie, near, { severity: 'CRITICAL', systemCode: 'BRAKES' });
    const treated = await report(technician.cookie, near, { severity: 'HIGH' });
    await triage(chief.cookie, treated, 'HIGH');
    const proposed = await order(technician.cookie, near);
    const working = await order(chief.cookie, near, [treated]);
    await move(chief.cookie, working, 'APPROVED');
    const signing = await order(chief.cookie, near);
    await move(chief.cookie, signing, 'APPROVED');
    await finish(technician.cookie, signing);
    const farDefect = await report(boss.cookie, far, { severity: 'CRITICAL', immobilize: true });
    const farOrder = await order(boss.cookie, far);

    const registerOf = async (cookie: string, show: string) => openWorkOrdersResponse.parse(await get(cookie, `/work-orders?show=${show}`));
    const home = await homeOf(chief.cookie);
    const orders = cardIn(home, 'ORDERS');
    expect(orders).toMatchObject({ release: 1, approve: 1, work: 1 });
    expect(orders.lines.map(({ id }) => id)).toEqual([signing, proposed, working]);
    expect(orders.lines[2]).toMatchObject({ severity: 'HIGH', status: 'APPROVED', asset: { internalCode: nearCode }, stoppedSince: null });
    for (const [show, id] of [['release', signing], ['approve', proposed], ['work', working]] as const) {
      const { items, open, waiting } = await registerOf(chief.cookie, show);
      expect(items.map((one) => one.id), show).toEqual([id]);
      expect(waiting).toEqual({ release: 1, approve: 1, work: 1 });
      expect(open).toBe(3);
    }
    expect((await registerOf(chief.cookie, 'all')).items.map(({ id }) => id)).not.toContain(farOrder);

    // Le technicien fait avancer ; il n'approuve ni ne signe.
    expect(cardIn(await homeOf(technician.cookie), 'ORDERS')).toMatchObject({ release: 0, approve: 0, work: 1, lines: [{ id: working }] });
    expect((await registerOf(technician.cookie, 'all')).waiting).toEqual({ release: null, approve: null, work: 1 });
    expect((await registerOf(technician.cookie, 'release')).items).toEqual([]);

    const defects = cardIn(home, 'DEFECTS');
    expect(defects.toTriage).toBe(2);
    // La plus grave d'abord, même signalée après.
    expect(defects.lines.map(({ id }) => id)).toEqual([grave, quiet]);
    const listed = defectsToTriageResponse.parse(await get(chief.cookie, '/defects-to-triage'));
    expect([listed.total, listed.items.map(({ id }) => id)]).toEqual([2, [grave, quiet]]);
    expect(defectsToTriageResponse.parse(await get(technician.cookie, '/defects-to-triage'))).toEqual({ total: null, items: [], truncated: false });

    // Un équipement à l'arrêt passe devant, chez qui voit les deux dépôts.
    const everywhere = await homeOf(boss.cookie);
    expect(cardIn(everywhere, 'DEFECTS')).toMatchObject({ toTriage: 3 });
    expect(cardIn(everywhere, 'DEFECTS').lines.find(({ id }) => id === farDefect)?.stoppedSince).not.toBeNull();
    expect((await registerOf(boss.cookie, 'all')).items[0]?.id).toBe(farOrder);

    // Aucun nom de personne, et la portée dit le lieu.
    const text = JSON.stringify([home, everywhere, await get(boss.cookie, '/work-orders'), await get(boss.cookie, '/defects-to-triage')]);
    expect(text).not.toContain('Collègue');
    expect(text).not.toContain('Personne fictive');
    expect(home.scope).toEqual({ places: ['Dépôt fictif'], more: 0 });
    expect(everywhere.scope).toEqual({ places: ['Entité fictive'], more: 0 });
  });

  it('équipements à l’arrêt : ceux du lieu de la personne, avec la fin prévue dépassée', async () => {
    const { boss, near, nearCode, far, site } = await twoDepots();
    const driver = await product.colleague(boss, 'OPERATOR', site);
    expect(cardIn(await homeOf(driver.cookie), 'STOPPED')).toEqual({ kind: 'STOPPED', stopped: 0, lines: [] });
    await report(boss.cookie, near, { immobilize: true });
    await report(boss.cookie, far, { immobilize: true });
    const card = cardIn(await homeOf(driver.cookie), 'STOPPED');
    expect(card).toMatchObject({ stopped: 1, lines: [{ asset: { id: near, internalCode: nearCode }, cause: 'BREAKDOWN', planned: false, late: false }] });
    expect(stoppedAssetsResponse.parse(await get(driver.cookie, '/stopped-assets'))).toEqual({ total: 1, items: card.lines, truncated: false });
    expect(stoppedAssetsResponse.parse(await get(boss.cookie, '/stopped-assets')).total).toBe(2);
  });

  it('dossiers et suivi : à décider, à instruire, mes actions, et les revues arrivées à leur date', async () => {
    const { boss, near, far, site } = await twoDepots();
    const chief = await product.colleague(boss, 'WORKSHOP_MANAGER', site);
    const manager = await product.colleague(boss, 'FLEET_MANAGER', site);
    const defects = await Promise.all([near, near, near, far].map((id) => report(boss.cookie, id)));
    for (const id of defects) await triage(boss.cookie, id);
    const [first, second, third, fourth] = defects as [string, string, string, string];
    const ready = await openCase(chief.cookie, near, first, true);
    const opened = await openCase(chief.cookie, near, second, false);
    const own = await openCase(manager.cookie, near, third, true);
    await openCase(boss.cookie, far, fourth, true);
    const listOf = async (cookie: string, show: string) =>
      decisionCasesResponse.parse(await get(cookie, `/decision-cases?show=${show}`)).items.map(({ id }) => id).sort();

    const cases = cardIn(await homeOf(manager.cookie), 'CASES');
    expect(cases).toMatchObject({ toDecide: 2, toPrepare: 1 });
    expect(await listOf(manager.cookie, 'decide')).toEqual([ready, own].sort());
    expect(await listOf(manager.cookie, 'prepare')).toEqual([opened]);
    // Son propre dossier se dit : une autre personne devrait en décider.
    expect(Object.fromEntries(cases.lines.map(({ id, prepared }) => [id, prepared]))).toEqual({ [ready]: false, [own]: true, [opened]: false });
    // Le chef d'atelier instruit, il ne décide pas : un dossier soumis ne l'attend plus.
    expect(cardIn(await homeOf(chief.cookie), 'CASES')).toMatchObject({ toDecide: 0, toPrepare: 1, lines: [{ id: opened }] });
    expect(await listOf(chief.cookie, 'decide')).toEqual([]);

    const seen = decisionCaseResponse.parse(await get(manager.cookie, `/decision-cases/${ready}`));
    const { membershipId } = (await call<{ active: { membershipId: string } }>(product, chief.cookie, 'GET', '/me')).active;
    await post(manager.cookie, `/decision-cases/${ready}/decision`, {
      kind: 'CHOICE',
      caseVersion: seen.version,
      optionId: seen.options[0]?.id,
      reason: 'Mesurer d’abord',
      expectedEffect: 'Une réponse nette',
      reviewOn: dayIn(10),
      exceptionReason: null,
      baseline: { kind: 'STATEMENT', statement: 'Un arrêt par semaine' },
      confounders: null,
      action: { summary: 'Mesurer au banc', ownerId: membershipId, dueOn: dayIn(3) },
    });
    const followOf = async (cookie: string) => followUpResponse.parse(await get(cookie, '/decision-follow-up?show=waiting'));
    // L'action attend celui qui en répond, pas celui qui l'a décidée ; la revue attend sa date.
    expect(cardIn(await homeOf(chief.cookie), 'FOLLOW_UP')).toMatchObject({ actions: 1, reviews: 0, lines: [{ kind: 'ACTION', caseId: ready, text: 'Mesurer au banc', overdue: false }] });
    expect((await followOf(chief.cookie)).actions).toHaveLength(1);
    expect(cardIn(await homeOf(manager.cookie), 'FOLLOW_UP')).toEqual({ kind: 'FOLLOW_UP', actions: 0, reviews: 0, lines: [] });
    expect((await followOf(manager.cookie)).actions).toEqual([]);
    expect(followUpResponse.parse(await get(manager.cookie, '/decision-follow-up')).actions).toHaveLength(1);
    // La base refuse une revue passée : l'essai recule le calendrier de la décision et de l'action.
    await admin.query('SET session_replication_role = replica');
    await admin.query('UPDATE decision.decision SET review_on = $2 WHERE case_id = $1', [ready, dayIn(0)]);
    await admin.query('UPDATE decision.action SET due_on = $2 WHERE case_id = $1', [ready, dayIn(-1)]);
    await admin.query('SET session_replication_role = DEFAULT');
    expect(cardIn(await homeOf(manager.cookie), 'FOLLOW_UP')).toMatchObject({ actions: 0, reviews: 1, lines: [{ kind: 'REVIEW', caseId: ready, dueOn: dayIn(0), overdue: false }] });
    expect((await followOf(manager.cookie)).reviews.map((one) => one.case.id)).toEqual([ready]);
    expect(cardIn(await homeOf(chief.cookie), 'FOLLOW_UP')).toMatchObject({ actions: 1, reviews: 0, lines: [{ overdue: true }] });
    expect((await followOf(chief.cookie)).reviews).toEqual([]);
  });

  it('alertes : les siennes et celles que personne ne suit ; ni celles des autres, ni les reportées, ni l’autre dépôt', async () => {
    const { boss, near, far, site } = await twoDepots();
    await post(boss.cookie, '/alert-policy', { ...testPolicy, criticalBudget: 1 });
    const manager = await product.colleague(boss, 'FLEET_MANAGER', site);
    const chief = await product.colleague(boss, 'WORKSHOP_MANAGER', site);
    const observe = async (cookie: string, assetId: string, severity: string) =>
      (await post<{ alertId: string }>(cookie, '/alerts', { subject: { kind: 'ASSET', id: assetId }, domain: 'EQUIPMENT', severity, statement: 'Constat fictif', observedOn: dayIn(-1) })).alertId;
    const mine = await observe(manager.cookie, near, 'MEDIUM');
    const snoozed = await observe(manager.cookie, near, 'MEDIUM');
    await post(manager.cookie, `/alerts/${snoozed}/actions`, { action: 'SNOOZE', until: `${dayIn(2)}T08:00`, note: 'Pièce attendue' });
    const orphan = await observe(chief.cookie, near, 'CRITICAL');
    const followed = await observe(boss.cookie, near, 'CRITICAL');
    await observe(boss.cookie, far, 'CRITICAL');
    const waitingOf = async (cookie: string, more = '') =>
      alertsResponse.parse(await get(cookie, `/alerts?scope=waiting${more}`)).items.map(({ id }) => id);

    expect(await waitingOf(manager.cookie)).toEqual([mine]);
    // Le responsable s'en va : le passage du moteur retire son nom, et l'alerte attend tous ceux qui peuvent la traiter ici.
    await admin.query('UPDATE decision.alert SET owner_id = NULL, changed_by = NULL WHERE id = $1', [orphan]);
    const home = await homeOf(manager.cookie);
    expect(cardIn(home, 'ALERTS')).toMatchObject({ waiting: 2, critical: 1, activeRules: 0, lines: [{ id: orphan, mine: false }, { id: mine, mine: true }] });
    expect(await waitingOf(manager.cookie)).toEqual([orphan, mine]);
    expect(await waitingOf(manager.cookie, '&severity=CRITICAL')).toEqual([orphan]);
    expect(await waitingOf(manager.cookie)).not.toContain(followed);
    // Trop d'alertes critiques au dépôt pour le budget donné : le tri se demande aussi à l'accueil (S-19).
    expect(home.triage).toEqual([{ place: 'Dépôt fictif', critical: 2, budget: 1 }]);
    // Qui lit sans traiter n'a rien à faire ici : la carte n'existe pas, la portée est vide.
    const auditor = await product.colleague(boss, 'AUDITOR', site);
    expect(kindsOf(await homeOf(auditor.cookie))).not.toContain('ALERTS');
    expect(await waitingOf(auditor.cookie)).toEqual([]);
  });

  it('règles d’alerte : celles qui n’ont encore rien vérifié se disent', async () => {
    const { boss } = await twoDepots();
    await post(boss.cookie, '/alert-policy', testPolicy);
    const { membershipId } = (await call<{ active: { membershipId: string } }>(product, boss.cookie, 'GET', '/me')).active;
    await post(boss.cookie, '/alert-rules/CN-END-01/settings', { mode: 'ACTIVE', severity: 'MEDIUM', waitDays: 0, responsibleId: membershipId, escalationId: null, parameters: {} });
    expect(cardIn(await homeOf(boss.cookie), 'ALERTS')).toMatchObject({ waiting: 0, activeRules: 1, unchecked: 1, checkedAt: null });
  });

  it('entretiens : dus sans ordre ouvert, là où la personne peut en proposer un', async () => {
    const { boss, near, far, site, classId } = await twoDepots();
    const manager = await product.colleague(boss, 'FLEET_MANAGER', site);
    const criteria = [{ kind: 'DAYS', interval: '30', notice: '5', tolerance: '3' }];
    const { planId } = await post<{ planId: string }>(boss.cookie, '/service-plans', { classId, assetId: null, replacesId: null, name: 'Vidange', work: 'Vidanger', systemCode: null, criteria });
    // Sans dernier entretien connu, rien n'est « dû » : une donnée manque, et cela se compte à part.
    expect(cardIn(await homeOf(manager.cookie), 'SERVICES')).toMatchObject({ waiting: 0, overdue: 0, unsure: 1, plans: 1, lines: [] });
    for (const id of [near, far]) await post(boss.cookie, `/assets/${id}/service-baselines`, { planId, doneOn: dayIn(-60), meters: [] });
    const duesOf = async (cookie: string) => serviceDuesResponse.parse(await get(cookie, '/service-dues?show=waiting'));
    expect(cardIn(await homeOf(manager.cookie), 'SERVICES')).toMatchObject({ waiting: 1, overdue: 1, unsure: 0, lines: [{ asset: { id: near }, state: 'OVERDUE' }] });
    expect((await duesOf(manager.cookie)).items.map(({ asset }) => asset.id)).toEqual([near]);
    expect((await duesOf(boss.cookie)).waiting).toBe(2);
    // Qui lit les échéances sans pouvoir proposer d'ordre n'a rien qui l'attend.
    const auditor = await product.colleague(boss, 'AUDITOR', site);
    expect(await duesOf(auditor.cookie)).toMatchObject({ waiting: 0, items: [], counts: { OVERDUE: 1 } });
    // Un ordre ouvert le traite : il ne se compte plus ici, il est dans les ordres.
    await post(manager.cookie, `/assets/${near}/work-orders`, { kind: 'PREVENTIVE', description: 'Vidange', defectIds: [], servicePlanIds: [planId] });
    expect(cardIn(await homeOf(manager.cookie), 'SERVICES').waiting).toBe(0);
    expect(cardIn(await homeOf(boss.cookie), 'SERVICES')).toMatchObject({ waiting: 1, lines: [{ asset: { id: far } }] });
    expect(cardIn(await homeOf(boss.cookie), 'ORDERS').approve).toBe(1);
  });

  it('saisies du terrain : seulement celles que la personne a le droit de trancher', async () => {
    const { boss, near, site } = await twoDepots();
    const chief = await product.colleague(boss, 'WORKSHOP_MANAGER', site);
    const technician = await product.colleague(boss, 'TECHNICIAN', site);
    const driver = await product.colleague(boss, 'OPERATOR', site);
    // La même panne par deux personnes : un double, que seul le tri tranche.
    await report(technician.cookie, near, { systemCode: 'BRAKES' });
    await report(driver.cookie, near, { systemCode: 'BRAKES' });
    // Un ordre avancé depuis un téléphone sur une version dépassée.
    const late = await order(chief.cookie, near);
    await move(chief.cookie, late, 'APPROVED');
    await move(chief.cookie, late, 'WAITING_PARTS');
    await post(technician.cookie, `/work-orders/${late}/status`, { to: 'IN_PROGRESS', reason: null, seen: { status: 'APPROVED', step: 1 } });
    const settleOf = async (cookie: string) => {
      const { conflicts, doubles } = toSettleResponse.parse(await get(cookie, '/to-settle'));
      return [...conflicts, ...doubles].filter(({ canSettle }) => canSettle).map(({ id }) => id).sort();
    };
    for (const [cookie, kinds] of [
      [chief.cookie, ['DOUBLE', 'WORK_ORDER_STATUS']],
      [technician.cookie, ['WORK_ORDER_STATUS']],
      [driver.cookie, []],
    ] as const) {
      const card = cardIn(await homeOf(cookie), 'SETTLE');
      expect(card.lines.map(({ kind }) => kind).sort()).toEqual(kinds);
      expect(card.toSettle).toBe(kinds.length);
      expect(card.lines.map(({ id }) => id).sort()).toEqual(await settleOf(cookie));
    }
  });
});

describe('isolation', () => {
  it('l’accueil et les registres d’un client ne montrent rien d’un autre', async () => {
    const victim = await twoDepots();
    const defectId = await report(victim.boss.cookie, victim.near, { severity: 'CRITICAL', immobilize: true, description: 'PANNE-VICTIME' });
    const workOrderId = await order(victim.boss.cookie, victim.near);
    const intruder = await twoDepots();
    for (const url of ['/home', '/work-orders', '/work-orders?show=approve', '/defects-to-triage', '/stopped-assets', '/decision-cases?show=decide', '/decision-follow-up?show=waiting', '/alerts?scope=waiting', '/service-dues?show=waiting']) {
      const { status, text } = await product.send('GET', url, { cookie: intruder.boss.cookie });
      expect(status, url).toBe(200);
      for (const secret of [defectId, workOrderId, victim.near, victim.nearCode, victim.site, 'PANNE-VICTIME']) expect(text, url).not.toContain(secret);
    }
    expect(cardIn(await homeOf(intruder.boss.cookie), 'ORDERS')).toMatchObject({ release: 0, approve: 0, work: 0, lines: [] });
    expect((await product.send('GET', '/home')).status).toBe(401);
  });

  it('un filtre inconnu se refuse', async () => {
    const { cookie } = await product.signUp();
    for (const url of ['/work-orders?show=tout', '/decision-cases?show=mine', '/decision-follow-up?show=x', '/service-dues?show=x', '/alerts?scope=x']) {
      expect((await product.send('GET', url, { cookie })).status, url).toBe(400);
    }
  });
});
