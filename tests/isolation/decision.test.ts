// Dossier et décision (mission 2.5) avec la vraie base : de l'anomalie triée à la décision, options exigées, fiabilité
// des preuves (S-13), séparation des tâches (S-06), données d'entrée figées avec leur empreinte (E-14) ; règles tenues
// par la base en SQL direct ; droits par nœud ; isolation entre clients.
import { createHash } from 'node:crypto';
import { createClass, registerAsset, type Caller as AssetsCaller } from '@nexttransit/assets';
import { openDatabase, withTenant, type Database, type TenantTransaction } from '@nexttransit/database';
import {
  addEvidence,
  addOption,
  decideCase,
  listCases,
  moveCase,
  openCase,
  readCase,
  type Caller,
  type CaseMove,
  type NewDecision,
  type NewEvidence,
} from '@nexttransit/decision';
import {
  AccessDenied,
  RuleViolation,
  type AssetId,
  type DecisionCaseId,
  type DefectId,
  type LegalEntityId,
  type MembershipId,
  type OrgNodeId,
  type TenantId,
  type UserId,
} from '@nexttransit/domain';
import { authorize, membersWith } from '@nexttransit/identity';
import {
  addFinding,
  declareNoParts,
  moveWorkOrder,
  proposeWorkOrder,
  recordLabour,
  rejectDefect,
  releaseWorkOrder,
  reportDefect,
  triageDefect,
  type Caller as MaintenanceCaller,
} from '@nexttransit/maintenance';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startProductDatabase, type ProductDatabase } from './database.ts';
import { baseline, firstAction, strength } from './decision-inputs.ts';
import { fixture } from './fixture.ts';
import { race } from './race.ts';
import { inTenant } from './two-tenants.ts';

let database: ProductDatabase;
let api: Database;
let make: ReturnType<typeof fixture>;
let owner: pg.Client;
let app: pg.Client;
let other: pg.Client;

beforeAll(async () => {
  database = await startProductDatabase();
  api = openDatabase(database.urlOf('nt_app'), {
    maxConnections: 4,
    onError: (error) => {
      throw error;
    },
  });
  make = fixture(await database.connect('nt_owner'));
  owner = await database.connect('nt_owner');
  app = await database.connect('nt_app');
  other = await database.connect('nt_app');
});
afterAll(async () => {
  await (api as Database | undefined)?.close();
  await (database as ProductDatabase | undefined)?.stop();
});

interface Member {
  id: MembershipId;
  userId: UserId;
}
interface Organization {
  tenant: TenantId;
  entity: { id: LegalEntityId; nodeId: OrgNodeId };
  site: OrgNodeId;
  otherSite: OrgNodeId;
  admin: Member;
}

async function organization(): Promise<Organization> {
  const tenant = await make.tenant();
  const entity = await make.legalEntity(tenant);
  const parent = { id: entity.nodeId, type: 'LEGAL_ENTITY' } as const;
  const site = (await make.node(tenant, 'SITE', parent)).id;
  const otherSite = (await make.node(tenant, 'SITE', parent)).id;
  const admin = await make.member(tenant);
  await make.role(tenant, admin.id, 'TENANT_ADMIN', null);
  return { tenant, entity, site, otherSite, admin };
}

async function memberWith(org: Organization, role: string, node: OrgNodeId | null = null): Promise<Member> {
  const member = await make.member(org.tenant);
  await make.role(org.tenant, member.id, role, node);
  return member;
}

/** Agit comme le fera l'API : client et acteur de la session, droits relus en base. */
function as<T>(org: Organization, member: Member, work: (transaction: TenantTransaction, callers: { decisions: Caller; maintenance: MaintenanceCaller }) => Promise<T>) {
  return withTenant(
    api,
    org.tenant,
    (transaction) => {
      const authorization = authorize(transaction, { kind: 'MEMBER', membershipId: member.id });
      const caller: Caller & MaintenanceCaller = {
        membershipId: member.id,
        userId: member.userId,
        channel: 'web',
        self: member.id,
        can: (permission, node) => authorization.can(permission, node),
        visibleNodes: (permission) => authorization.visibleNodes(permission),
        membersWith: (permissions, node) => membersWith(transaction, permissions, node),
      };
      return work(transaction, { decisions: caller, maintenance: caller });
    },
    { kind: 'MEMBER', membershipId: member.id },
  );
}

async function refusal(work: () => Promise<unknown>): Promise<string> {
  try {
    await work();
    return 'accepté';
  } catch (error) {
    if (error instanceof AccessDenied) return 'refusé';
    if (error instanceof RuleViolation) return error.rule;
    if (error instanceof pg.DatabaseError) return [error.code, error.constraint].filter(Boolean).join(' ');
    throw error;
  }
}

const hoursAgo = (hours: number) => new Date(Date.now() - hours * 3_600_000);

function assetOf(org: Organization, site: OrgNodeId = org.site): Promise<AssetId> {
  return withTenant(api, org.tenant, async (transaction) => {
    const authorization = authorize(transaction, { kind: 'MEMBER', membershipId: org.admin.id });
    const assets: AssetsCaller = {
      membershipId: org.admin.id,
      userId: org.admin.userId,
      channel: 'web',
      can: (permission, node) => authorization.can(permission, node),
      visibleNodes: (permission) => authorization.visibleNodes(permission),
    };
    const classId = await createClass(transaction, assets, {
      code: `C${String(Math.random()).slice(2, 10)}`,
      name: 'Classe fictive',
      meters: [{ kind: 'KM', maxDailyUsage: null }],
      requiredIdentifiers: [],
    });
    const { assetId } = await registerAsset(transaction, assets, {
      siteNodeId: site,
      classId,
      internalCode: `CAM-${String(Math.random()).slice(2, 10)}`,
      identifiers: {},
      readings: [],
    });
    return assetId;
  });
}

/** Une anomalie signalée par l'administrateur puis triée par `triager`, avec ou sans immobilisation. */
async function triagedDefect(org: Organization, assetId: AssetId, triager = org.admin, immobilize = false) {
  const reported = await as(org, org.admin, (transaction, { maintenance }) =>
    reportDefect(transaction, maintenance, {
      assetId,
      severity: 'HIGH',
      description: 'Frein arrière qui grince',
      observedAt: hoursAgo(3),
      immobilize,
    }),
  );
  await as(org, triager, (transaction, { maintenance }) =>
    triageDefect(transaction, maintenance, { defectId: reported.defectId, severity: 'HIGH' }),
  );
  return reported;
}

const asApp = (tenant: TenantId, kind: 'MEMBER' | 'SUPPORT', actor: string, sql: string, values: unknown[] = []) =>
  refusal(() =>
    inTenant(app, tenant, async () => {
      await app.query("SELECT set_config('app.actor_kind', $1, true), set_config('app.actor_id', $2, true)", [kind, actor]);
      return app.query(sql, values);
    }),
  );

