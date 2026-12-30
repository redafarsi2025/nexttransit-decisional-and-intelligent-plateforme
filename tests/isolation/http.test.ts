// L'API réelle, vue de l'extérieur : parcours, sessions, isolation, CSRF, limites et réponses sans fuite.
import { randomUUID } from 'node:crypto';
import {
  alertRulesResponse,
  decisionCaseResponse,
  errorResponse,
  invitationsResponse,
  membersResponse,
  meResponse,
  sessionRevokedHeader,
} from '@nexttransit/contracts';
import { settings } from '@nexttransit/settings';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { ErrorsFilter } from '../../apps/api/dist/errors.filter.js';
import { networkOf, quotas } from '../../apps/api/dist/limits.js';
import { openFlespi } from '../../apps/workers/dist/flespi.js';
import { runMailJob } from '../../apps/workers/dist/mail-job.js';
import { readPositions } from '../../apps/workers/dist/positions.js';
import { assignDevice, setPlatformMode, setTenantMode } from '../../tools/telemetry-settings.ts';
import { call, csv, fleetOf } from './fleet.ts';
import { fakeMessage, startFakeFlespi } from './flespi.ts';
import { pdfWith, startStorageOnly } from './files.ts';
import { eventually, newEmail, newNetwork, newSecret, startProduct, tokenIn, trustedRelay, webOrigin, type Product } from './product.ts';

let product: Product;
let fileServices: Awaited<ReturnType<typeof startStorageOnly>>;
/** Tout ce que l'API et le worker écrivent pendant les essais. */
const journal: string[] = [];

beforeAll(async () => {
  for (const method of ['log', 'info', 'warn', 'error'] as const) {
    vi.spyOn(console, method).mockImplementation((...parts: unknown[]) => {
      journal.push(parts.map(String).join(' '));
    });
  }
  // Nest écrit sans passer par la console.
  for (const output of [process.stdout, process.stderr]) {
    vi.spyOn(output, 'write').mockImplementation((chunk) => {
      journal.push(String(chunk));
      return true;
    });
  }
  fileServices = await startStorageOnly();
  product = await startProduct(undefined, fileServices.files);
});
afterAll(async () => {
  await (product as Product | undefined)?.stop();
  await (fileServices as typeof fileServices | undefined)?.stop();
  vi.restoreAllMocks();
});

const me = async (cookie: string) => meResponse.parse((await product.send('GET', '/me', { cookie })).json());
const members = async (cookie: string) =>
  membersResponse.parse((await product.send('GET', '/members', { cookie })).json());
const invitations = async (cookie: string) =>
  invitationsResponse.parse((await product.send('GET', '/invitations', { cookie })).json());
const errorOf = ({ status, json }: Awaited<ReturnType<Product['send']>>) =>
  `${String(status)} ${errorResponse.parse(json()).error}`;

/** Routes sans session, écrites ici une à une. Toute autre route doit répondre 401. */
const publicRoutes = [
  'GET /health',
  'POST /signup/request',
  'POST /signup/complete',
  'POST /recovery/request',
  'POST /recovery/complete',
  'POST /session/open',
  'POST /session/second-factor',
  'POST /invitations/accept',
];
const allRoutes = () =>
  product.routes.filter(({ method }) => method !== 'HEAD').map(({ method, url }) => `${method} ${url}`);
const split = (route: string) => route.split(' ') as [method: string, url: string];

describe('parcours', () => {
  it("de l'inscription au collègue invité, qui ne voit et ne fait que ce que son rôle permet", async () => {
    const admin = await product.signUp();
    const mine = await me(admin.cookie);
    expect(mine.tenants).toMatchObject([{ tenantName: 'Entreprise fictive', membershipStatus: 'ACTIVE' }]);
    expect(mine.active?.permissions).toContain('member.manage');

    const auditor = await product.colleague(admin, 'AUDITOR');
    const technician = await product.colleague(admin, 'TECHNICIAN');
    const theirs = await me(auditor.cookie);
    expect(theirs.active?.tenantId).toBe(mine.active?.tenantId);
    expect(theirs.active?.permissions).toContain('member.read');
    expect(theirs.active?.permissions).not.toContain('member.manage');

    const seen = await members(auditor.cookie);
    expect(seen.map(({ email, roles }) => [email, roles.map(({ role }) => role)]).sort()).toEqual(
      [
        [admin.email, ['TENANT_ADMIN']],
        [auditor.email, ['AUDITOR']],
        [technician.email, ['TECHNICIAN']],
      ].sort(),
    );
    const invite = { body: { email: newEmail(), role: 'AUDITOR', nodeId: null } };
    expect(errorOf(await product.send('POST', '/invitations', { cookie: auditor.cookie, ...invite }))).toBe(
      '403 access_denied',
    );
    for (const url of ['/members', '/invitations']) {
      expect(errorOf(await product.send('GET', url, { cookie: technician.cookie })), url).toBe('403 access_denied');
    }
  });

  it('un administrateur donne et retire un rôle, suspend un membre, annule une invitation', async () => {
    const admin = await product.signUp();
    const guest = await product.colleague(admin, 'TECHNICIAN');
    const { cookie } = admin;
    const find = async () => (await members(cookie)).find(({ email }) => email === guest.email);
    const url = `/members/${String((await find())?.id)}`;

    const validTo = new Date(Date.now() + 3_600_000).toISOString();
    const given = await product.send('POST', `${url}/roles`, {
      cookie,
      body: { role: 'AUDITOR', nodeId: null, validTo },
    });
    expect(given.status).toBe(201);
    const { assignmentId } = given.json() as { assignmentId: string };
    expect((await find())?.roles).toContainEqual(expect.objectContaining({ assignmentId, role: 'AUDITOR', validTo }));
    expect((await product.send('GET', '/members', { cookie: guest.cookie })).status).toBe(200);
    expect((await product.send('POST', `/role-assignments/${assignmentId}/end`, { cookie })).status).toBe(204);
    expect((await product.send('GET', '/members', { cookie: guest.cookie })).status).toBe(403);

    const suspend = { cookie, body: { status: 'SUSPENDED' } };
    expect((await product.send('POST', `${url}/status`, suspend)).status).toBe(204);
    expect((await me(guest.cookie)).active).toBeNull();
    expect(errorOf(await product.send('GET', '/members', { cookie: guest.cookie }))).toBe('403 no_active_tenant');

    const body = { email: newEmail(), role: 'AUDITOR', nodeId: null };
    const { invitationId } = (await product.send('POST', '/invitations', { cookie, body })).json() as {
      invitationId: string;
    };
    const token = tokenIn((await product.mailbox.take(body.email)).text);
    expect((await invitations(cookie)).map(({ id }) => id)).toEqual([invitationId]);
    expect((await product.send('POST', `/invitations/${invitationId}/cancel`, { cookie })).status).toBe(204);
    expect(await invitations(cookie)).toEqual([]);
    expect(errorOf(await product.send('POST', '/invitations/accept', { body: { token } }))).toBe('400 invalid_token');
  });

  it('une personne de deux clients choisit, et ne voit que le client choisi', async () => {
    const [first, second] = [await product.signUp(), await product.signUp()];
    const body = { email: second.email, role: 'AUDITOR', nodeId: null };
    await product.send('POST', '/invitations', { cookie: first.cookie, body });
    const token = tokenIn((await product.mailbox.take(second.email)).text);
    const accept = (cookie?: string) =>
      product.send('POST', '/invitations/accept', { body: { token }, ...(cookie !== undefined && { cookie }) });
    expect(errorOf(await accept())).toBe('409 login_required');
    expect(errorOf(await accept(first.cookie))).toBe('409 wrong_account');
    expect((await accept(second.cookie)).status).toBe(204);
    const tenantId = (await me(first.cookie)).active?.tenantId;
    expect((await members(second.cookie)).map(({ email }) => email)).toEqual([second.email]);
    const choose = { cookie: second.cookie, body: { tenantId } };
    expect((await product.send('POST', '/me/tenant', choose)).status).toBe(204);
    expect((await members(second.cookie)).map(({ email }) => email)).toContain(first.email);
    const cookie = await product.logIn(second.email, second.password);
    expect(await me(cookie)).toMatchObject({ active: null, tenants: [{}, {}] });
  });

  it('récupérer son mot de passe prévient la personne et ferme ses sessions', async () => {
    const person = await product.signUp();
    await product.send('POST', '/recovery/request', { body: { email: person.email, locale: 'en' } });
    const mail = await product.mailbox.take(person.email);
    expect(mail.subject).toBe('Choose a new NextTransit password');
    const body = { token: tokenIn(mail.text), password: newSecret() };
    expect((await product.send('POST', '/recovery/complete', { body })).status).toBe(204);
    expect((await product.mailbox.take(person.email)).subject).toBe('Votre mot de passe NextTransit a changé');
    const closed = await product.send('GET', '/me', { cookie: person.cookie });
    expect(errorOf(closed)).toBe('401 unauthenticated');
    // Fermée exprès : un téléphone efface ce qu'il avait lu.
    expect(closed.headers[sessionRevokedHeader]).toBe('1');
    expect(errorOf(await product.send('POST', '/recovery/complete', { body }))).toBe('400 invalid_token');
    await product.logIn(person.email, body.password);
  });

  it('changer son mot de passe ferme les autres sessions, se déconnecter partout les ferme toutes', async () => {
    const person = await product.signUp();
    const second = await product.logIn(person.email, person.password);
    const change = (current: string, next: string) =>
      product.send('POST', '/me/password', { cookie: person.cookie, body: { current, next } });
    const next = newSecret();
    expect(errorOf(await change(newSecret(), next))).toBe('403 invalid_credentials');
    expect((await change(person.password, next)).status).toBe(204);
    expect((await product.mailbox.take(person.email)).subject).toBe('Votre mot de passe NextTransit a changé');
    const status = async (cookie: string) => (await product.send('GET', '/me', { cookie })).status;
    expect([await status(person.cookie), await status(second)]).toEqual([200, 401]);

    const [third, fourth] = [await product.logIn(person.email, next), await product.logIn(person.email, next)];
    const closed = await product.send('POST', '/session/close', { cookie: third });
    expect(closed.headers['set-cookie']).toMatch(/^__Host-nexttransit=; .*Max-Age=0/);
    expect([await status(third), await status(fourth)]).toEqual([401, 200]);
    expect((await product.send('POST', '/session/close-all', { cookie: fourth })).status).toBe(204);
    expect([await status(person.cookie), await status(fourth)]).toEqual([401, 401]);
  });
});