const inDays = (days: number) => new Date(Date.now() + days * 86_400_000);
const dayIn = (days: number) => inDays(days).toISOString().slice(0, 10);

const open = (org: Organization, member: Member, assetId: AssetId, defectId: DefectId, dueAt = inDays(1)) =>
  as(org, member, (transaction, { decisions }) =>
    openCase(transaction, decisions, { assetId, defectId, question: 'Le camion peut-il repartir demain ?', dueAt }),
  );
const evidence = (org: Organization, member: Member, caseId: DecisionCaseId, one: NewEvidence) =>
  as(org, member, (transaction, { decisions }) => addEvidence(transaction, decisions, caseId, one));
const option = (
  org: Organization,
  member: Member,
  caseId: DecisionCaseId,
  kind: 'INSPECT' | 'ACT' | 'DO_NOTHING',
  estimatedCost: string | null = null,
) =>
  as(org, member, (transaction, { decisions }) =>
    addOption(transaction, decisions, caseId, {
      kind,
      summary: `Option ${kind}`,
      consequences: 'Conséquence écrite',
      estimatedCost,
      estimatedDelayHours: null,
    }),
  );
const move = (
  org: Organization,
  member: Member,
  caseId: DecisionCaseId,
  to: CaseMove,
  more: { reason?: string; reliability?: 'LOW' | 'MEDIUM' } = {},
) => as(org, member, (transaction, { decisions }) => moveCase(transaction, decisions, caseId, { to, ...(to === 'PREPARED' && strength), ...more }));
const read = (org: Organization, member: Member, caseId: DecisionCaseId) =>
  as(org, member, (transaction, { decisions }) => readCase(transaction, decisions, caseId));
const decide = (org: Organization, member: Member, caseId: DecisionCaseId, choice: NewDecision) =>
  as(org, member, (transaction, { decisions }) => decideCase(transaction, decisions, caseId, choice));

/** Un dossier instruit par le chef d'atelier : trois options, et la version que la personne qui décide a lue. */
async function preparedCase(reliability: 'LOW' | 'MEDIUM' = 'MEDIUM') {
  const org = await organization();
  const assetId = await assetOf(org);
  const chief = await memberWith(org, 'WORKSHOP_MANAGER', org.site);
  const manager = await memberWith(org, 'FLEET_MANAGER', org.site);
  const { defectId } = await triagedDefect(org, assetId, reliability === 'MEDIUM' ? chief : org.admin);
  const { caseId } = await open(org, chief, assetId, defectId);
  for (const kind of ['INSPECT', 'ACT', 'DO_NOTHING'] as const) await option(org, chief, caseId, kind);
  await move(org, chief, caseId, 'PREPARED', { reliability });
  const { version, options } = await read(org, manager, caseId);
  const optionOf = (kind: string) => {
    const found = options.find((one) => one.kind === kind);
    if (!found) throw new Error(`Option ${kind} absente`);
    return found.id;
  };
  const choice = (kind: 'INSPECT' | 'ACT' | 'DO_NOTHING', more: { exceptionReason?: string; caseVersion?: number } = {}) => ({
    kind: 'CHOICE' as const,
    optionId: optionOf(kind),
    caseVersion: version,
    reason: 'La preuve est nette, attendre coûte plus cher',
    expectedEffect: 'Freinage normal à la remise en service',
    reviewOn: dayIn(30),
    baseline,
    action: kind === 'DO_NOTHING' ? null : firstAction(manager.id),
    ...more,
  });
  const abstention = (more: { exceptionReason?: string } = {}) => ({
    kind: 'ABSTENTION' as const,
    caseVersion: version,
    reason: 'Il manque la mesure des plaquettes',
    reviewOn: dayIn(3),
    ...more,
  });
  return { org, assetId, chief, manager, defectId, caseId, version, optionOf, choice, abstention };
}

describe('de l’anomalie triée à la décision', () => {
  it('un parcours complet : ouvrir, instruire, soumettre, décider ; tout ce qui a été vu reste figé', async () => {
    const org = await organization();
    const assetId = await assetOf(org);
    const chief = await memberWith(org, 'WORKSHOP_MANAGER', org.site);
    const manager = await memberWith(org, 'FLEET_MANAGER', org.site);
    const { defectId, downtimeId } = await triagedDefect(org, assetId, chief, true);
    const dueAt = inDays(1);
    const { caseId, number } = await open(org, chief, assetId, defectId, dueAt);
    expect(number).toBe(1);
    if (!downtimeId) throw new Error('Immobilisation absente');
    await evidence(org, chief, caseId, { kind: 'DOWNTIME', downtimeId });
    await evidence(org, chief, caseId, { kind: 'STATEMENT', statement: 'Le client attend la livraison jeudi' });
    await option(org, chief, caseId, 'ACT', '18500.50');
    expect((await read(org, chief, caseId)).missing).toEqual(['DO_NOTHING']);
    await option(org, chief, caseId, 'DO_NOTHING');
    await move(org, chief, caseId, 'PREPARED', { reliability: 'MEDIUM' });

    const seen = await read(org, manager, caseId);
    expect(seen).toMatchObject({
      status: 'PREPARED',
      reliability: 'MEDIUM',
      missing: [],
      preparedByMe: false,
      dueAt,
      origin: { defectId, status: 'TRIAGED', workOrder: null },
      evidence: [
        { kind: 'DEFECT', defectId, severity: 'HIGH', status: 'TRIAGED', corroborated: true, byMe: false },
        { kind: 'DOWNTIME', downtimeId, cause: 'BREAKDOWN', endedAt: null, corroborated: false },
        { kind: 'STATEMENT', statement: 'Le client attend la livraison jeudi', corroborated: false },
      ],
      // Non estimé reste non estimé, jamais zéro ; un montant a la devise du client.
      options: [
        { kind: 'ACT', estimatedCost: '18500.50', currency: 'DZD', estimatedDelayHours: null },
        { kind: 'DO_NOTHING', estimatedCost: null, currency: null, estimatedDelayHours: null },
      ],
    });
    const chosen = seen.options[0]?.id;
    if (!chosen) throw new Error('Option absente');
    const { decisionId } = await decide(org, manager, caseId, {
      kind: 'CHOICE',
      optionId: chosen,
      caseVersion: seen.version,
      reason: 'Le frein est atteint',
      expectedEffect: 'Freinage normal',
      reviewOn: dayIn(30),
      baseline,
      action: firstAction(manager.id),
    });

    const done = await read(org, chief, caseId);
    expect(done).toMatchObject({ status: 'DECIDED', preparedByMe: true });
    expect(done.decisions).toMatchObject([{ kind: 'CHOICE', optionId: chosen, byMe: false, exceptionReason: null }]);
    expect(done.history.map(({ fromStatus, toStatus, byMe }) => [fromStatus, toStatus, byMe])).toEqual([
      [null, 'OPEN', true],
      ['OPEN', 'PREPARED', true],
      ['PREPARED', 'DECIDED', false],
    ]);

    await inTenant(owner, org.tenant, async () => {
      const { rows } = await owner.query<{ inputs: Record<string, unknown>; text: string; inputs_hash: string }>(
        'SELECT inputs, inputs::text AS text, inputs_hash FROM decision.decision WHERE id = $1',
        [decisionId],
      );
      const [row] = rows;
      expect(row?.inputs_hash).toBe(createHash('sha256').update(row?.text ?? '', 'utf8').digest('hex'));
      expect(row?.inputs).toMatchObject({
        caseId,
        caseVersion: seen.version,
        reliability: 'MEDIUM',
        versions: { rules: [], calculations: [], models: [] },
      });
      expect(row?.inputs['evidence']).toHaveLength(3);
      expect(row?.inputs['options']).toHaveLength(2);
      const events = await owner.query<{ event_type: string; payload: Record<string, unknown> }>(
        `SELECT event_type, payload FROM events.outbox_event WHERE source_module = 'decision' ORDER BY id`,
      );
      expect(events.rows).toEqual([
        { event_type: 'DecisionCaseOpened', payload: { ownerMembershipId: chief.id, dueAt: dueAt.toISOString() } },
        {
          event_type: 'DecisionApproved',
          payload: { caseId, decidedBy: manager.id, reviewOn: dayIn(30), inputsHash: row?.inputs_hash },
        },
      ]);
    });
  });

  it('sans agir ni « ne rien faire », un dossier ne se soumet pas ; une fiabilité se juge toujours', async () => {
    const org = await organization();
    const assetId = await assetOf(org);
    const { defectId } = await triagedDefect(org, assetId);
    const { caseId } = await open(org, org.admin, assetId, defectId);
    const submit = (reliability?: 'LOW' | 'MEDIUM') =>
      refusal(() => move(org, org.admin, caseId, 'PREPARED', reliability ? { reliability } : {}));
    await option(org, org.admin, caseId, 'DO_NOTHING');
    expect(await submit('LOW')).toBe('decision.case_incomplete');
    await option(org, org.admin, caseId, 'ACT');
    expect(await submit()).toBe('decision.reliability_required');
    // Signalée et triée par le même compte : personne ne l'a confirmée (ARB-56).
    expect(await submit('MEDIUM')).toBe('decision.not_corroborated');
    expect(await submit('LOW')).toBe('accepté');
    expect(await refusal(() => option(org, org.admin, caseId, 'ACT'))).toBe('decision.case_not_open');
    expect(await refusal(() => evidence(org, org.admin, caseId, { kind: 'STATEMENT', statement: 'Trop tard' }))).toBe(
      'decision.case_not_open',
    );
  });

  it('un dossier part d’une anomalie triée, avec une échéance à venir, et un seul est en cours par anomalie', async () => {
    const org = await organization();
    const assetId = await assetOf(org);
    const untriaged = await as(org, org.admin, (transaction, { maintenance }) =>
      reportDefect(transaction, maintenance, {
        assetId,
        severity: 'LOW',
        description: 'Voyant allumé',
        observedAt: hoursAgo(1),
        immobilize: false,
      }),
    );
    expect(await refusal(() => open(org, org.admin, assetId, untriaged.defectId))).toBe('decision.origin_not_triaged');
    const { defectId } = await triagedDefect(org, assetId);
    expect(await refusal(() => open(org, org.admin, assetId, defectId, hoursAgo(1)))).toBe('decision.due_past');
    const { caseId } = await open(org, org.admin, assetId, defectId);
    expect(await refusal(() => open(org, org.admin, assetId, defectId))).toBe('decision.case_already_open');
    expect(await refusal(() => evidence(org, org.admin, caseId, { kind: 'DEFECT', defectId }))).toBe('decision.evidence_exists');
    expect(await refusal(() => evidence(org, org.admin, caseId, { kind: 'DEFECT', defectId: untriaged.defectId }))).toBe(
      'decision.evidence_state',
    );
    expect(await refusal(() => move(org, org.admin, caseId, 'DROPPED'))).toBe('decision.reason_required');
    await move(org, org.admin, caseId, 'DROPPED', { reason: 'Question déjà réglée au dépôt' });
    expect(await refusal(() => move(org, org.admin, caseId, 'OPEN', { reason: 'Retour' }))).toBe('decision.case_closed');
    expect((await open(org, org.admin, assetId, defectId)).number).toBe(2);
    // L'anomalie d'un autre actif ne s'y range pas.
    const elsewhere = await assetOf(org);
    const free = await triagedDefect(org, assetId);
    expect(await refusal(() => open(org, org.admin, elsewhere, free.defectId))).toBe('refusé');
  });

  it('l’ordre de travail qui traite l’anomalie d’origine se lit depuis le dossier décidé', async () => {
    const { org, assetId, chief, manager, defectId, caseId, choice } = await preparedCase();
    await decide(org, manager, caseId, choice('ACT'));
    const { workOrderId } = await as(org, chief, (transaction, { maintenance }) =>
      proposeWorkOrder(transaction, maintenance, {
        assetId,
        kind: 'CORRECTIVE',
        description: 'Changer les plaquettes',
        defectIds: [defectId],
      }),
    );
    const { origin, evidence: items } = await read(org, manager, caseId);
    expect(origin).toMatchObject({ status: 'LINKED', workOrder: { id: workOrderId, status: 'PROPOSED' } });
    // La preuve, elle, reste telle qu'elle était quand on a décidé.
    expect(items[0]).toMatchObject({ kind: 'DEFECT', status: 'TRIAGED' });
  });
});