describe('toutes les routes', () => {
  it('une route sans session est une route de la liste publique', () => {
    expect(allRoutes().length).toBeGreaterThan(publicRoutes.length);
    expect(allRoutes()).toEqual(expect.arrayContaining(publicRoutes));
  });

  it('sans session, ou avec un cookie inventé, toute autre route répond 401', async () => {
    const cookies = [undefined, '__Host-nexttransit=', `__Host-nexttransit=${'A'.repeat(43)}`];
    for (const { method, url } of product.routes) {
      if (publicRoutes.includes(`${method.replace('HEAD', 'GET')} ${url}`)) continue;
      for (const cookie of cookies) {
        const sent = cookie === undefined ? {} : { cookie };
        const { status } = await product.send(method, url.replace(':id', randomUUID()), sent);
        expect(status, `${method} ${url}`).toBe(401);
      }
    }
  });

  it("la session d'un autre client n'atteint rien, route par route", async () => {
    const [victim, intruder] = [await product.signUp(), await product.signUp()];
    const guest = await product.colleague(victim, 'TECHNICIAN');
    const email = newEmail();
    const invited = { cookie: victim.cookie, body: { email, role: 'AUDITOR', nodeId: null } };
    const { invitationId } = (await product.send('POST', '/invitations', invited)).json() as { invitationId: string };
    const before = [await members(victim.cookie), await invitations(victim.cookie)];
    const target = before[0]?.find((member) => member.email === guest.email);
    const { id, roles } = target as { id: string; roles: { assignmentId: string }[] };
    const tenantId = (await me(victim.cookie)).active?.tenantId;
    // Un parc chez chacun : l'intrus a ses propres droits d'administrateur, sur son client seulement.
    const fleet = await fleetOf(product, victim.cookie);
    const { site: intruderNode, assetId: intruderAsset, internalCode: intruderCode } = await fleetOf(product, intruder.cookie);
    // Activé et immobilisé : il compte dans la disponibilité de la victime, jamais dans celle de l'intrus.
    await call(product, victim.cookie, 'POST', `/assets/${fleet.assetId}/activate`);
    const { defectId, downtimeId } = await call<{ defectId: string; downtimeId: string }>(
      product,
      victim.cookie,
      'POST',
      `/assets/${fleet.assetId}/defects`,
      { severity: 'CRITICAL', description: 'Frein qui grince', observedAt: '2026-12-02T08:00', immobilize: true },
    );
    // Un ordre en cours chez la victime : l'intrus tente chaque geste avec son identifiant.
    const { workOrderId } = await call<{ workOrderId: string }>(product, victim.cookie, 'POST', `/assets/${fleet.assetId}/work-orders`, {
      kind: 'CORRECTIVE',
      description: 'Changer les plaquettes',
      defectIds: [],
    });
    await call(product, victim.cookie, 'POST', `/work-orders/${workOrderId}/status`, { to: 'APPROVED', reason: null });
    await call(product, victim.cookie, 'POST', `/work-orders/${workOrderId}/status`, { to: 'IN_PROGRESS', reason: null });
    // Un téléphone sans réseau, chez la victime : une même panne signalée deux fois, un ordre changé sur une version
    // dépassée, et une photo à demi envoyée.
    await call(product, guest.cookie, 'POST', `/assets/${fleet.assetId}/defects`, {
      severity: 'HIGH',
      description: 'Frein qui grince aussi',
      observedAt: '2026-12-02T09:00',
      immobilize: false,
    });
    await call(product, guest.cookie, 'POST', `/work-orders/${workOrderId}/status`, {
      to: 'WAITING_PARTS',
      reason: null,
      seen: { status: 'APPROVED', step: 1 },
    });
    const pending = await call<{ conflicts: { id: string }[]; doubles: { id: string }[] }>(product, victim.cookie, 'GET', '/to-settle');
    expect([pending.conflicts.length, pending.doubles.length]).toEqual([1, 1]);
    const uploadId = randomUUID();
    const half = { startsAt: 0, content: Buffer.from('moitié de photo').toString('base64') };
    await call(product, victim.cookie, 'POST', `/uploads/${uploadId}/parts`, half);
    // Un dossier ouvert chez la victime, sur l'anomalie triée.
    await call(product, victim.cookie, 'POST', `/defects/${defectId}/triage`, { severity: 'CRITICAL', reason: null });
    const { caseId } = await call<{ caseId: string }>(product, victim.cookie, 'POST', `/assets/${fleet.assetId}/decision-cases`, {
      defectId,
      question: 'Le camion peut-il repartir ?',
      dueAt: '2099-12-31T08:00',
    });
    await call(product, victim.cookie, 'POST', `/decision-cases/${caseId}/options`, {
      kind: 'INSPECT',
      summary: 'Mesurer les plaquettes',
      consequences: 'Une heure d’arrêt',
      estimatedCost: null,
      estimatedDelayHours: 1,
    });
    const opened = await call<{ options: { id: string }[] }>(product, victim.cookie, 'GET', `/decision-cases/${caseId}`);
    const optionId = opened.options[0]?.id ?? '';
    // Une dépense de la victime, sur un poste à elle.
    const { categoryIds } = await call<{ categoryIds: string[] }>(product, victim.cookie, 'POST', '/expense-categories', {
      categories: [{ nature: 'FUEL', name: 'Gasoil' }],
    });
    const categoryId = categoryIds[0] ?? '';
    const expense = {
      spentOn: '2026-12-02',
      categoryId,
      amount: '1500.5',
      currency: null,
      assetCode: fleet.internalCode,
      nodeId: null,
      contractCode: null,
      litres: null,
      fullTank: null,
      quantity: null,
      kmValue: null,
      hoursValue: null,
      supplier: null,
      invoiceNumber: null,
      periodic: null,
      acceptedIssues: [],
    };
    const { expenseId } = await call<{ expenseId: string }>(product, victim.cookie, 'POST', '/expenses', expense);
    // Un réglage de carburant de la victime, sans référence : son équipement peut n'avoir que des heures.
    const fuelSetting = { validFrom: '2026-12-01', tankLitres: '412.75', reference: null, marginPercent: null, limitLitres: null };
    await call(product, victim.cookie, 'POST', `/fuel/${fleet.assetId}/settings`, fuelSetting);
    // Les documents de la victime, un transfert en route, une équipe et une personne nommée sous une formalité fictive.
    const { typeId } = await call<{ typeId: string }>(product, victim.cookie, 'POST', '/document-types', {
      nature: 'INSURANCE',
      name: 'DOCUMENT-VICTIME',
      noticeDays: 17,
    });
    const requirement = { classId: fleet.classId, typeId, required: true };
    await call(product, victim.cookie, 'POST', '/document-requirements', requirement);
    const paper = { typeId, reference: 'POLICE-VICTIME', issuer: null, validFrom: null, expiresOn: '2027-01-01', withoutExpiry: false };
    const { documentId } = await call<{ documentId: string }>(product, victim.cookie, 'POST', `/assets/${fleet.assetId}/documents`, paper);
    const team = { parentId: fleet.site, code: 'EQUIPE-VICTIME', name: 'Équipe de la victime' };
    const { nodeId: teamId } = await call<{ nodeId: string }>(product, victim.cookie, 'POST', '/organization/teams', team);
    await call(product, victim.cookie, 'POST', '/people-policy', { allowed: true, legalReference: 'FORMALITE-VICTIME' });
    const person = { name: 'PERSONNE-VICTIME', kind: 'DRIVER', employer: null };
    const { personId } = await call<{ personId: string }>(product, victim.cookie, 'POST', '/people', person);
    const assignment = { holder: { kind: 'PERSON', id: personId }, startsAt: '2026-12-02T08:00', endsAt: null };
    const { assignmentId: custodyId } = await call<{ assignmentId: string }>(product, victim.cookie, 'POST', `/assets/${fleet.assetId}/assignments`, assignment);
    const { nodeId: secondSite } = await call<{ nodeId: string }>(product, victim.cookie, 'POST', '/organization/sites', {
      parentId: fleet.entity.nodeId,
      code: 'SITE-VICTIME',
      name: 'Second site de la victime',
    });
    const departure = { toSiteId: secondSite, departedAt: '2026-12-03T08:00', reason: 'MOTIF-VICTIME' };
    const { movementId } = await call<{ movementId: string }>(product, victim.cookie, 'POST', `/assets/${fleet.assetId}/movements`, departure);
    // Un site de la victime placé sur la carte.
    await call(product, victim.cookie, 'POST', `/map/sites/${fleet.site}/position`, { position: { latitude: 35.123457, longitude: 1.765432 } });
    // Un boîtier GPS de la victime, posé sur son équipement, avec une position reçue d'un faux Flespi. L'intrus reçoit aussi.
    const ident = 'BOITIER-VICTIME';
    const exploitant = { by: 'Exploitant fictif', reason: 'Essai automatique' };
    const owner = await product.database.connect();
    await setPlatformMode(owner, 'TEST_ONLY', exploitant);
    const intruderTenant = String((await me(intruder.cookie)).active?.tenantId);
    for (const tenant of [String(tenantId), intruderTenant])
      await setTenantMode(owner, tenant, { ...exploitant, fictitious: true, mode: 'TEST_ONLY' });
    const deviceId = await assignDevice(owner, String(tenantId), ident, exploitant);
    const today = new Date(Date.now() + 3_600_000).toISOString().slice(0, 16);
    const mounted = { assetCode: fleet.internalCode, from: today };
    const { mappingId } = await call<{ mappingId: string }>(product, victim.cookie, 'POST', `/devices/${deviceId}/mappings`, mounted);
    const source = await startFakeFlespi('JetonFictifPourLesEssais');
    source.device(ident).messages.push(fakeMessage(ident, new Date(), { latitude: 35.654321, longitude: 1.234567 }));
    const flespi = openFlespi({ url: source.url, token: source.token });
    if (!flespi) throw new Error('Flespi non ouvert');
    await readPositions(product.services.jobs, flespi, null, { catchUp: false });
    await source.stop();
    const trackUrl = `/positions/assets/${fleet.assetId}/track?day=${today.slice(0, 10)}`;
    // Un client de la victime et son contrat, avec un dossier de décision ouvert.
    const party = { code: 'CL-VICTIME', name: 'Client de la victime', customer: true, supplier: false, legalNature: null };
    const { thirdPartyId: partyId } = await call<{ thirdPartyId: string }>(product, victim.cookie, 'POST', '/third-parties', party);
    const contract = {
      code: 'CT-VICTIME',
      kind: 'CONTRACT',
      title: 'Contrat de la victime',
      nodeId: fleet.site,
      party: { side: 'CUSTOMER', code: 'CL-VICTIME' },
      startsOn: null,
      endsOn: null,
      agreedAmount: null,
      currency: null,
      signedOn: null,
      documentRef: null,
    };
    const { contractId } = await call<{ contractId: string }>(product, victim.cookie, 'POST', '/contracts', contract);
    const { caseId: contractCaseId } = await call<{ caseId: string }>(
      product,
      victim.cookie,
      'POST',
      `/contracts/${contractId}/decision-cases`,
      { question: 'Faut-il le reconduire ?', dueAt: '2099-12-31T08:00' },
    );
    await call(product, victim.cookie, 'POST', '/expenses', {
      ...expense,
      contractCode: 'CODE-SANS-FICHE',
      amount: '12',
      acceptedIssues: ['UNKNOWN_CONTRACT'],
    });
    const december = '?from=2026-12-01&to=2026-12-31';
    // Le coût d'une journée d'arrêt de la victime, pour sa classe et pour son actif.
    const dailyCost = { cost: { amount: '15000.5', currency: 'DZD' }, validFrom: '2026-01-01' };
    const classRate = { ...dailyCost, classId: fleet.classId, assetCode: null };
    const assetRate = { ...dailyCost, classId: null, assetCode: fleet.internalCode };
    for (const rate of [classRate, assetRate]) await call(product, victim.cookie, 'POST', '/downtime-rates', rate);
    // Un indicateur de la victime : un responsable, puis un chiffre figé dans son dossier de contrat.
    const responsible = { target: '96.5', responsibleId: id };
    await call(product, victim.cookie, 'POST', '/indicators/FL-01/settings', responsible);
    const evidence = { kind: 'INDICATOR', code: 'DP-01', from: '2026-12-01', to: '2026-12-03', currency: null, meter: null };
    await call(product, victim.cookie, 'POST', `/decision-cases/${contractCaseId}/evidence`, evidence);
    const cited = await call<{ evidence: { resultId?: string }[] }>(product, victim.cookie, 'GET', `/decision-cases/${contractCaseId}`);
    const resultId = cited.evidence.flatMap(({ resultId: one }) => one ?? [])[0] ?? '';
    expect(resultId).not.toBe('');
    // Des alertes chez la victime : ses délais, une règle réglée, un constat sur son actif et le dossier qu'il ouvre.
    const policy = { criticalHours: 4, highDays: 2, mediumDays: 5, restDays: [5, 6], criticalBudget: 5 };
    await call(product, victim.cookie, 'POST', '/alert-policy', policy);
    const setting = { mode: 'ACTIVE', severity: 'MEDIUM', waitDays: 0, responsibleId: id, escalationId: null, parameters: {} };
    await call(product, victim.cookie, 'POST', '/alert-rules/CN-END-01/settings', setting);
    const observation = {
      subject: { kind: 'ASSET', id: fleet.assetId },
      domain: 'EQUIPMENT',
      severity: 'HIGH',
      statement: 'CONSTAT-VICTIME',
      observedOn: '2026-12-02',
    };
    const { alertId } = await call<{ alertId: string }>(product, victim.cookie, 'POST', '/alerts', observation);
    const caseOnAlert = { question: 'Que faire ?', dueAt: '2099-12-31T08:00', related: [], causes: ['Cause possible'], options: [] };
    const { caseId: alertCaseId, indicators } = await call<{ caseId: string; indicators: { code: string }[] }>(
      product,
      victim.cookie,
      'POST',
      `/alerts/${alertId}/case`,
      caseOnAlert,
    );
    expect(indicators.map(({ code }) => code)).toEqual(['FL-02', 'FL-20', 'FL-08']);
    // Une décision de la victime, avec son action, sa référence et ses plafonds.
    const { alertId: decidedAlert } = await call<{ alertId: string }>(product, victim.cookie, 'POST', '/alerts', observation);
    const free = { consequences: 'Suite', estimatedCost: null, estimatedDelayHours: null };
    const { caseId: decidedCase } = await call<{ caseId: string }>(product, victim.cookie, 'POST', `/alerts/${decidedAlert}/case`, {
      ...caseOnAlert,
      options: [{ ...free, kind: 'INSPECT', summary: 'Regarder' }, { ...free, kind: 'DO_NOTHING', summary: 'Laisser' }],
    });
    const submission = { to: 'PREPARED', reason: null, reliability: 'LOW', strength: 'WEAK', strengthReason: 'Un seul constat' };
    await call(product, victim.cookie, 'POST', `/decision-cases/${decidedCase}/status`, submission);
    const limits = ['TENANT_ADMIN', 'EXECUTIVE', 'FLEET_MANAGER'].map((role) => ({ role, amount: null }));
    await call(product, victim.cookie, 'POST', '/approval-limits', { limits });
    const toDecide = await call<{ version: number; options: { id: string }[]; owners: { membershipId: string }[] }>(product, victim.cookie, 'GET', `/decision-cases/${decidedCase}`);
    const plan = { summary: 'ACTION-VICTIME', ownerId: toDecide.owners[0]?.membershipId ?? '', dueOn: '2099-12-30' };
    await call(product, victim.cookie, 'POST', `/decision-cases/${decidedCase}/decision`, {
      kind: 'CHOICE',
      caseVersion: toDecide.version,
      optionId: toDecide.options[0]?.id,
      reason: 'Motif',
      expectedEffect: 'Effet',
      reviewOn: '2099-12-31',
      exceptionReason: 'Seule au bureau',
      baseline: { kind: 'STATEMENT', statement: 'Départ' },
      confounders: null,
      action: plan,
    });
    const followed = await call<{ followUp: { actions: { id: string }[] } }>(product, victim.cookie, 'GET', `/decision-cases/${decidedCase}`);
    // Les valeurs proposées par la plateforme arrivent avec les deux réponses complètes.
    expect(decisionCaseResponse.parse(await call(product, victim.cookie, 'GET', `/decision-cases/${decidedCase}`)).suggestedReviewDays).toEqual(settings.proposals.decisionReviewDays);
    const actionId = followed.followUp.actions[0]?.id ?? '';
    // Un plan d'entretien de la victime pour sa classe, son réglage du calcul et le dernier entretien déclaré.
    const criteria = [{ kind: 'DAYS', interval: '180', notice: '10', tolerance: '5' }];
    const servicePlan = { name: 'PLAN-VICTIME', work: 'Vidange de la victime', systemCode: null, criteria };
    const planTarget = { classId: fleet.classId, assetId: null, replacesId: null };
    const { planId } = await call<{ planId: string }>(product, victim.cookie, 'POST', '/service-plans', { ...planTarget, ...servicePlan });
    await call(product, victim.cookie, 'POST', '/service-settings', { usageDays: 45 });
    const lastService = { planId, doneOn: '2026-12-01', meters: [] };
    await call(product, victim.cookie, 'POST', `/assets/${fleet.assetId}/service-baselines`, lastService);
    // Un point de mesure de la victime, sa limite, et une mesure prise sur son actif.
    const pointText = { name: 'POINT-VICTIME', position: 'Avant', method: 'Pied à coulisse de la victime', conditions: null };
    const noLimits = { lowLimit: null, lowWarning: null, highWarning: null, highLimit: null, readingError: null, validityDays: null };
    const measurementPoint = { ...pointText, systemCode: null, unitCode: 'MILLIMETRE', ...noLimits };
    const { pointId } = await call<{ pointId: string }>(product, victim.cookie, 'POST', '/measurement-points', {
      classId: fleet.classId,
      ...measurementPoint,
      lowLimit: '3',
    });
    const inspection = { inspectedAt: '2026-12-02T08:00', note: 'NOTE-INSPECTION-VICTIME', readings: [] };
    const inspected = await call<{ inspectionId: string; measurements: { id: string }[] }>(product, victim.cookie, 'POST', `/assets/${fleet.assetId}/inspections`, {
      ...inspection,
      measurements: [{ pointId, value: '2.5' }],
    });
    const measurementId = inspected.measurements[0]?.id ?? '';
    // Un fichier de la victime sur chacun de ses enregistrements.
    const proven = {
      EXPENSE: expenseId,
      CONTRACT: contractId,
      ASSET_DOCUMENT: documentId,
      DEFECT: defectId,
      WORK_ORDER: workOrderId,
      INSPECTION: inspected.inspectionId,
      CASE: contractCaseId,
    };
    const fileFor = (target: string, targetId: string) => ({
      target,
      targetId,
      nature: 'OTHER',
      fileName: 'FICHIER-VICTIME.pdf',
      content: pdfWith().toString('base64'),
    });
    const attachmentIds: string[] = [];
    for (const [target, targetId] of Object.entries(proven)) {
      const { attachmentId } = await call<{ attachmentId: string }>(product, victim.cookie, 'POST', '/attachments', fileFor(target, targetId));
      attachmentIds.push(attachmentId);
    }
    const victimLinks = await Promise.all(
      attachmentIds.map((one) => call<{ path: string }>(product, victim.cookie, 'POST', `/attachments/${one}/link`)),
    );
    const fleetBefore = async () => [
      ...(await Promise.all(
        Object.entries(proven).map(([target, targetId]) => call(product, victim.cookie, 'GET', `/attachments?target=${target}&targetId=${targetId}`)),
      )),
      await call(product, victim.cookie, 'GET', '/measurement-points'),
      await call(product, victim.cookie, 'GET', '/measurements-to-watch'),
      await call(product, victim.cookie, 'GET', `/assets/${fleet.assetId}/inspections`),
      await call(product, victim.cookie, 'GET', `/decision-cases/${decidedCase}`),
      await call(product, victim.cookie, 'GET', '/decision-follow-up'),
      await call(product, victim.cookie, 'GET', '/work-orders'),
      await call(product, victim.cookie, 'GET', '/defects-to-handle'),
      await call(product, victim.cookie, 'GET', '/stopped-assets'),
      await call(product, victim.cookie, 'GET', '/approval-limits'),
      await call(product, victim.cookie, 'GET', '/service-plans'),
      await call(product, victim.cookie, 'GET', '/service-dues'),
      await call(product, victim.cookie, 'GET', `/assets/${fleet.assetId}/service-dues`),
      await call(product, victim.cookie, 'GET', '/alerts'),
      await call(product, victim.cookie, 'GET', `/alerts/${alertId}`),
      await call(product, victim.cookie, 'GET', '/exceptions'),
      await call(product, victim.cookie, 'GET', '/alert-rules'),
      await call(product, victim.cookie, 'GET', `/decision-cases/${alertCaseId}`),
      await call(product, victim.cookie, 'GET', '/indicators'),
      await call(product, victim.cookie, 'GET', `/indicator-results/${resultId}`),
      await call(product, victim.cookie, 'GET', `/decision-cases/${contractCaseId}`),
      await call(product, victim.cookie, 'GET', '/third-parties'),
      await call(product, victim.cookie, 'GET', `/third-parties/${partyId}`),
      await call(product, victim.cookie, 'GET', '/contracts'),
      await call(product, victim.cookie, 'GET', `/contracts/${contractId}`),
      await call(product, victim.cookie, 'GET', `/contracts/${contractId}/decision-cases`),
      await call(product, victim.cookie, 'GET', '/unregistered-contract-codes'),
      await call(product, victim.cookie, 'GET', '/downtime-rates'),
      await call(product, victim.cookie, 'GET', '/expense-categories'),
      await call(product, victim.cookie, 'GET', '/expense-settings'),
      await call(product, victim.cookie, 'GET', '/expenses'),
      await call(product, victim.cookie, 'GET', `/expense-summary${december}`),
      await call(product, victim.cookie, 'GET', `/fuel${december}`),
      await call(product, victim.cookie, 'GET', `/fuel/${fleet.assetId}${december}`),
      await call(product, victim.cookie, 'GET', '/documents'),
      await call(product, victim.cookie, 'GET', '/document-types'),
      await call(product, victim.cookie, 'GET', `/assets/${fleet.assetId}/documents`),
      await call(product, victim.cookie, 'GET', '/custody'),
      await call(product, victim.cookie, 'GET', '/map'),
      await call(product, victim.cookie, 'GET', `/map/sites/${fleet.site}`),
      // Sans l'heure du serveur, seule à changer d'une lecture à l'autre.
      ...(await Promise.all(['/positions', '/devices'].map((url) => call<Record<string, unknown>>(product, victim.cookie, 'GET', url)))).map((one) => ({ ...one, now: null })),
      await call(product, victim.cookie, 'GET', trackUrl),
      await call(product, victim.cookie, 'GET', `/assets/${fleet.assetId}/custody?at=2026-12-04T08:00`),
      await call(product, victim.cookie, 'GET', '/people'),
      await call(product, victim.cookie, 'GET', '/assets'),
      await call(product, victim.cookie, 'GET', `/assets/${fleet.assetId}/readings`),
      await call(product, victim.cookie, 'GET', `/assets/${fleet.assetId}/defects`),
      await call(product, victim.cookie, 'GET', `/assets/${fleet.assetId}/downtimes`),
      await call(product, victim.cookie, 'GET', `/assets/${fleet.assetId}/work-orders`),
      await call(product, victim.cookie, 'GET', `/work-orders/${workOrderId}`),
      await call(product, victim.cookie, 'GET', '/decision-cases'),
      await call(product, victim.cookie, 'GET', `/assets/${fleet.assetId}/decision-cases`),
      await call(product, victim.cookie, 'GET', `/decision-cases/${caseId}`),
      await call(product, victim.cookie, 'GET', '/asset-classes'),
      await call(product, victim.cookie, 'GET', '/places?for=asset.read'),
      await call(product, victim.cookie, 'GET', '/import/sources'),
      await call(product, victim.cookie, 'GET', '/import/batches'),
      await call(product, victim.cookie, 'GET', `/import/batches/${fleet.batchId}/records`),
    ];
    const fleetState = await fleetBefore();
    const { entity, ...ids } = fleet;
    const secrets = [
      victim.email,
      guest.email,
      email,
      id,
      invitationId,
      tenantId,
      defectId,
      downtimeId,
      workOrderId,
      caseId,
      optionId,
      categoryId,
      expenseId,
      partyId,
      contractId,
      contractCaseId,
      resultId,
      alertId,
      alertCaseId,
      planId,
      pointId,
      measurementId,
      typeId,
      documentId,
      teamId,
      personId,
      custodyId,
      secondSite,
      movementId,
      ...attachmentIds,
      'FICHIER-VICTIME',
      'DOCUMENT-VICTIME',
      'POLICE-VICTIME',
      'EQUIPE-VICTIME',
      'PERSONNE-VICTIME',
      'FORMALITE-VICTIME',
      'SITE-VICTIME',
      '35.123457',
      deviceId,
      mappingId,
      ident,
      '35.654321',
      'MOTIF-VICTIME',
      'POINT-VICTIME',
      'NOTE-INSPECTION-VICTIME',
      'PLAN-VICTIME',
      'CONSTAT-VICTIME',
      '96.5',
      'ACTION-VICTIME',
      'CL-VICTIME',
      'CT-VICTIME',
      'CODE-SANS-FICHE',
      ...Object.values(entity),
      ...Object.values(ids),
    ];
    const refused = '403 access_denied';
    const own = async (url: string) => {
      const { status, text } = await product.send('GET', url, { cookie: intruder.cookie });
      expect(status).toBe(200);
      for (const secret of secrets) expect(text, url).not.toContain(secret);
    };
    const attempt = async (url: string, body: unknown = {}) => {
      expect(errorOf(await product.send('POST', url, { cookie: intruder.cookie, body })), url).toBe(refused);
    };
    const peek = async (url: string) => {
      expect(errorOf(await product.send('GET', url, { cookie: intruder.cookie })), url).toBe(refused);
    };
    const reading = { kind: 'KM', value: '2000', readAt: '2026-12-10T08:00' };
    const mapping = { fields: { asset_code: 'actif', read_at: 'date', km_value: 'km' }, dateOrder: 'DMY', decimalSeparator: ',' };
    const nothingToReach = () => Promise.resolve();
    const languageOf = async (url: string) => {
      const forged = await product.send('POST', url, { cookie: intruder.cookie, body: { locale: 'ar', tenantId } });
      expect(errorOf(forged), url).toBe('400 invalid_request');
      expect((await product.send('POST', url, { cookie: intruder.cookie, body: { locale: 'ar' } })).status).toBe(204);
      expect((await me(victim.cookie)).active).toMatchObject({ locale: 'fr', defaultLocale: 'fr' });
      expect((await me(guest.cookie)).active).toMatchObject({ locale: 'fr', personalLocale: null });
    };
    const attacks: Record<string, () => Promise<void>> = {
      'GET /me': () => own('/me'),
      'GET /home': () => own('/home'),
      'GET /work-orders': () => own('/work-orders'),
      'GET /defects-to-handle': () => own('/defects-to-handle'),
      'GET /stopped-assets': () => own('/stopped-assets'),
      'GET /members': () => own('/members'),
      'GET /invitations': () => own('/invitations'),
      'POST /me/tenant': () => attempt('/me/tenant', { tenantId }),
      'POST /members/:id/status': () => attempt(`/members/${id}/status`, { status: 'REVOKED' }),
      'POST /members/:id/roles': () =>
        attempt(`/members/${id}/roles`, { role: 'TENANT_ADMIN', nodeId: null, validTo: null }),
      'POST /role-assignments/:id/end': () => attempt(`/role-assignments/${String(roles[0]?.assignmentId)}/end`),
      'POST /invitations/:id/cancel': () => attempt(`/invitations/${invitationId}/cancel`),
      // La langue se règle chez le client de la session : un client écrit dans le corps est refusé.
      'POST /me/locale': () => languageOf('/me/locale'),
      'POST /tenant/default-locale': () => languageOf('/tenant/default-locale'),
      'GET /places': () => own('/places?for=asset.read'),
      'GET /asset-classes': () => own('/asset-classes'),
      'GET /assets': () => own('/assets'),
      // Commune à tous les clients : elle ne contient rien de la victime.
      'GET /asset-systems': () => own('/asset-systems'),
      'GET /availability': () => own('/availability?from=2026-01-01&to=2099-12-31'),
      'GET /downtime-costs': () => own('/downtime-costs?from=2026-01-01&to=2099-12-31'),
      'GET /downtime-rates': () => own('/downtime-rates'),
      'POST /downtime-rates': async () => {
        await attempt('/downtime-rates', classRate);
        // Le code d'un actif de la victime est inconnu chez l'intrus, comme un code qui n'existe pas.
        const blind = await product.send('POST', '/downtime-rates', { cookie: intruder.cookie, body: assetRate });
        expect(blind.text).toContain('maintenance.asset_unknown');
      },
      'GET /assets/:id': () => peek(`/assets/${fleet.assetId}`),
      'GET /assets/:id/readings': () => peek(`/assets/${fleet.assetId}/readings`),
      'GET /import/sources': () => own('/import/sources'),
      'GET /import/batches': () => own('/import/batches'),
      'GET /import/batches/:id': () => peek(`/import/batches/${fleet.batchId}`),
      'GET /import/batches/:id/records': () => peek(`/import/batches/${fleet.batchId}/records`),
      'POST /organization/sites': () =>
        attempt('/organization/sites', { parentId: fleet.entity.nodeId, code: 'INTRUS', name: 'Intrus' }),
      'POST /asset-classes/:id/daily-maximum': () =>
        attempt(`/asset-classes/${fleet.classId}/daily-maximum`, { kind: 'KM', maxDailyUsage: '1' }),
      'POST /assets': () =>
        attempt('/assets', {
          siteNodeId: fleet.site,
          classId: fleet.classId,
          internalCode: 'INTRUS',
          identifiers: { REGISTRATION: null, CHASSIS: null, SERIAL_NUMBER: null },
          make: null,
          model: null,
          modelYear: null,
          commissionedOn: null,
          readings: [],
        }),
      'POST /assets/:id/activate': () => attempt(`/assets/${fleet.assetId}/activate`),
      'POST /assets/:id/readings': () => attempt(`/assets/${fleet.assetId}/readings`, reading),
      'POST /assets/:id/retire': () => attempt(`/assets/${fleet.assetId}/retire`, { exitedOn: null }),
      'GET /expense-categories': () => own('/expense-categories'),
      'GET /expense-settings': () => own('/expense-settings'),
      'GET /expenses': async () => {
        for (const filter of ['', `?asset=${fleet.assetId}`, `?category=${categoryId}`, `?node=${fleet.site}`, `?after=${expenseId}`]) {
          const { status, text } = await product.send('GET', `/expenses${filter}`, { cookie: intruder.cookie });
          expect([status, JSON.parse(text)], filter).toEqual([200, { items: [], truncated: false, totals: [], cancelledCount: 0 }]);
        }
      },
      'GET /expense-summary': () => own(`/expense-summary${december}`),
      'GET /fuel': () => own(`/fuel${december}`),
      'GET /fuel/:assetId': () => peek(`/fuel/${fleet.assetId}${december}`),
      'POST /fuel/:assetId/settings': () => attempt(`/fuel/${fleet.assetId}/settings`, fuelSetting),
      'GET /documents': () => own('/documents'),
      'GET /document-types': () => own('/document-types'),
      'POST /document-types': nothingToReach,
      'POST /document-types/:id/notice': () => attempt(`/document-types/${typeId}/notice`, { noticeDays: 1 }),
      'POST /document-types/:id/closure': () => attempt(`/document-types/${typeId}/closure`),
      'POST /document-requirements': () => attempt('/document-requirements', { ...requirement, required: false }),
      'GET /assets/:id/documents': () => peek(`/assets/${fleet.assetId}/documents`),
      'POST /assets/:id/documents': () => attempt(`/assets/${fleet.assetId}/documents`, paper),
      'POST /documents/:id/withdrawal': () => attempt(`/documents/${documentId}/withdrawal`, { reason: 'Intrus' }),
      'GET /attachments': async () => {
        for (const [target, targetId] of Object.entries(proven)) await peek(`/attachments?target=${target}&targetId=${targetId}`);
      },
      'POST /attachments': async () => {
        for (const [target, targetId] of Object.entries(proven)) await attempt('/attachments', fileFor(target, targetId));
      },
      'POST /attachments/:id/link': async () => {
        for (const one of attachmentIds) await attempt(`/attachments/${one}/link`);
      },
      // Même avec l'adresse signée, encore valable, que la victime vient de recevoir.
      'GET /attachments/:id/content': async () => {
        for (const { path } of victimLinks) {
          await peek(path);
          expect((await product.send('GET', path, { cookie: victim.cookie })).status).toBe(200);
        }
      },
      'POST /attachments/:id/withdrawal': async () => {
        for (const one of attachmentIds) await attempt(`/attachments/${one}/withdrawal`, { reason: 'Intrus' });
      },
      'GET /custody': () => own('/custody'),
      'GET /map': () => own('/map'),
      'GET /map/sites/:id': () => peek(`/map/sites/${fleet.site}`),
      'POST /map/sites/:id/position': async () => {
        await attempt(`/map/sites/${fleet.site}/position`, { position: { latitude: 30, longitude: 3 } });
        await attempt(`/map/sites/${fleet.site}/position`, { position: null });
      },
      'GET /positions': () => own('/positions'),
      'GET /positions/assets/:id/track': () => peek(trackUrl),
      'GET /devices': () => own('/devices'),
      'POST /devices/:id/mappings': () => attempt(`/devices/${deviceId}/mappings`, { assetCode: intruderCode, from: today }),
      'POST /device-mappings/:id/end': async () => {
        await attempt(`/device-mappings/${mappingId}/end`, { at: today });
        await attempt(`/device-mappings/${mappingId}/end`, { at: null });
      },
      // Le fond de carte est le même pour tous ; ces essais n'en ont pas.
      'GET /map/tiles/:version/:zoom/:column/:row': async () => {
        expect(errorOf(await product.send('GET', '/map/tiles/aucune/0/0/0', { cookie: intruder.cookie }))).toBe('404 not_found');
      },
      'GET /assets/:id/custody': () => peek(`/assets/${fleet.assetId}/custody`),
      'POST /assets/:id/movements': async () => {
        await attempt(`/assets/${fleet.assetId}/movements`, departure);
        // Depuis son propre équipement, il n'atteint pas non plus un site de la victime.
        await attempt(`/assets/${intruderAsset}/movements`, departure);
      },
      'POST /movements/:id/arrival': () => attempt(`/movements/${movementId}/arrival`, { arrivedAt: '2026-12-04T08:00' }),
      'POST /movements/:id/cancellation': () => attempt(`/movements/${movementId}/cancellation`, { reason: 'Intrus' }),
      'POST /assets/:id/assignments': async () => {
        await attempt(`/assets/${fleet.assetId}/assignments`, assignment);
        await attempt(`/assets/${intruderAsset}/assignments`, assignment);
        await attempt(`/assets/${intruderAsset}/assignments`, { ...assignment, holder: { kind: 'TEAM', id: teamId } });
      },
      'POST /assignments/:id/end': () => attempt(`/assignments/${custodyId}/end`, { endsAt: '2026-12-04T08:00' }),
      'POST /assignments/:id/void': () => attempt(`/assignments/${custodyId}/void`, { reason: 'Intrus' }),
      'GET /people': () => own('/people'),
      'POST /people': nothingToReach,
      'POST /people/:id': () => attempt(`/people/${personId}`, { ...person, name: 'Intrus' }),
      'POST /people/:id/departure': () => attempt(`/people/${personId}/departure`),
      'POST /people-policy': nothingToReach,
      'POST /organization/teams': () => attempt('/organization/teams', { ...team, code: 'INTRUS' }),
      'POST /expense-categories/:id/close': () => attempt(`/expense-categories/${categoryId}/close`),
      'POST /expense-categories/:id/reference-price': () =>
        attempt(`/expense-categories/${categoryId}/reference-price`, {
          currency: 'DZD',
          unitPrice: '1',
          tolerancePercent: '1',
          validFrom: '2026-01-01',
        }),
      'POST /expenses': async () => {
        await attempt('/expenses', expense);
        await attempt('/expenses', { ...expense, assetCode: null, nodeId: fleet.site });
        // Avec un poste à lui, l'intrus ne trouve ni l'actif ni le lieu de la victime.
        const own = await call<{ categoryIds: string[] }>(product, intruder.cookie, 'POST', '/expense-categories', {
          categories: [{ nature: 'FUEL', name: 'Gasoil' }],
        });
        const mine = { ...expense, categoryId: own.categoryIds[0] };
        await attempt('/expenses', { ...mine, assetCode: null, nodeId: fleet.site });
        const blind = await call<unknown>(product, intruder.cookie, 'POST', '/expenses', mine);
        expect(blind).toEqual({ outcome: 'REFUSED', issues: [{ code: 'UNKNOWN_ASSET', severity: 'RED', field: 'asset_code' }] });
      },
      'POST /expenses/:id/cancel': () => attempt(`/expenses/${expenseId}/cancel`, { reason: 'Intrus' }),
      'GET /third-parties': async () => {
        await own('/third-parties');
        await own(`/third-parties?after=${partyId}`);
      },
      'GET /third-parties/:id': () => peek(`/third-parties/${partyId}`),
      'POST /third-parties/:id/details': () =>
        attempt(`/third-parties/${partyId}/details`, { name: 'Intrus', customer: true, supplier: true, legalNature: null, version: 1 }),
      'POST /third-parties/:id/status': () => attempt(`/third-parties/${partyId}/status`, { closed: true, version: 1 }),
      'GET /contracts': async () => {
        for (const filter of ['', `?party=${partyId}`, `?after=${contractId}`]) await own(`/contracts${filter}`);
      },
      'GET /contracts/:id': () => peek(`/contracts/${contractId}`),
      // Le lieu de la victime est refusé ; chez lui, l'intrus ne trouve pas le tiers de la victime.
      'POST /contracts': async () => {
        await attempt('/contracts', contract);
        const answer = await product.send('POST', '/contracts', {
          cookie: intruder.cookie,
          body: { ...contract, nodeId: intruderNode },
        });
        expect([answer.status, answer.json()]).toMatchObject([422, { rule: 'commercial.party_unknown' }]);
      },
      'POST /contracts/:id/details': () => {
        const details = Object.fromEntries(Object.entries(contract).filter(([name]) => name !== 'code'));
        return attempt(`/contracts/${contractId}/details`, { ...details, version: 1 });
      },
      'POST /contracts/:id/confirmation': () => attempt(`/contracts/${contractId}/confirmation`, { version: 1 }),
      'POST /contracts/:id/status': () => attempt(`/contracts/${contractId}/status`, { closed: true, version: 1 }),
      'GET /contracts/:id/decision-cases': () => peek(`/contracts/${contractId}/decision-cases`),
      'POST /contracts/:id/decision-cases': () =>
        attempt(`/contracts/${contractId}/decision-cases`, { question: 'Intrus', dueAt: '2099-12-31T08:00' }),
      'GET /unregistered-contract-codes': () => own('/unregistered-contract-codes'),
      'GET /assets/:id/defects': () => peek(`/assets/${fleet.assetId}/defects`),
      'GET /assets/:id/downtimes': () => peek(`/assets/${fleet.assetId}/downtimes`),
      'POST /assets/:id/defects': () =>
        attempt(`/assets/${fleet.assetId}/defects`, {
          severity: 'LOW',
          description: 'Intrus',
          observedAt: '2026-12-03T08:00',
          immobilize: false,
        }),
      'POST /defects/:id/triage': () => attempt(`/defects/${defectId}/triage`, { severity: 'LOW', reason: 'Intrus' }),
      'POST /defects/:id/reject': () => attempt(`/defects/${defectId}/reject`, { reason: 'Intrus' }),
      'POST /assets/:id/downtimes': () =>
        attempt(`/assets/${fleet.assetId}/downtimes`, {
          cause: 'BREAKDOWN',
          startedAt: '2026-12-03T08:00',
          plannedEndAt: null,
          note: 'Panne',
        }),
      'POST /downtimes/:id/end': () => attempt(`/downtimes/${downtimeId}/end`, { endedAt: '2026-12-04T08:00', note: null }),
      'GET /assets/:id/work-orders': () => peek(`/assets/${fleet.assetId}/work-orders`),
      'GET /work-orders/:id': () => peek(`/work-orders/${workOrderId}`),
      'POST /assets/:id/work-orders': () =>
        attempt(`/assets/${fleet.assetId}/work-orders`, { kind: 'CORRECTIVE', description: 'Intrus', defectIds: [defectId] }),
      'POST /work-orders/:id/status': () => attempt(`/work-orders/${workOrderId}/status`, { to: 'CANCELLED', reason: 'Intrus' }),
      'POST /work-orders/:id/labour': () =>
        attempt(`/work-orders/${workOrderId}/labour`, { startedAt: '2026-12-03T08:00', endedAt: '2026-12-03T09:00' }),
      'POST /work-orders/:id/parts': () =>
        attempt(`/work-orders/${workOrderId}/parts`, { designation: 'Intrus', quantity: '1', supplier: null }),
      'POST /work-orders/:id/no-parts': () => attempt(`/work-orders/${workOrderId}/no-parts`, { reason: 'Intrus' }),
      'POST /work-orders/:id/findings': () =>
        attempt(`/work-orders/${workOrderId}/findings`, { cause: 'Intrus', confidence: 'UNKNOWN' }),
      'POST /work-orders/:id/release': () =>
        attempt(`/work-orders/${workOrderId}/release`, { exceptionReason: null, note: 'Intrus' }),
      'GET /field': () => own('/field'),
      'GET /to-settle': () => own('/to-settle'),
      'GET /assets/:id/to-settle': () => peek(`/assets/${fleet.assetId}/to-settle`),
      'POST /field-conflicts/:id/settle': () =>
        attempt(`/field-conflicts/${pending.conflicts[0]?.id ?? ''}/settle`, { outcome: 'KEPT', startedAt: null }),
      'POST /defect-doubles/:id/settle': () =>
        attempt(`/defect-doubles/${pending.doubles[0]?.id ?? ''}/settle`, { verdict: 'DIFFERENT', reason: null }),
      // Le même identifiant d'envoi : l'intrus ne voit rien d'arrivé, et n'ajoute rien à la photo de la victime.
      'GET /uploads/:id': async () => {
        expect(await call(product, intruder.cookie, 'GET', `/uploads/${uploadId}`)).toEqual({ received: 0 });
      },
      'POST /uploads/:id/parts': async () => {
        await call(product, intruder.cookie, 'POST', `/uploads/${uploadId}/parts`, { startsAt: 0, content: 'AAAA' });
        const { received } = await call<{ received: number }>(product, victim.cookie, 'GET', `/uploads/${uploadId}`);
        expect(received).toBe(Buffer.from('moitié de photo').length);
      },
      'GET /measurement-units': () => own('/measurement-units'),
      'GET /measurement-points': () => own('/measurement-points'),
      'GET /measurements-to-watch': () => own('/measurements-to-watch'),
      'GET /assets/:id/inspections': () => peek(`/assets/${fleet.assetId}/inspections`),
      'POST /assets/:id/inspections': () =>
        attempt(`/assets/${fleet.assetId}/inspections`, { ...inspection, measurements: [{ pointId, value: '9' }] }),
      'POST /measurement-points': () => attempt('/measurement-points', { classId: fleet.classId, ...measurementPoint }),
      'POST /measurement-points/:id/limits': async () => {
        await attempt(`/measurement-points/${pointId}/limits`, { assetId: null, seenId: null, ...noLimits });
        await attempt(`/measurement-points/${pointId}/limits`, { assetId: fleet.assetId, seenId: null, ...noLimits });
      },
      'POST /measurement-points/:id/limits/return': () =>
        attempt(`/measurement-points/${pointId}/limits/return`, { assetId: fleet.assetId, seenId: pointId }),
      'POST /measurement-points/:id/retire': () => attempt(`/measurement-points/${pointId}/retire`),
      'POST /inspection-measurements/:id/discard': () =>
        attempt(`/inspection-measurements/${measurementId}/discard`, { reason: 'Essai', value: null }),
      'GET /service-plans': () => own('/service-plans'),
      'GET /service-dues': () => own('/service-dues'),
      'GET /assets/:id/service-dues': () => peek(`/assets/${fleet.assetId}/service-dues`),
      'POST /service-plans': async () => {
        await attempt('/service-plans', { ...planTarget, ...servicePlan });
        await attempt('/service-plans', { classId: null, assetId: fleet.assetId, replacesId: planId, ...servicePlan });
      },
      'POST /service-plans/:id/revise': () => attempt(`/service-plans/${planId}/revise`, { version: 1, ...servicePlan }),
      'POST /service-plans/:id/retire': () => attempt(`/service-plans/${planId}/retire`),
      'POST /service-settings': () => call(product, intruder.cookie, 'POST', '/service-settings', { usageDays: 7 }).then(() => undefined),
      'POST /assets/:id/service-baselines': () => attempt(`/assets/${fleet.assetId}/service-baselines`, lastService),
      'GET /decision-cases': () => own('/decision-cases'),
      'GET /assets/:id/decision-cases': () => peek(`/assets/${fleet.assetId}/decision-cases`),
      'GET /decision-cases/:id': () => peek(`/decision-cases/${caseId}`),
      'GET /decision-cases/:id/costs': () => peek(`/decision-cases/${decidedCase}/costs`),
      'POST /assets/:id/decision-cases': () =>
        attempt(`/assets/${fleet.assetId}/decision-cases`, { defectId, question: 'Intrus', dueAt: '2099-12-31T08:00' }),
      'POST /decision-cases/:id/evidence': () =>
        attempt(`/decision-cases/${caseId}/evidence`, { kind: 'STATEMENT', statement: 'Intrus' }).then(() =>
          attempt(`/decision-cases/${contractCaseId}/evidence`, evidence),
        ),
      'POST /decision-cases/:id/options': () =>
        attempt(`/decision-cases/${caseId}/options`, {
          kind: 'ACT',
          summary: 'Intrus',
          consequences: 'Intrus',
          estimatedCost: null,
          estimatedDelayHours: null,
        }),
      'POST /decision-cases/:id/status': () =>
        attempt(`/decision-cases/${caseId}/status`, { to: 'DROPPED', reason: 'Intrus', reliability: null, strength: null, strengthReason: null }),
      'POST /decision-cases/:id/decision': () =>
        attempt(`/decision-cases/${caseId}/decision`, {
          kind: 'CHOICE',
          caseVersion: 1,
          optionId,
          reason: 'Intrus',
          expectedEffect: 'Intrus',
          reviewOn: '2099-12-31',
          exceptionReason: null,
          baseline: { kind: 'STATEMENT', statement: 'Intrus' },
          confounders: null,
          action: plan,
        }),
      'GET /decision-follow-up': () => own('/decision-follow-up'),
      'POST /decision-cases/:id/actions': () => attempt(`/decision-cases/${decidedCase}/actions`, plan),
      'GET /decision-actions/:id/proofs': () => peek(`/decision-actions/${actionId}/proofs`),
      'POST /decision-actions/:id/changes': () =>
        attempt(`/decision-actions/${actionId}/changes`, { to: 'CANCELLED', version: 1, note: 'Intrus' }),
      'POST /decision-cases/:id/outcomes': () =>
        attempt(`/decision-cases/${decidedCase}/outcomes`, {
          result: 'NOT_MEASURABLE',
          observation: 'Intrus',
          period: null,
          distortions: null,
          lesson: null,
          nextReviewOn: null,
        }),
      'GET /approval-limits': () => own('/approval-limits'),
      'POST /approval-limits': nothingToReach,
      'POST /import/batches': () =>
        attempt('/import/batches', {
          sourceId: fleet.sourceId,
          kind: 'METER_READING',
          legalEntityId: fleet.entity.legalEntityId,
          siteNodeId: fleet.site,
          fileName: 'intrus.csv',
          content: csv(['actif;date;km', `${fleet.internalCode};03/12/2026 08:00;1`]),
        }),
      'POST /import/batches/:id/mapping': () => attempt(`/import/batches/${fleet.batchId}/mapping`, mapping),
      'POST /import/batches/:id/check': () => attempt(`/import/batches/${fleet.batchId}/check`),
      'POST /import/records/:id/exclude': () => attempt(`/import/records/${fleet.recordId}/exclude`, { reason: 'Intrus' }),
      'POST /import/batches/:id/publish': () =>
        attempt(`/import/batches/${fleet.batchId}/publish`, { acceptedWarnings: 0 }),
      'POST /import/batches/:id/reject': () => attempt(`/import/batches/${fleet.batchId}/reject`, { reason: 'Intrus' }),
      // Elles n'acceptent aucun identifiant : la session seule dit qui est visé.
      'POST /organization/legal-entities': nothingToReach,
      'POST /asset-classes': nothingToReach,
      'POST /import/sources': nothingToReach,
      'POST /expense-categories': nothingToReach,
      'POST /expense-settings': nothingToReach,
      'POST /third-parties': nothingToReach,
      'GET /indicators': () => own('/indicators'),
      'GET /indicators/:code': async () => {
        await own(`/indicators/DP-01${december}`);
        await own(`/indicators/FL-01${december}`);
        await peek(`/indicators/FL-08${december}&asset=${fleet.assetId}`);
        await peek(`/indicators/DP-01${december}&contract=${contractId}`);
        await peek(`/indicators/FL-01${december}&node=${fleet.site}`);
      },
      'GET /indicator-results/:id': () => peek(`/indicator-results/${resultId}`),
      'POST /indicators/:code/settings': async () => {
        // Un membre de la victime n'est pas un responsable possible chez l'intrus.
        const foreign = await product.send('POST', '/indicators/FL-01/settings', { cookie: intruder.cookie, body: responsible });
        expect(foreign.text).toContain('kpi.responsible_left');
        await call(product, intruder.cookie, 'POST', '/indicators/FL-01/settings', { target: '50', responsibleId: null });
      },
      'GET /alerts': async () => {
        for (const filter of ['', '?state=closed', '?scope=mine', '?domain=EQUIPMENT']) await own(`/alerts${filter}`);
      },
      'GET /alerts/:id': () => peek(`/alerts/${alertId}`),
      'POST /alerts': () => attempt('/alerts', observation),
      'POST /alerts/:id/actions': () => attempt(`/alerts/${alertId}/actions`, { action: 'ACKNOWLEDGE' }),
      'POST /alerts/:id/case': () => attempt(`/alerts/${alertId}/case`, caseOnAlert),
      'POST /decision-cases/:id/hypotheses': () => attempt(`/decision-cases/${alertCaseId}/hypotheses`, { statement: 'Intrus' }),
      'GET /exceptions': async () => {
        for (const filter of ['', '?state=ended', `?node=${fleet.site}`, `?responsible=${id}`]) await own(`/exceptions${filter}`);
      },
      'GET /alert-rules': () => own('/alert-rules'),
      'POST /alert-policy': () => call(product, intruder.cookie, 'POST', '/alert-policy', { ...policy, criticalHours: 1 }).then(() => undefined),
      'POST /alert-rules/:code/settings': () => attempt('/alert-rules/CN-END-01/settings', setting),
      'POST /integrations/traccar/positions': async () => {
        const response = await product.send('POST', '/integrations/traccar/positions', {
          cookie: intruder.cookie,
          body: {
            position: {
              deviceId: 987654,
              fixTime: new Date().toISOString(),
              valid: true,
              latitude: 35.6987,
              longitude: -0.6349,
            },
          },
          headers: { origin: undefined },
        });
        expect(response.status).toBe(401);
      },
      'POST /invitations': nothingToReach,
      'POST /me/password': nothingToReach,
      'POST /me/second-factor/setup': nothingToReach,
      'POST /me/second-factor/confirm': nothingToReach,
      'POST /me/second-factor/remove': nothingToReach,
      'POST /session/close': nothingToReach,
      'POST /session/close-all': nothingToReach,
    };
    expect(Object.keys(attacks).sort()).toEqual(
      allRoutes()
        .filter((route) => !publicRoutes.includes(route))
        .sort(),
    );
    for (const attack of Object.values(attacks)) await attack();
    expect([await members(victim.cookie), await invitations(victim.cookie)]).toEqual(before);
    expect(await fleetBefore()).toEqual(fleetState);
  });

  it('les jours de repos proposés sont ceux du pays du client, et aucun si ce pays n’est pas réglé', async () => {
    const [algerian, other] = [await product.signUp(), await product.signUp({ countryCode: 'FR' })];
    const rules = async (cookie: string) => alertRulesResponse.parse(await call(product, cookie, 'GET', '/alert-rules'));
    const { alertPolicy, restDaysByCountry } = settings.proposals;
    expect(await rules(algerian.cookie)).toMatchObject({ policy: null, suggestedPolicy: { ...alertPolicy, restDays: restDaysByCountry['DZ'] } });
    expect(await rules(other.cookie)).toMatchObject({ policy: null, suggestedPolicy: { ...alertPolicy, restDays: null } });
  });

  it('une écriture sans origine, depuis une autre origine ou sans JSON est refusée partout', async () => {
    const { cookie } = await product.signUp();
    const cases: [headers: Record<string, string | undefined>, refusal: string][] = [
      [{ origin: undefined }, '403 origin_refused'],
      [{ origin: 'null' }, '403 origin_refused'],
      [{ origin: 'https://ailleurs.invalid' }, '403 origin_refused'],
      [{ origin: `${webOrigin}.ailleurs.invalid` }, '403 origin_refused'],
      [{ 'content-type': 'text/plain' }, '415 json_required'],
      [{ 'content-type': undefined }, '415 json_required'],
      [{ 'content-type': 'application/x-www-form-urlencoded' }, '415 json_required'],
    ];
    const writes = allRoutes().filter((route) => !route.startsWith('GET '));
    expect(writes).toHaveLength(118);
    expect(writes).toContain('POST /integrations/traccar/positions');
    // Le webhook machine est exempt d'Origin par conception ; ses contrôles JSON et secret sont testés à part.
    const browserWrites = writes.filter((route) => route !== 'POST /integrations/traccar/positions');
    expect(browserWrites).toHaveLength(117);
    for (const route of browserWrites) {
      const [method, url] = split(route);
      for (const [headers, refusal] of cases) {
        const answer = await product.send(method, url.replace(':id', randomUUID()), { cookie, headers });
        expect(errorOf(answer), `${route} ${JSON.stringify(headers)}`).toBe(refusal);
      }
    }
    expect((await product.send('GET', '/me', { cookie })).status).toBe(200); // rien n'a été fermé
  });

  it('aucune réponse ne se garde en cache ni ne se lit sous un autre type, refus compris', async () => {
    const { cookie } = await product.signUp();
    for (const [url, sent] of [['/me', { cookie }], ['/members', { cookie }], ['/members', {}]] as const) {
      const { headers } = await product.send('GET', url, sent);
      expect(headers['cache-control']).toBe('no-store');
      expect(headers['x-content-type-options']).toBe('nosniff');
    }
    // Ces deux réponses ne passent pas par la garde.
    const unknown = await product.send('GET', '/inconnue', {});
    const broken = await product.send('POST', '/session/open', { body: '{' });
    expect([unknown.status, broken.status]).toEqual([404, 400]);
    for (const { headers } of [unknown, broken]) {
      expect(headers['cache-control']).toBe('no-store');
      expect(headers['x-content-type-options']).toBe('nosniff');
    }
  });
});