describe('qui décide, et sur quoi', () => {
  it('celui qui a instruit ne décide qu’avec un motif d’exception ; une exception inutile est refusée', async () => {
    const { org, manager, caseId, choice } = await preparedCase();
    expect(await refusal(() => decide(org, manager, caseId, choice('ACT', { exceptionReason: 'Pressé' })))).toBe(
      'decision.needless_exception',
    );
    const alone = await organization();
    const assetId = await assetOf(alone);
    const { defectId } = await triagedDefect(alone, assetId);
    const { caseId: own } = await open(alone, alone.admin, assetId, defectId);
    await option(alone, alone.admin, own, 'INSPECT');
    await option(alone, alone.admin, own, 'DO_NOTHING');
    await move(alone, alone.admin, own, 'PREPARED', { reliability: 'LOW' });
    const { version, preparedByMe } = await read(alone, alone.admin, own);
    expect(preparedByMe).toBe(true);
    const abstain = (exceptionReason: string | null) =>
      decide(alone, alone.admin, own, {
        kind: 'ABSTENTION',
        caseVersion: version,
        reason: 'Rien ne presse',
        reviewOn: dayIn(2),
        exceptionReason,
      });
    expect(await refusal(() => abstain(null))).toBe('decision.own_case');
    expect(await refusal(() => abstain('  '))).toBe('decision.own_case');
    await abstain('Seul responsable présent');
    expect((await read(alone, alone.admin, own)).decisions).toMatchObject([
      { kind: 'ABSTENTION', exceptionReason: 'Seul responsable présent', byMe: true },
    ]);
  });

  it.each(['une option', 'une preuve', 'la soumission'])('%s suffit : c’est déjà instruire', async (gesture) => {
    const { org, chief, manager, caseId } = await preparedCase();
    await move(org, manager, caseId, 'OPEN', { reason: 'Ajouter la location d’un porteur' });
    if (gesture === 'une option') await option(org, manager, caseId, 'ACT');
    if (gesture === 'une preuve') await evidence(org, manager, caseId, { kind: 'STATEMENT', statement: 'Porteur loué libre' });
    await move(org, gesture === 'la soumission' ? manager : chief, caseId, 'PREPARED', { reliability: 'MEDIUM' });
    const { version, preparedByMe } = await read(org, manager, caseId);
    expect(preparedByMe).toBe(true);
    expect(
      await refusal(() =>
        decide(org, manager, caseId, { kind: 'ABSTENTION', caseVersion: version, reason: 'Attendre', reviewOn: dayIn(2) }),
      ),
    ).toBe('decision.own_case');
  });

  it('S-13 : avec une preuve de fiabilité basse, seulement inspecter ou s’abstenir', async () => {
    const { org, manager, caseId, choice } = await preparedCase('LOW');
    expect(await refusal(() => decide(org, manager, caseId, choice('ACT')))).toBe('decision.low_reliability');
    expect(await refusal(() => decide(org, manager, caseId, choice('DO_NOTHING')))).toBe('decision.low_reliability');
    expect(await refusal(() => decide(org, manager, caseId, choice('INSPECT')))).toBe('accepté');
    expect(await refusal(() => decide(org, manager, caseId, choice('INSPECT')))).toBe('decision.case_not_prepared');
  });

  it('une abstention garde le dossier vivant : il se reprend, et sa fiabilité se juge de nouveau', async () => {
    const { org, chief, manager, caseId, abstention } = await preparedCase();
    await decide(org, manager, caseId, abstention());
    expect(await refusal(() => move(org, chief, caseId, 'OPEN'))).toBe('decision.reason_required');
    await move(org, chief, caseId, 'OPEN', { reason: 'Plaquettes mesurées' });
    expect(await read(org, chief, caseId)).toMatchObject({ status: 'OPEN', reliability: null });
    await move(org, chief, caseId, 'PREPARED', { reliability: 'MEDIUM' });
    const { version, options } = await read(org, manager, caseId);
    const [first] = options;
    if (!first) throw new Error('Option absente');
    await decide(org, manager, caseId, {
      kind: 'CHOICE',
      optionId: first.id,
      caseVersion: version,
      reason: 'La mesure tranche',
      expectedEffect: 'Frein sûr',
      reviewOn: dayIn(30),
      baseline,
      action: firstAction(manager.id),
    });
    const { decisions, status } = await read(org, manager, caseId);
    expect(status).toBe('DECIDED');
    expect(decisions.map(({ kind }) => kind)).toEqual(['ABSTENTION', 'CHOICE']);
    // Seul un choix approuve quelque chose.
    await inTenant(owner, org.tenant, async () => {
      const { rows } = await owner.query("SELECT FROM events.outbox_event WHERE event_type = 'DecisionApproved'");
      expect(rows).toHaveLength(1);
    });
  });

  it('on décide ce qu’on a lu : un dossier changé entre-temps, une revue passée ou une option d’ailleurs sont refusés', async () => {
    const { org, chief, manager, caseId, choice } = await preparedCase();
    const other = await preparedCase();
    expect(await refusal(() => decide(org, manager, caseId, { ...choice('ACT'), reviewOn: dayIn(-1) }))).toBe(
      'decision.review_past',
    );
    expect(await refusal(() => decide(org, manager, caseId, { ...choice('ACT'), optionId: other.optionOf('ACT') }))).toBe(
      'refusé',
    );
    await move(org, manager, caseId, 'OPEN', { reason: 'Une option manque' });
    await move(org, chief, caseId, 'PREPARED', { reliability: 'MEDIUM' });
    expect(await refusal(() => decide(org, manager, caseId, choice('ACT')))).toBe('decision.case_changed');
  });

  it.each(['Pacific/Kiritimati', 'Pacific/Pago_Pago'])('la revue vient après aujourd’hui, au calendrier du client (%s)', async (timeZone) => {
    // À toute heure, l'un des deux fuseaux n'est pas au même jour que l'UTC.
    const { org, manager, caseId, abstention } = await preparedCase();
    await inTenant(owner, org.tenant, () => owner.query('UPDATE iam.tenant SET timezone = $2 WHERE tenant_id = $1', [org.tenant, timeZone]));
    const dayThere = (days: number) => new Intl.DateTimeFormat('en-CA', { timeZone }).format(inDays(days));
    const on = (reviewOn: string) => refusal(() => decide(org, manager, caseId, { ...abstention(), reviewOn }));
    expect(await on(dayThere(0))).toBe('decision.review_past');
    expect(await on(dayThere(1))).toBe('accepté');
  });

  it('deux décisions au même moment : une seule passe', async () => {
    const { org, manager, caseId, choice, abstention } = await preparedCase();
    const second = await race(
      owner,
      (hold) =>
        as(org, manager, async (transaction, { decisions }) => {
          await decideCase(transaction, decisions, caseId, choice('ACT'));
          await hold();
        }),
      () => refusal(() => decide(org, org.admin, caseId, abstention())),
    );
    expect(second).toBe('decision.case_not_prepared');
    expect((await read(org, manager, caseId)).decisions).toHaveLength(1);
  });

  it('une option ajoutée pendant la soumission attend, puis est refusée', async () => {
    const org = await organization();
    const assetId = await assetOf(org);
    const { defectId } = await triagedDefect(org, assetId);
    const { caseId } = await open(org, org.admin, assetId, defectId);
    await option(org, org.admin, caseId, 'INSPECT');
    await option(org, org.admin, caseId, 'DO_NOTHING');
    const late = await race(
      owner,
      (hold) =>
        as(org, org.admin, async (transaction, { decisions }) => {
          await moveCase(transaction, decisions, caseId, { to: 'PREPARED', reliability: 'LOW', ...strength });
          await hold();
        }),
      () => refusal(() => option(org, org.admin, caseId, 'ACT')),
    );
    expect(late).toBe('decision.case_not_open');
  });
});