describe('client actif', () => {
  it('un client falsifié en en-tête, en paramètre ou dans le corps ne change rien', async () => {
    const [person, other] = [await product.signUp(), await product.signUp()];
    const { cookie } = person;
    const tenantId = (await me(other.cookie)).active?.tenantId ?? '';
    const headers = { 'x-tenant-id': tenantId, 'x-nexttransit-tenant': tenantId, 'tenant-id': tenantId };
    for (const query of ['', `?tenantId=${tenantId}`, `?tenant_id=${tenantId}`]) {
      const answer = await product.send('GET', `/members${query}`, { cookie, headers });
      expect(membersResponse.parse(answer.json()).map(({ email }) => email)).toEqual([person.email]);
    }
    const body = { email: newEmail(), role: 'AUDITOR', nodeId: null };
    const forged = await product.send('POST', '/invitations', { cookie, body: { ...body, tenantId } });
    expect(errorOf(forged)).toBe('400 invalid_request');
    expect((await product.send('POST', '/invitations', { cookie, headers, body })).status).toBe(201);
    expect(await invitations(other.cookie)).toEqual([]);
    expect(await invitations(cookie)).toHaveLength(1);
  });

  it('un client suspendu ne donne plus accès, sur la session déjà ouverte', async () => {
    const { cookie } = await product.signUp();
    const tenantId = (await me(cookie)).active?.tenantId;
    const admin = await product.database.connect();
    await admin.query("UPDATE iam.tenant SET status = 'SUSPENDED' WHERE tenant_id = $1", [tenantId]);
    expect(errorOf(await product.send('GET', '/members', { cookie }))).toBe('403 no_active_tenant');
    expect(errorOf(await product.send('POST', '/me/tenant', { cookie, body: { tenantId } }))).toBe(
      '403 access_denied',
    );
    expect((await me(cookie)).active).toBeNull();
  });
});

describe('réponses sans fuite', () => {
  const visible = ({ status, text, headers }: Awaited<ReturnType<Product['send']>>) => {
    const { date, ...rest } = headers;
    expect(date).toBeDefined();
    return { status, text, rest };
  };

  it.each([
    ['/signup/request', 202, {}],
    ['/recovery/request', 202, {}],
    ['/session/open', 401, { password: newSecret() }],
  ])('%s répond pareil pour une adresse connue et une inconnue', async (url, status, more) => {
    const { email } = await product.signUp();
    const answers = [];
    for (const one of [email, newEmail()]) {
      answers.push(visible(await product.send('POST', url, { body: { email: one, ...more } })));
    }
    expect(answers[0]?.status).toBe(status);
    expect(answers[0]).toEqual(answers[1]);
  });

  it('une adresse inconnue coûte le même calcul qu’une adresse connue', async () => {
    const { email } = await product.signUp();
    const time = async (one: string) => {
      const start = performance.now();
      await product.send('POST', '/session/open', { body: { email: one, password: newSecret() } });
      return performance.now() - start;
    };
    const median = (values: number[]) => values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;
    const known: number[] = [];
    const unknown: number[] = [];
    for (let count = 0; count < 7; count += 1) {
      known.push(await time(email));
      unknown.push(await time(newEmail()));
    }
    // Sans le calcul d'Argon2 pour une adresse inconnue, la réponse arrive plusieurs fois plus vite.
    expect(median(unknown)).toBeGreaterThan(median(known) / 2);
  });

  it('seul l’e-mail dit si l’adresse a un compte', async () => {
    const { email } = await product.signUp();
    await product.send('POST', '/signup/request', { body: { email } });
    const mail = await product.mailbox.take(email);
    expect(mail.subject).toBe('Vous avez déjà un compte NextTransit');
    expect(mail.text).not.toContain('#');
    const stranger = newEmail();
    await runMailJob(product.services, { kind: 'recovery', email: stranger, locale: 'fr' });
    expect(product.mailbox.messages.map(({ to }) => to)).not.toContain(stranger);
  });

  it('un jeton de session vient de l’API, dans un cookie fermé aux scripts', async () => {
    const admin = await product.signUp();
    const { email, password } = await product.colleague(admin, 'AUDITOR');
    const cookie = /^__Host-nexttransit=[\w-]{43}; Path=\/; HttpOnly; Secure; SameSite=Lax; Max-Age=604800$/;
    const answer = await product.send('POST', '/session/open', { body: { email, password } });
    expect(answer.status).toBe(204);
    expect(answer.headers['set-cookie']).toMatch(cookie);
    expect(answer.text).toBe('');
    // Avec un second facteur actif, la session attend le code ; le cookie est le même.
    const pending = await product.send('POST', '/session/open', { body: { email: admin.email, password: admin.password } });
    expect(pending.status).toBe(202);
    expect(pending.headers['set-cookie']).toMatch(cookie);
    expect(pending.json()).toEqual({ next: 'second_factor' });
  });

  it('une erreur nomme les champs et la règle, jamais la valeur refusée', async () => {
    const secret = newSecret();
    const illegible = await product.send('POST', '/session/open', { body: `{"password": "${secret}"` });
    expect(illegible.text).toBe('{"error":"invalid_request"}');
    const short = { email: secret, password: secret.slice(0, 5), locale: 'fr' };
    const wrong = await product.send('POST', '/signup/request', { body: short });
    expect(errorResponse.parse(wrong.json())).toEqual({ error: 'invalid_request', fields: ['email'] });
    const long = await product.send('POST', '/session/open', { body: { password: 'a'.repeat(20_000) } });
    expect(errorOf(long)).toBe('413 invalid_request');
    expect(errorOf(await product.send('GET', `/${secret}`))).toBe('404 not_found');
  });

  it.each([
    ['un mot de passe de 11 caractères', { account: { displayName: 'X', password: 'a'.repeat(11) } }, 'account.password'],
    ['un mot de passe de 129 caractères', { account: { displayName: 'X', password: 'a'.repeat(129) } }, 'account.password'],
    ['un pays inconnu', { organization: { countryCode: 'ZZ' } }, 'organization.countryCode'],
    ['une devise inconnue', { organization: { currency: 'ABC' } }, 'organization.currency'],
    ['un retour à la ligne dans le nom', { organization: { name: 'A\r\nBcc: x' } }, 'organization.name'],
  ])('l’inscription refuse %s', async (_title, change, field) => {
    const { organization } = product;
    const body = {
      token: 'A'.repeat(43),
      account: { displayName: 'X', password: newSecret() },
      ...change,
      organization: { ...organization, ...('organization' in change && change.organization) },
    };
    const answer = await product.send('POST', '/signup/complete', { body });
    expect(errorResponse.parse(answer.json())).toEqual({ error: 'invalid_request', fields: [field] });
  });

  it('une erreur interne ne cite pas son message, ni dans la réponse ni dans le journal', () => {
    const secret = newEmail();
    const sent: unknown[] = [];
    const reply = {
      status: (status: number) => ({ send: (body: unknown) => sent.push(status, body) }),
    };
    const host = { switchToHttp: () => ({ getResponse: () => reply }) };
    const from = journal.length;
    new ErrorsFilter().catch(new Error(`échec pour ${secret}`), host as never);
    expect(sent).toEqual([500, { error: 'internal' }]);
    expect(journal.slice(from).join('\n')).toContain('Erreur interne : Error');
    expect(journal.slice(from).join('\n')).not.toContain(secret);
  });

  it('un envoi qui échoue est journalisé sans l’adresse ni le lien', async () => {
    const email = newEmail();
    product.mailbox.refused.add(email);
    await product.send('POST', '/signup/request', { body: { email } });
    const line = await eventually('la ligne du journal', () => journal.find((one) => one.startsWith('E-mail «')));
    expect(line).toBe('E-mail « signup », essai 1 : Envoi impossible : EENVELOPE');
  });

  it('sans envoi réglé, une tâche échoue en disant pourquoi', async () => {
    const job = { kind: 'signup', email: newEmail(), locale: 'fr' };
    const failure = runMailJob({ ...product.services, sender: null }, job);
    await expect(failure).rejects.toThrow("Aucun envoi d'e-mails n'est réglé");
  });
});