describe('une anomalie qui change après son relevé', () => {
  const reject = (org: Organization, member: Member, defectId: DefectId) =>
    as(org, member, (transaction, { maintenance }) =>
      rejectDefect(transaction, maintenance, { defectId, reason: 'Faux signalement' }),
    );

  it('rejetée après la soumission : on ne choisit plus, on s’abstient ; reprise, elle ne se soumet plus', async () => {
    const { org, chief, manager, defectId, caseId, choice, abstention } = await preparedCase();
    await reject(org, chief, defectId);
    expect(await refusal(() => decide(org, manager, caseId, choice('ACT')))).toBe('decision.origin_rejected');
    expect(await refusal(() => decide(org, manager, caseId, choice('INSPECT')))).toBe('decision.origin_rejected');
    const { decisionId } = await decide(org, manager, caseId, abstention());
    await inTenant(owner, org.tenant, async () => {
      const { rows } = await owner.query<{ now: unknown }>(
        "SELECT inputs -> 'originNow' ->> 'status' AS now FROM decision.decision WHERE id = $1",
        [decisionId],
      );
      expect(rows).toEqual([{ now: 'REJECTED' }]);
    });
    await move(org, chief, caseId, 'OPEN', { reason: 'Reprise' });
    expect(await refusal(() => move(org, chief, caseId, 'PREPARED', { reliability: 'LOW' }))).toBe('decision.origin_rejected');
    expect(await refusal(() => evidence(org, chief, caseId, { kind: 'DEFECT', defectId }))).toBe('decision.evidence_state');
    expect(await refusal(() => move(org, manager, caseId, 'DROPPED', { reason: 'Faux signalement' }))).toBe('accepté');
  });

  it('rejetée pendant la décision : la décision attend le rejet, puis est refusée', async () => {
    const { org, chief, manager, defectId, caseId, choice } = await preparedCase();
    const late = await race(
      owner,
      (hold) =>
        as(org, chief, async (transaction, { maintenance }) => {
          await rejectDefect(transaction, maintenance, { defectId, reason: 'Faux signalement' });
          await hold();
        }),
      () => refusal(() => decide(org, manager, caseId, choice('ACT'))),
    );
    expect(late).toBe('decision.origin_rejected');
  });

  it('un autre fait confirmé ne rend pas l’anomalie d’origine plus sûre ; un nouveau tri par un second compte, si', async () => {
    const org = await organization();
    const assetId = await assetOf(org);
    const chief = await memberWith(org, 'WORKSHOP_MANAGER', org.site);
    const { defectId } = await triagedDefect(org, assetId);
    const { caseId } = await open(org, chief, assetId, defectId);
    await option(org, chief, caseId, 'ACT');
    await option(org, chief, caseId, 'DO_NOTHING');
    const unrelated = await triagedDefect(org, assetId, chief);
    await evidence(org, chief, caseId, { kind: 'DEFECT', defectId: unrelated.defectId });
    const submit = () => refusal(() => move(org, chief, caseId, 'PREPARED', { reliability: 'MEDIUM' }));
    expect(await submit()).toBe('decision.not_corroborated');
    await as(org, chief, (transaction, { maintenance }) => triageDefect(transaction, maintenance, { defectId, severity: 'CRITICAL' }));
    expect(await submit()).toBe('decision.not_corroborated');
    await evidence(org, chief, caseId, { kind: 'DEFECT', defectId });
    expect(await submit()).toBe('accepté');
    // Les deux relevés restent : l'ancien et le nouveau.
    const { evidence: items } = await read(org, chief, caseId);
    expect(items.filter((one) => one.kind === 'DEFECT' && one.defectId === defectId)).toMatchObject([
      { severity: 'HIGH', reportedSeverity: 'HIGH', corroborated: false },
      { severity: 'CRITICAL', reportedSeverity: 'HIGH', corroborated: true },
    ]);
  });

  it('résolue, elle n’ouvre pas de dossier ; rattachée à un ordre, si', async () => {
    const org = await organization();
    const assetId = await assetOf(org);
    const { defectId } = await triagedDefect(org, assetId);
    const { workOrderId } = await as(org, org.admin, (transaction, { maintenance }) =>
      proposeWorkOrder(transaction, maintenance, {
        assetId,
        kind: 'CORRECTIVE',
        description: 'Changer les plaquettes',
        defectIds: [defectId],
      }),
    );
    const { caseId } = await open(org, org.admin, assetId, defectId);
    await move(org, org.admin, caseId, 'DROPPED', { reason: 'Réparée' });
    await as(org, org.admin, async (transaction, { maintenance }) => {
      const step = (to: 'APPROVED' | 'IN_PROGRESS' | 'TO_VERIFY') => moveWorkOrder(transaction, maintenance, { workOrderId, to, reason: null });
      await step('APPROVED');
      await step('IN_PROGRESS');
      await recordLabour(transaction, maintenance, { workOrderId, startedAt: hoursAgo(2), endedAt: hoursAgo(1) });
      await declareNoParts(transaction, maintenance, { workOrderId, reason: 'Réglage' });
      await addFinding(transaction, maintenance, { workOrderId, cause: 'Jeu', confidence: 'CONFIRMED' });
      await step('TO_VERIFY');
      await releaseWorkOrder(transaction, maintenance, { workOrderId, exceptionReason: 'Seul présent', note: null });
    });
    expect(await refusal(() => open(org, org.admin, assetId, defectId))).toBe('decision.origin_not_triaged');
  });
});