describe('limites de tentatives', () => {
  it('dix mots de passe faux depuis un réseau bloquent ce réseau pour cette adresse, pas la personne ailleurs', async () => {
    const person = await product.signUp();
    const ip = newNetwork();
    const attempt = (password: string, from = ip, headers = {}) =>
      product.send('POST', '/session/open', { body: { email: person.email, password }, ip: from, headers });
    for (let count = 0; count < 10; count += 1) {
      expect(errorOf(await attempt(newSecret()))).toBe('401 invalid_credentials');
    }
    expect(errorOf(await attempt(person.password))).toBe('429 too_many_requests');
    // Hors du relais de confiance, un en-tête ne change pas de réseau.
    const forged = await attempt(person.password, ip, { 'x-forwarded-for': newNetwork() });
    expect(errorOf(forged)).toBe('429 too_many_requests');
    expect((await attempt(person.password, newNetwork())).status).toBe(202); // mot de passe accepté
  });

  it('derrière le relais de confiance, deux réseaux sont comptés à part pour le même compte', async () => {
    const person = await product.signUp();
    const [crowded, calm] = [newNetwork(), newNetwork()];
    const attempt = (password: string, forwarded: string) =>
      product.send('POST', '/session/open', {
        body: { email: person.email, password },
        ip: trustedRelay,
        headers: { 'x-forwarded-for': forwarded },
      });
    for (let count = 0; count < 10; count += 1) {
      expect(errorOf(await attempt(newSecret(), crowded))).toBe('401 invalid_credentials');
    }
    expect(errorOf(await attempt(person.password, crowded))).toBe('429 too_many_requests');
    // Une adresse inventée devant celle que le relais ajoute ne change rien.
    expect(errorOf(await attempt(person.password, `${newNetwork()}, ${crowded}`))).toBe('429 too_many_requests');
    expect((await attempt(person.password, calm)).status).toBe(202); // mot de passe accepté
  });

  it('se connecter avec succès ne compte pas', async () => {
    const person = await product.colleague(await product.signUp(), 'AUDITOR');
    const ip = newNetwork();
    for (let count = 0; count < 12; count += 1) await product.logIn(person.email, person.password, ip);
  });

  it.each([
    ['/signup/request', {}, 3],
    ['/recovery/request', {}, 3],
  ])('%s s’arrête après trois demandes pour une adresse', async (url, more, allowed) => {
    const [email, ip] = [newEmail(), newNetwork()];
    const ask = (one: string) => product.send('POST', url, { body: { email: one, ...more }, ip });
    for (let count = 0; count < allowed; count += 1) expect((await ask(email)).status).toBe(202);
    expect(errorOf(await ask(email.toUpperCase()))).toBe('429 too_many_requests');
    expect((await ask(newEmail())).status).toBe(202);
  });

  it('des réseaux nombreux ne ferment ni la connexion ni la récupération d’une autre personne', async () => {
    const person = await product.signUp();
    const allowed = quotas.recovery.mailbox;
    for (let count = 0; count < allowed + 2; count += 1) {
      const asked = await product.send('POST', '/recovery/request', { body: { email: person.email } });
      expect(asked.status).toBe(202);
    }
    const received = () => product.mailbox.messages.filter(({ to }) => to === person.email);
    await eventually('les e-mails permis', () => (received().length >= allowed ? true : undefined));
    // Au-delà, rien ne part : la boîte n'est pas inondée, et la personne a déjà des liens valables.
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(received()).toHaveLength(allowed);
    for (let count = 0; count < 2 * quotas.login.pair; count += 1) {
      const wrong = { email: person.email, password: newSecret() };
      expect(errorOf(await product.send('POST', '/session/open', { body: wrong }))).toBe('401 invalid_credentials');
    }
    expect((await product.send('POST', '/session/open', { body: { email: person.email, password: person.password } })).status).toBe(202);
  });

  it('un membre sans droit qui insiste pour inviter ne bloque que lui-même', async () => {
    const admin = await product.signUp();
    const intruder = await product.colleague(admin, 'AUDITOR');
    const invite = (cookie: string) =>
      product.send('POST', '/invitations', { cookie, body: { email: newEmail(), role: 'AUDITOR', nodeId: null } });
    for (let count = 0; count < quotas.invitation.subject; count += 1) {
      expect(errorOf(await invite(intruder.cookie))).toBe('403 access_denied');
    }
    expect(errorOf(await invite(intruder.cookie))).toBe('429 too_many_requests');
    expect((await invite(admin.cookie)).status).toBe(201);
  });

  it('deviner un jeton ou son propre mot de passe s’arrête aussi', async () => {
    const ip = newNetwork();
    const guess = (url: string, more = {}) =>
      product.send('POST', url, { body: { token: newSecret().padEnd(43, 'A'), ...more }, ip });
    for (let count = 0; count < quotas.token.network; count += 1) {
      expect(errorOf(await guess('/invitations/accept'))).toBe('400 invalid_token');
    }
    for (const [url, more] of [
      ['/invitations/accept', {}],
      ['/recovery/complete', { password: newSecret() }],
      ['/signup/complete', { account: { displayName: 'X', password: newSecret() }, organization: product.organization }],
    ] as const) {
      expect(errorOf(await guess(url, more)), url).toBe('429 too_many_requests');
    }
    const person = await product.signUp();
    const change = (current: string) =>
      product.send('POST', '/me/password', { cookie: person.cookie, body: { current, next: newSecret() } });
    for (let count = 0; count < quotas.password.subject; count += 1) await change(newSecret());
    expect(errorOf(await change(person.password))).toBe('429 too_many_requests');
  });

  it('chaque compteur a sa limite et son échéance, et ne contient aucune adresse', async () => {
    const { limits } = product;
    const refusedAfter = async (spend: (count: number) => Promise<unknown>) => {
      for (let count = 0; ; count += 1) {
        const refused = await spend(count).then(
          () => false,
          (error: unknown) => error instanceof Error && error.message === 'too_many_requests',
        );
        if (refused) return count;
      }
    };
    const email = newEmail();
    const ip = newNetwork();
    const network = (count: number) => `203.0.${String(count)}.1`;
    // Aucune route publique ne compte par adresse seule : des réseaux nombreux ne ferment rien à la personne.
    for (let count = 0; count < 150; count += 1) await limits.spend('login', network(count), email);
    for (let count = 0; count < 150; count += 1) await limits.spend('recovery', network(count), email);
    expect(await refusedAfter((count) => limits.spend('login', ip, String(count)))).toBe(300);
    expect(await refusedAfter(() => limits.spend('invitation', newNetwork(), email))).toBe(100);
    const mails = [];
    for (let count = 0; count < 12; count += 1) mails.push(await limits.allowMail('signup', email));
    expect(mails.filter(Boolean)).toHaveLength(10);
    expect(mails.slice(10)).toEqual([false, false]);
    const counters = await product.counters();
    expect(counters.length).toBeGreaterThan(100);
    for (const { key, seconds } of counters) {
      expect(key).not.toContain('@');
      expect(seconds, key).toBeGreaterThan(0);
      expect(seconds, key).toBeLessThanOrEqual(3600);
    }
  });

  it('un bloc IPv6 compte pour un seul réseau', () => {
    expect(networkOf('::ffff:192.0.2.7')).toBe('192.0.2.7');
    expect(networkOf('2001:db8:12:1::5')).toBe(networkOf('2001:db8:12:ffff:1:2:3:4'));
    expect(networkOf('2001:db8:13::5')).not.toBe(networkOf('2001:db8:12::5'));
    expect(networkOf('2001::5')).toBe('2001:0:0');
    expect(networkOf('::1')).toBe('0:0:0');
  });
});

describe('Valkey arrêté', () => {
  it('ce qui est limité répond 503 sans rien faire, une session ouverte continue', async () => {
    const person = await product.signUp();
    const admin = await product.database.connect();
    const sessions = async () => (await admin.query('SELECT FROM iam.session')).rowCount;
    const before = await sessions();
    await product.stopWorker();
    await product.valkey.container.stop();
    const { email, password, cookie } = person;
    const attempts: [string, object][] = [
      ['/session/open', { email, password }],
      ['/signup/request', { email: newEmail() }],
      ['/recovery/request', { email }],
      ['/me/password', { current: password, next: newSecret() }],
      ['/invitations', { email: newEmail(), role: 'AUDITOR', nodeId: null }],
    ];
    for (const [url, body] of attempts) {
      expect(errorOf(await product.send('POST', url, { cookie, body })), url).toBe('503 unavailable');
    }
    expect(await sessions()).toBe(before);
    expect(await invitations(cookie)).toEqual([]);
    expect((await product.send('GET', '/me', { cookie })).status).toBe(200);
  });
});

it('aucun mot de passe, jeton ni adresse des essais n’est dans le journal', () => {
  const text = journal.join('\n');
  // Le journal a bien été lu, erreurs comprises.
  expect(text).toContain('Erreur interne : ');
  expect(text).toContain('Mapped {/session/open, POST} route');
  expect(text).not.toMatch(/@essai\.invalid/);
  expect(text).not.toMatch(/\b[0-9a-f]{24}\b/); // forme des mots de passe de newSecret
  expect(text).not.toMatch(/(?<![\w-])(?=[\w-]*\d)(?=[\w-]*[A-Z])[\w-]{43}(?![\w-])/); // forme d'un jeton
});