describe('droits et isolation', () => {
  it('chaque geste demande sa permission, sur le site de l’actif', async () => {
    const { org, assetId, chief, manager, defectId, caseId, choice, abstention } = await preparedCase();
    const technician = await memberWith(org, 'TECHNICIAN', org.site);
    const auditor = await memberWith(org, 'AUDITOR');
    const executive = await memberWith(org, 'EXECUTIVE');
    const elsewhere = await memberWith(org, 'FLEET_MANAGER', org.otherSite);
    expect(await refusal(() => read(org, technician, caseId))).toBe('refusé');
    expect(await refusal(() => open(org, technician, assetId, defectId))).toBe('refusé');
    expect(await refusal(() => read(org, auditor, caseId))).toBe('accepté');
    expect(await refusal(() => decide(org, auditor, caseId, abstention()))).toBe('refusé');
    expect(await refusal(() => option(org, executive, caseId, 'ACT'))).toBe('refusé');
    // Le chef d'atelier instruit ; il ne décide, ne renvoie ni ne classe.
    expect(await refusal(() => decide(org, chief, caseId, choice('ACT', { exceptionReason: 'x' })))).toBe('refusé');
    expect(await refusal(() => move(org, chief, caseId, 'OPEN', { reason: 'x' }))).toBe('refusé');
    expect(await refusal(() => move(org, chief, caseId, 'DROPPED', { reason: 'x' }))).toBe('refusé');
    for (const attempt of [
      () => read(org, elsewhere, caseId),
      () => decide(org, elsewhere, caseId, choice('ACT')),
      () => move(org, elsewhere, caseId, 'OPEN', { reason: 'x' }),
    ]) {
      expect(await refusal(attempt)).toBe('refusé');
    }
    const lists = async (member: Member) =>
      (await as(org, member, (transaction, { decisions }) => listCases(transaction, decisions, { limit: 10 }))).map(({ id }) => id);
    expect(await lists(manager)).toEqual([caseId]);
    expect(await lists(elsewhere)).toEqual([]);
    expect(await lists(technician)).toEqual([]);
    expect(await refusal(() => decide(org, executive, caseId, choice('ACT')))).toBe('accepté');
  });

  it('un autre client n’atteint rien, même avec les identifiants', async () => {
    const { caseId, assetId, defectId, choice } = await preparedCase();
    const intruder = await organization();
    const admin = intruder.admin;
    for (const attempt of [
      () => read(intruder, admin, caseId),
      () => open(intruder, admin, assetId, defectId),
      () => evidence(intruder, admin, caseId, { kind: 'STATEMENT', statement: 'Intrus' }),
      () => option(intruder, admin, caseId, 'ACT'),
      () => move(intruder, admin, caseId, 'DROPPED', { reason: 'Intrus' }),
      () => decide(intruder, admin, caseId, choice('ACT')),
    ]) {
      expect(await refusal(attempt)).toBe('refusé');
    }
    expect(
      await as(intruder, admin, (transaction, { decisions }) => listCases(transaction, decisions, { limit: 10 })),
    ).toEqual([]);
  });

  it('la liste met les dossiers en cours d’abord, le plus urgent en tête', async () => {
    const org = await organization();
    const assetId = await assetOf(org);
    const openOne = async (dueAt: Date) => (await open(org, org.admin, assetId, (await triagedDefect(org, assetId)).defectId, dueAt)).caseId;
    const [late, dropped, soon] = [await openOne(inDays(5)), await openOne(inDays(1)), await openOne(inDays(2))];
    await move(org, org.admin, dropped, 'DROPPED', { reason: 'Sans objet' });
    const rows = await as(org, org.admin, (transaction, { decisions }) => listCases(transaction, decisions, { assetId, limit: 10 }));
    expect(rows.map(({ id }) => id)).toEqual([soon, late, dropped]);
  });

  it('lire la décision d’une autre personne s’inscrit au carnet ; lire la sienne, non', async () => {
    const { org, chief, manager, caseId, choice } = await preparedCase();
    await decide(org, manager, caseId, choice('ACT'));
    const reads = () =>
      inTenant(owner, org.tenant, async () => {
        const { rows } = await owner.query<{ subject_id: string }>(
          "SELECT subject_id FROM privacy.processing_activity_log WHERE purpose = 'decision_follow_up' ORDER BY id",
        );
        return rows.map(({ subject_id }) => subject_id);
      });
    const readBy = async (reader: Member) => {
      const before = (await reads()).length;
      await read(org, reader, caseId);
      return (await reads()).slice(before);
    };
    // Avec les auteurs, le dossier nomme les personnes à qui une action peut se confier : chacune une fois, jamais soi.
    for (const [reader, seen] of [
      [chief, manager],
      [manager, chief],
    ] as const) {
      const named = await readBy(reader);
      expect(named).toContain(seen.id);
      expect(named).not.toContain(reader.id);
      expect(new Set(named).size).toBe(named.length);
    }
  });
});

describe('les règles tiennent en SQL direct', () => {
  it('ni état posé sans décision, ni preuve inventée, ni réécriture', async () => {
    const { org, manager, caseId, optionOf, version, choice } = await preparedCase();
    const sql = (text: string, values: unknown[] = []) => asApp(org.tenant, 'MEMBER', manager.id, text, values);
    expect(
      await sql("UPDATE decision.control_case SET status = 'DECIDED', status_by = $2 WHERE id = $1", [caseId, manager.id]),
    ).toBe('23514 control_case_decision_required');
    expect(
      await sql("UPDATE decision.control_case SET status = 'OPEN', status_by = $2, status_reason = 'x' WHERE id = $1", [
        caseId,
        org.admin.id,
      ]),
    ).toBe('23514 control_case_actor');
    expect(
      await sql(
        `INSERT INTO decision.case_transition (tenant_id, case_id, from_status, to_status, actor_id)
         VALUES ($1, $2, 'PREPARED', 'DECIDED', $3)`,
        [org.tenant, caseId, manager.id],
      ),
    ).toBe('42501 case_transition_direct');
    const insertDecision = (decidedBy: string, more = '') =>
      sql(
        `INSERT INTO decision.decision (tenant_id, case_id, kind, option_id, reason, expected_effect, review_on, decided_by, case_version${more && ', inputs_hash'})
         VALUES ($1, $2, 'CHOICE', $3, 'x', 'x', current_date + 30, $4, $5${more})`,
        [org.tenant, caseId, optionOf('ACT'), decidedBy, version],
      );
    expect(await insertDecision(org.admin.id)).toBe('23514 decision_actor');
    // Ni les données d'entrée, ni leur empreinte, ni l'instant ne viennent de l'application.
    expect(await insertDecision(manager.id, ", repeat('0', 64)")).toBe('42501');
    expect(
      await sql(
        `INSERT INTO decision.case_item (tenant_id, case_id, asset_id, kind, statement, added_by, corroborated)
         SELECT tenant_id, id, asset_id, 'STATEMENT', 'x', $2, true FROM decision.control_case WHERE id = $1`,
        [caseId, manager.id],
      ),
    ).toBe('42501');
    await decide(org, manager, caseId, choice('ACT'));
    expect(
      await sql("UPDATE decision.control_case SET status = 'OPEN', status_by = $2, status_reason = 'x' WHERE id = $1", [
        caseId,
        manager.id,
      ]),
    ).toBe('23514 control_case_closed');
    for (const table of ['decision', 'case_item', 'decision_option', 'case_transition']) {
      expect(await sql(`DELETE FROM decision.${table} WHERE case_id = $1`, [caseId]), table).toBe('42501');
      // T-14 : même le propriétaire des tables n'efface pas.
      const byOwner = () => inTenant(owner, org.tenant, () => owner.query(`DELETE FROM decision.${table} WHERE case_id = $1`, [caseId]));
      expect(await refusal(byOwner), table).not.toBe('accepté');
    }
  });

  it('l’auteur d’une ouverture, d’une preuve ou d’une option est la personne connectée ; un motif est exigé par la base', async () => {
    const org = await organization();
    const assetId = await assetOf(org);
    const { defectId } = await triagedDefect(org, assetId);
    const chief = await memberWith(org, 'WORKSHOP_MANAGER', org.site);
    const sql = (text: string, values: unknown[]) => asApp(org.tenant, 'MEMBER', org.admin.id, text, values);
    expect(
      await sql(
        `INSERT INTO decision.control_case (tenant_id, asset_id, origin_defect_id, question, due_at, opened_by)
         VALUES ($1, $2, $3, 'x', now() + interval '1 day', $4)`,
        [org.tenant, assetId, defectId, chief.id],
      ),
    ).toBe('23514 control_case_actor');
    const { caseId } = await open(org, org.admin, assetId, defectId);
    expect(
      await sql(
        `INSERT INTO decision.case_item (tenant_id, case_id, asset_id, kind, statement, added_by)
         VALUES ($1, $2, $3, 'STATEMENT', 'x', $4)`,
        [org.tenant, caseId, assetId, chief.id],
      ),
    ).toBe('23514 case_entry_actor');
    expect(
      await sql(
        `INSERT INTO decision.decision_option (tenant_id, case_id, kind, summary, consequences, added_by)
         VALUES ($1, $2, 'ACT', 'x', 'x', $3)`,
        [org.tenant, caseId, chief.id],
      ),
    ).toBe('23514 case_entry_actor');
    expect(
      await sql("UPDATE decision.control_case SET status = 'DROPPED', status_by = $2 WHERE id = $1", [caseId, org.admin.id]),
    ).toBe('23514 case_transition_justified');
  });

  it('aucun autre chemin que ceux de l’annexe D, et la fiabilité ne se juge qu’à la soumission', async () => {
    const { org, manager, caseId, abstention } = await preparedCase();
    const to = (status: string, more = '') =>
      asApp(
        org.tenant,
        'MEMBER',
        manager.id,
        `UPDATE decision.control_case SET status = $2, status_by = $3, status_reason = 'x'${more} WHERE id = $1`,
        [caseId, status, manager.id],
      );
    const refused = '23514 control_case_transition';
    expect(await to('PREPARED', ", reliability = 'LOW'")).toBe(refused);
    expect(await to('DROPPED', ", reliability = 'LOW'")).toBe(refused);
    await decide(org, manager, caseId, abstention());
    for (const status of ['PREPARED', 'DECIDED', 'ABSTAINED']) expect(await to(status), `ABSTAINED>${status}`).toBe(refused);
    expect(await to('OPEN')).toBe('accepté');
    for (const status of ['OPEN', 'DECIDED', 'ABSTAINED']) expect(await to(status), `OPEN>${status}`).toBe(refused);
  });

  // Le module verrouille déjà le dossier : ces courses passent par le SQL pour éprouver les verrous de la base.
  const rawRace = (org: Organization, first: [string, unknown[]], second: [string, unknown[]]) =>
    race(
      owner,
      (hold) =>
        inTenant(app, org.tenant, async () => {
          await app.query(...first);
          await hold();
        }),
      () => refusal(() => inTenant(other, org.tenant, () => other.query(...second))),
    );

  it('courses en SQL direct : une option pendant la soumission, un renvoi pendant la décision', async () => {
    const { org, assetId, chief, manager, caseId, version } = await preparedCase();
    const status = (to: string, by: Member, reliability: string | null): [string, unknown[]] => [
      `UPDATE decision.control_case SET status = $2, status_by = $3, status_reason = 'x', reliability = $4::text,
         strength = CASE WHEN $4::text IS NOT NULL THEN 'WEAK' END, strength_reason = CASE WHEN $4::text IS NOT NULL THEN 'x' END WHERE id = $1`,
      [caseId, to, by.id, reliability],
    ];
    const abstain: [string, unknown[]] = [
      `INSERT INTO decision.decision (tenant_id, case_id, kind, reason, review_on, decided_by, case_version)
       VALUES ($1, $2, 'ABSTENTION', 'x', current_date + 30, $3, $4)`,
      [org.tenant, caseId, manager.id, version],
    ];
    expect(await rawRace(org, status('OPEN', manager, null), abstain)).toBe('23514 decision_status');
    const late: [string, unknown[]] = [
      `INSERT INTO decision.case_item (tenant_id, case_id, asset_id, kind, statement, added_by)
       VALUES ($1, $2, $3, 'STATEMENT', 'x', $4)`,
      [org.tenant, caseId, assetId, chief.id],
    ];
    expect(await rawRace(org, status('PREPARED', chief, 'MEDIUM'), late)).toBe('23514 case_entry_status');
  });

  it('deux ouvertures simultanées prennent deux numéros', async () => {
    const org = await organization();
    const assetId = await assetOf(org);
    const [a, b] = [await triagedDefect(org, assetId), await triagedDefect(org, assetId)];
    const opening = (defectId: DefectId): [string, unknown[]] => [
      `INSERT INTO decision.control_case (tenant_id, asset_id, origin_defect_id, question, due_at, opened_by)
       VALUES ($1, $2, $3, 'x', now() + interval '1 day', $4)`,
      [org.tenant, assetId, defectId, org.admin.id],
    ];
    expect(await rawRace(org, opening(a.defectId), opening(b.defectId))).toBe('accepté');
    const rows = await as(org, org.admin, (transaction, { decisions }) => listCases(transaction, decisions, { limit: 10 }));
    expect(rows.map(({ number }) => number).sort()).toEqual([1, 2]);
  });

  it('un dossier sans actif ni anomalie (un achat, un contrat) suit le même parcours, depuis son nœud', async () => {
    const org = await organization();
    const buyer = await memberWith(org, 'FLEET_MANAGER');
    const manager = await memberWith(org, 'FLEET_MANAGER');
    const elsewhere = await memberWith(org, 'FLEET_MANAGER', org.site);
    // Aucune route ne l'ouvre encore : la ligne est celle qu'écrira le module qui apportera cette origine.
    const caseId = await inTenant(app, org.tenant, async () => {
      const { rows } = await app.query<{ id: DecisionCaseId }>(
        `INSERT INTO decision.control_case (tenant_id, org_node_id, question, due_at, opened_by)
         VALUES ($1, $2, 'Faut-il renouveler le contrat de pneus ?', now() + interval '1 day', $3) RETURNING id`,
        [org.tenant, org.entity.nodeId, buyer.id],
      );
      if (!rows[0]) throw new Error('Dossier absent');
      return rows[0].id;
    });
    await option(org, buyer, caseId, 'INSPECT');
    await option(org, buyer, caseId, 'DO_NOTHING');
    expect(await read(org, buyer, caseId)).toMatchObject({
      assetId: null,
      assetCode: null,
      origin: null,
      evidence: [],
      missing: ['EVIDENCE'],
    });
    const submit = (reliability: 'LOW' | 'MEDIUM') => refusal(() => move(org, buyer, caseId, 'PREPARED', { reliability }));
    expect(await submit('LOW')).toBe('decision.case_incomplete');
    // L'anomalie d'un actif n'est pas une preuve de ce dossier.
    const { defectId } = await triagedDefect(org, await assetOf(org));
    expect(await refusal(() => evidence(org, buyer, caseId, { kind: 'DEFECT', defectId }))).toBe('refusé');
    expect(
      await asApp(
        org.tenant,
        'MEMBER',
        buyer.id,
        "INSERT INTO decision.case_item (tenant_id, case_id, kind, defect_id, added_by) VALUES ($1, $2, 'DEFECT', $3, $4)",
        [org.tenant, caseId, defectId, buyer.id],
      ),
    ).toBe('23514 case_item_source_asset');
    await evidence(org, buyer, caseId, { kind: 'STATEMENT', statement: 'Le contrat finit dans deux mois' });
    // Une saisie que personne n'a confirmée reste « basse » (ARB-56).
    expect(await submit('MEDIUM')).toBe('decision.not_corroborated');
    expect(await submit('LOW')).toBe('accepté');

    // Le nœud du dossier dit qui le voit : un site de l'entité ne suffit pas.
    const seenBy = (member: Member) =>
      as(org, member, (transaction, { decisions }) => listCases(transaction, decisions, { limit: 10 }));
    expect(await seenBy(elsewhere)).toEqual([]);
    expect(await refusal(() => read(org, elsewhere, caseId))).toBe('refusé');
    expect(await refusal(() => option(org, elsewhere, caseId, 'ACT'))).toBe('refusé');
    expect(await seenBy(manager)).toMatchObject([{ id: caseId, assetId: null, assetCode: null }]);

    const { version, options } = await read(org, manager, caseId);
    const inspect = options.find(({ kind }) => kind === 'INSPECT');
    if (!inspect) throw new Error('Option absente');
    await decide(org, manager, caseId, {
      kind: 'CHOICE',
      optionId: inspect.id,
      caseVersion: version,
      reason: 'Il faut comparer deux offres',
      expectedEffect: 'Deux offres écrites',
      reviewOn: dayIn(30),
      baseline,
      action: firstAction(manager.id),
    });
    expect(await read(org, manager, caseId)).toMatchObject({ status: 'DECIDED', origin: null });
  });

  it('un dossier vise un actif ou un nœud du même client, jamais les deux ni aucun', async () => {
    const org = await organization();
    const stranger = await organization();
    const assetId = await assetOf(org);
    const { defectId } = await triagedDefect(org, assetId);
    const insert = (asset: AssetId | null, node: OrgNodeId | null, defect: DefectId | null) =>
      asApp(
        org.tenant,
        'MEMBER',
        org.admin.id,
        `INSERT INTO decision.control_case (tenant_id, asset_id, org_node_id, origin_defect_id, question, due_at, opened_by)
         VALUES ($1, $2, $3, $4, 'x', now() + interval '1 day', $5)`,
        [org.tenant, asset, node, defect, org.admin.id],
      );
    expect(await insert(null, null, null)).toBe('23514 control_case_scope');
    expect(await insert(assetId, org.site, null)).toBe('23514 control_case_scope');
    expect(await insert(null, org.site, defectId)).toBe('23514 control_case_origin_asset');
    expect(await insert(null, stranger.site, null)).toBe('23503 control_case_node_fkey');
    expect(await insert(assetId, null, null)).toBe('accepté');
    const { caseId } = await open(org, org.admin, assetId, defectId);
    expect(
      await asApp(
        org.tenant,
        'MEMBER',
        org.admin.id,
        "INSERT INTO decision.case_item (tenant_id, case_id, kind, statement, added_by) VALUES ($1, $2, 'STATEMENT', 'x', $3)",
        [org.tenant, caseId, org.admin.id],
      ),
    ).toBe('23514 case_item_asset');
  });

  it('un accès support n’ouvre, n’instruit ni ne décide', async () => {
    const { org, assetId, defectId, caseId, optionOf, version } = await preparedCase();
    const support = await make.support(org.tenant, org.admin.id, null);
    const actor = support.actor.userId;
    const asSupport = (text: string, values: unknown[]) => asApp(org.tenant, 'SUPPORT', actor, text, values);
    expect(
      await asSupport(
        `INSERT INTO decision.control_case (tenant_id, asset_id, origin_defect_id, question, due_at, opened_by)
         VALUES ($1, $2, $3, 'x', now() + interval '1 day', $4)`,
        [org.tenant, assetId, defectId, actor],
      ),
    ).toBe('23514 control_case_support');
    expect(
      await asSupport("UPDATE decision.control_case SET status = 'DROPPED', status_by = $2, status_reason = 'x' WHERE id = $1", [
        caseId,
        actor,
      ]),
    ).toBe('23514 control_case_support');
    expect(
      await asSupport(
        `INSERT INTO decision.decision_option (tenant_id, case_id, kind, summary, consequences, added_by)
         VALUES ($1, $2, 'ACT', 'x', 'x', $3)`,
        [org.tenant, caseId, actor],
      ),
    ).toBe('23514 case_entry_support');
    expect(
      await asSupport(
        `INSERT INTO decision.decision (tenant_id, case_id, kind, option_id, reason, expected_effect, review_on, decided_by, case_version)
         VALUES ($1, $2, 'CHOICE', $3, 'x', 'x', current_date + 30, $4, $5)`,
        [org.tenant, caseId, optionOf('ACT'), actor, version],
      ),
    ).toBe('23514 decision_support');
  });

  it('un actif sorti ne reçoit pas de dossier', async () => {
    const org = await organization();
    const assetId = await assetOf(org);
    const { defectId } = await triagedDefect(org, assetId);
    await inTenant(app, org.tenant, async () => {
      await app.query("UPDATE assets.asset SET lifecycle = 'ACTIVE' WHERE id = $1", [assetId]);
      await app.query("UPDATE assets.asset SET lifecycle = 'RETIRED' WHERE id = $1", [assetId]);
    });
    expect(await refusal(() => open(org, org.admin, assetId, defectId))).toBe('decision.asset_retired');
  });
});
