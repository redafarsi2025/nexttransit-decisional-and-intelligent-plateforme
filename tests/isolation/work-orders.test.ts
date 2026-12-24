// Ordre de travail et remise en service signée (mission 2.4) avec la vraie base : chemin de l'annexe D, éléments de
// clôture (M-07), signature par une autre personne que le technicien (M-10, §30.9), suites sur les anomalies et
// l'immobilisation ; règles tenues par la base en SQL direct ; droits par nœud ; isolation entre clients.
import { createClass, registerAsset, type Caller as AssetsCaller } from '@nexttransit/assets';
import { openDatabase, withTenant, type Database, type TenantTransaction } from '@nexttransit/database';
import {
  AccessDenied,
  RuleViolation,
  type AssetId,
  type DefectId,
  type LegalEntityId,
  type MembershipId,
  type OrgNodeId,
  type TenantId,
  type UserId,
  type WorkOrderId,
} from '@nexttransit/domain';
import { authorize } from '@nexttransit/identity';
import {
  addFinding,
  addPart,
  declareDowntime,
  declareNoParts,
  endDowntime,
  listDefects,
  listDowntimes,
  listWorkOrders,
  moveWorkOrder,
  proposeWorkOrder,
  readWorkOrder,
  recordLabour,
  releaseWorkOrder,
  reportDefect,
  triageDefect,
  type Caller,
  type WorkOrderMove,
} from '@nexttransit/maintenance';
import { endNode } from '@nexttransit/organization';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startProductDatabase, type ProductDatabase } from './database.ts';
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
function as<T>(org: Organization, member: Member, work: (transaction: TenantTransaction, caller: Caller) => Promise<T>) {
  return withTenant(
    api,
    org.tenant,
    (transaction) => {
      const authorization = authorize(transaction, { kind: 'MEMBER', membershipId: member.id });
      return work(transaction, {
        membershipId: member.id,
        userId: member.userId,
        channel: 'web',
        self: member.id,
        can: (permission, node) => authorization.can(permission, node),
        visibleNodes: (permission) => authorization.visibleNodes(permission),
      });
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

/** Une anomalie triée de l'actif, signalée par l'administrateur, avec ou sans immobilisation. */
async function triagedDefect(
  org: Organization,
  assetId: AssetId,
  immobilize = false,
  severity: 'HIGH' | 'CRITICAL' = 'HIGH',
): Promise<DefectId> {
  const { defectId } = await as(org, org.admin, (transaction, caller) =>
    reportDefect(transaction, caller, {
      assetId,
      severity,
      description: 'Frein arrière qui grince',
      observedAt: hoursAgo(3),
      immobilize,
    }),
  );
  await as(org, org.admin, (transaction, caller) => triageDefect(transaction, caller, { defectId, severity }));
  return defectId;
}

const propose = (org: Organization, member: Member, assetId: AssetId, defectIds: DefectId[] = []) =>
  as(org, member, (transaction, caller) =>
    proposeWorkOrder(transaction, caller, { assetId, kind: 'CORRECTIVE', description: 'Changer les plaquettes', defectIds }),
  );
const move = (org: Organization, member: Member, workOrderId: WorkOrderId, to: WorkOrderMove, reason?: string) =>
  as(org, member, (transaction, caller) => moveWorkOrder(transaction, caller, { workOrderId, to, reason: reason ?? null }));
const labour = (org: Organization, member: Member, workOrderId: WorkOrderId, from = hoursAgo(2), to = hoursAgo(1)) =>
  as(org, member, (transaction, caller) => recordLabour(transaction, caller, { workOrderId, startedAt: from, endedAt: to }));
const part = (org: Organization, member: Member, workOrderId: WorkOrderId) =>
  as(org, member, (transaction, caller) =>
    addPart(transaction, caller, { workOrderId, designation: 'Plaquettes arrière', quantity: '2', supplier: 'Fournisseur fictif' }),
  );
const finding = (org: Organization, member: Member, workOrderId: WorkOrderId) =>
  as(org, member, (transaction, caller) =>
    addFinding(transaction, caller, { workOrderId, cause: 'Plaquettes usées jusqu’au métal', confidence: 'CONFIRMED' }),
  );
const release = (org: Organization, member: Member, workOrderId: WorkOrderId, exceptionReason: string | null = null) =>
  as(org, member, (transaction, caller) => releaseWorkOrder(transaction, caller, { workOrderId, exceptionReason, note: null }));
const read = (org: Organization, member: Member, workOrderId: WorkOrderId) =>
  as(org, member, (transaction, caller) => readWorkOrder(transaction, caller, workOrderId));

/** Un ordre en cours, approuvé par l'administrateur, avec le temps, la pièce et le constat du technicien. */
async function readyToVerify(org: Organization, technician: Member, assetId: AssetId, defectIds: DefectId[] = []) {
  const { workOrderId } = await propose(org, technician, assetId, defectIds);
  await move(org, org.admin, workOrderId, 'APPROVED');
  await move(org, technician, workOrderId, 'IN_PROGRESS');
  await labour(org, technician, workOrderId);
  await part(org, technician, workOrderId);
  await finding(org, technician, workOrderId);
  await move(org, technician, workOrderId, 'TO_VERIFY');
  return workOrderId;
}

const outbox = (tenant: TenantId, type: string) =>
  inTenant(owner, tenant, async () => {
    const { rows } = await owner.query<{ count: string }>('SELECT count(*) FROM events.outbox_event WHERE event_type = $1', [
      type,
    ]);
    return Number(rows[0]?.count);
  });

/** Une requête de nt_app avec l'acteur `kind`, comme le pose withTenant : ce que la base accepte, sans le module. */
const asApp = (tenant: TenantId, kind: 'MEMBER' | 'SUPPORT', actor: string, sql: string, values: unknown[] = []) =>
  refusal(() =>
    inTenant(app, tenant, async () => {
      await app.query("SELECT set_config('app.actor_kind', $1, true), set_config('app.actor_id', $2, true)", [kind, actor]);
      return app.query(sql, values);
    }),
  );

describe('de l’anomalie à la remise en service signée', () => {
  it('un parcours complet : l’ordre clos résout l’anomalie et termine l’immobilisation à la signature', async () => {
    const org = await organization();
    const assetId = await assetOf(org);
    const defectId = await triagedDefect(org, assetId, true);
    const technician = await memberWith(org, 'TECHNICIAN', org.site);
    const chief = await memberWith(org, 'WORKSHOP_MANAGER', org.site);

    const { workOrderId, number } = await propose(org, technician, assetId, [defectId]);
    expect(number).toBe(1);
    const linked = (await as(org, chief, (t, c) => listDefects(t, c, assetId, { limit: 10 })))[0];
    expect(linked).toMatchObject({ status: 'LINKED', workOrderId });
    // Le technicien n'approuve pas ; le chef d'atelier oui.
    expect(await refusal(() => move(org, technician, workOrderId, 'APPROVED'))).toBe('refusé');
    await move(org, chief, workOrderId, 'APPROVED');
    await move(org, technician, workOrderId, 'WAITING_PARTS');
    await part(org, technician, workOrderId);
    await move(org, technician, workOrderId, 'IN_PROGRESS');
    await labour(org, technician, workOrderId);
    await finding(org, technician, workOrderId);
    await move(org, technician, workOrderId, 'TO_VERIFY');
    // Le technicien ne signe pas : il n'a pas le droit, et il a travaillé sur l'ordre.
    expect(await refusal(() => release(org, technician, workOrderId))).toBe('refusé');
    expect((await listDowntimes_(org, chief, assetId))[0]?.endedAt).toBeNull();
    await release(org, chief, workOrderId);

    const detail = await read(org, chief, workOrderId);
    expect(detail).toMatchObject({
      number: 1,
      status: 'CLOSED',
      missing: [],
      workedByMe: false,
      release: { byMe: true, exceptionReason: null },
      defects: [{ id: defectId, status: 'RESOLVED' }],
      labour: [{ byMe: false }],
      parts: [{ designation: 'Plaquettes arrière', quantity: '2.000', supplier: 'Fournisseur fictif' }],
      findings: [{ cause: 'Plaquettes usées jusqu’au métal', confidence: 'CONFIRMED' }],
    });
    expect(detail.history.map(({ fromStatus, toStatus }) => `${String(fromStatus)}>${toStatus}`)).toEqual([
      'null>PROPOSED',
      'PROPOSED>APPROVED',
      'APPROVED>WAITING_PARTS',
      'WAITING_PARTS>IN_PROGRESS',
      'IN_PROGRESS>TO_VERIFY',
      'TO_VERIFY>CLOSED',
    ]);
    const [downtime] = await listDowntimes_(org, chief, assetId);
    expect(downtime?.endedAt?.getTime()).toBe(detail.release?.signedAt.getTime());
    expect(detail.closedAt?.getTime()).toBe(detail.release?.signedAt.getTime());
    for (const [type, count] of [
      ['WorkOrderProposed', 1],
      ['WorkOrderApproved', 1],
      ['WorkPaused', 1],
      ['WorkStarted', 1],
      ['WorkSubmittedForVerification', 1],
      ['WorkOrderClosed', 1],
      ['VehicleReleased', 1],
      ['DowntimeEnded', 1],
    ] as const) {
      expect([type, await outbox(org.tenant, type)]).toEqual([type, count]);
    }
    // Lire le temps d'une autre personne s'inscrit au carnet (loi 18-07).
    const logged = await inTenant(owner, org.tenant, async () => {
      const { rows } = await owner.query<{ subject_id: string }>(
        "SELECT subject_id FROM privacy.processing_activity_log WHERE purpose = 'work_order_follow_up'",
      );
      return rows.map(({ subject_id }) => subject_id);
    });
    expect(new Set(logged)).toEqual(new Set([technician.id]));
  });

  it('numéros suivis par client ; un ordre se propose seul ou depuis des anomalies triées du même actif', async () => {
    const [org, other] = [await organization(), await organization()];
    const assetId = await assetOf(org);
    const otherAsset = await assetOf(org);
    expect((await propose(org, org.admin, assetId)).number).toBe(1);
    expect((await propose(org, org.admin, assetId)).number).toBe(2);
    expect((await propose(other, other.admin, await assetOf(other))).number).toBe(1);
    const { defectId: reported } = await as(org, org.admin, (t, c) =>
      reportDefect(t, c, { assetId, severity: 'LOW', description: 'Rétroviseur fêlé', observedAt: hoursAgo(1), immobilize: false }),
    );
    expect(await refusal(() => propose(org, org.admin, assetId, [reported]))).toBe('maintenance.defect_not_triaged');
    const elsewhere = await triagedDefect(org, otherAsset);
    expect(await refusal(() => propose(org, org.admin, assetId, [elsewhere]))).toBe('maintenance.defect_not_triaged');
    const triaged = await triagedDefect(org, assetId);
    await propose(org, org.admin, assetId, [triaged]);
    // Une anomalie rattachée ne se rattache pas une seconde fois.
    expect(await refusal(() => propose(org, org.admin, assetId, [triaged]))).toBe('maintenance.defect_not_triaged');
    // Les propositions refusées n'ont pris aucun numéro.
    expect((await as(org, org.admin, (t, c) => listWorkOrders(t, c, assetId, { limit: 10 }))).map(({ number }) => number)).toEqual([
      3, 2, 1,
    ]);
  });
});

const listDowntimes_ = (org: Organization, member: Member, assetId: AssetId) =>
  as(org, member, (transaction, caller) => listDowntimes(transaction, caller, assetId, { limit: 10 }));

/** L'immobilisation ouverte de l'actif. */
async function openDowntime(org: Organization, member: Member, assetId: AssetId) {
  const open = (await listDowntimes_(org, member, assetId)).find(({ endedAt }) => endedAt === null);
  if (!open) throw new Error('Aucune immobilisation ouverte');
  return open.id;
}

describe('système touché et système réparé (mission 3.3)', () => {
  const retriage = (org: Organization, defectId: DefectId, systemCode: string | null) =>
    as(org, org.admin, (transaction, caller) => triageDefect(transaction, caller, { defectId, severity: 'HIGH', systemCode }));
  const findingOf = (org: Organization, member: Member, workOrderId: WorkOrderId, systemCode?: string | null) =>
    as(org, member, (transaction, caller) =>
      addFinding(transaction, caller, { workOrderId, cause: 'Flexible fendu', confidence: 'CONFIRMED', systemCode }),
    );
  const forceSystem = (org: Organization, defectId: DefectId) =>
    asApp(org.tenant, 'MEMBER', org.admin.id, "UPDATE maintenance.defect SET system_code = 'BODY' WHERE id = $1", [defectId]);

  it('dès le rattachement, le système de l’anomalie est figé ; une annulation le rend au tri', async () => {
    const org = await organization();
    const assetId = await assetOf(org);
    const defectId = await triagedDefect(org, assetId);
    await retriage(org, defectId, 'BRAKES');
    // Même au moment du rattachement, écrit en SQL.
    const waiting = await propose(org, org.admin, assetId);
    expect(
      await asApp(
        org.tenant,
        'MEMBER',
        org.admin.id,
        "UPDATE maintenance.defect SET status = 'LINKED', work_order_id = $1, system_code = 'BODY' WHERE id = $2",
        [waiting.workOrderId, defectId],
      ),
    ).toBe('23514 defect_transition');
    const { workOrderId } = await propose(org, org.admin, assetId, [defectId]);
    expect(await refusal(() => retriage(org, defectId, 'BODY'))).toBe('maintenance.defect_closed');
    expect(await forceSystem(org, defectId)).toBe('23514 defect_transition');
    await move(org, org.admin, workOrderId, 'CANCELLED', 'Mauvais ordre');
    await retriage(org, defectId, 'BODY');
    const [defect] = await as(org, org.admin, (transaction, caller) => listDefects(transaction, caller, assetId, { limit: 5 }));
    expect(defect?.history.map((one) => [one.toStatus, one.fromSystemCode, one.toSystemCode])).toEqual([
      ['TRIAGED', null, null],
      ['TRIAGED', null, 'BRAKES'],
      ['LINKED', 'BRAKES', 'BRAKES'],
      ['TRIAGED', 'BRAKES', 'BRAKES'],
      ['TRIAGED', 'BRAKES', 'BODY'],
    ]);
  });

  it('le constat nomme le système réparé, même différent, sans réécrire celui de l’anomalie, jusqu’à l’ordre clos', async () => {
    const org = await organization();
    const assetId = await assetOf(org);
    const technician = await memberWith(org, 'TECHNICIAN', org.site);
    const defectId = await triagedDefect(org, assetId);
    await retriage(org, defectId, 'WORK_EQUIPMENT');
    const { workOrderId } = await propose(org, technician, assetId, [defectId]);
    await move(org, org.admin, workOrderId, 'APPROVED');
    await move(org, technician, workOrderId, 'IN_PROGRESS');
    await findingOf(org, technician, workOrderId, 'HYDRAULICS');
    // Sans le champ, comme un appel d'avant la mission : non précisé.
    await findingOf(org, technician, workOrderId);
    await labour(org, technician, workOrderId);
    await part(org, technician, workOrderId);
    await move(org, technician, workOrderId, 'TO_VERIFY');
    await release(org, org.admin, workOrderId);
    expect(await read(org, technician, workOrderId)).toMatchObject({
      status: 'CLOSED',
      defects: [{ id: defectId, status: 'RESOLVED', systemCode: 'WORK_EQUIPMENT' }],
      findings: [{ systemCode: 'HYDRAULICS' }, { systemCode: null }],
    });
    expect(await forceSystem(org, defectId)).toBe('23514 defect_closed');
  });

  it('un constat refuse un code inconnu, d’une autre liste ou retiré, par le module et par la base', async () => {
    const org = await organization();
    const { workOrderId } = await propose(org, org.admin, await assetOf(org));
    await move(org, org.admin, workOrderId, 'APPROVED');
    await move(org, org.admin, workOrderId, 'IN_PROGRESS');
    await owner.query(
      `INSERT INTO packs.taxonomy_item (taxonomy, code, position, label_fr, label_ar, label_en, retired_at)
       VALUES ('ASSET_SYSTEM', 'RETIRE', 100, 'x', 'x', 'x', now() - interval '1 hour'), ('ESSAI_UNITES', 'AUTRE_LISTE', 1, 'x', 'x', 'x', NULL)`,
    );
    for (const [code, rule] of [
      ['INCONNU', '23503 repair_finding_system_fkey'],
      ['AUTRE_LISTE', '23503 repair_finding_system_fkey'],
      ['RETIRE', '23514 asset_system_retired'],
    ] as const) {
      expect(await refusal(() => findingOf(org, org.admin, workOrderId, code)), code).toBe('maintenance.system_unknown');
      expect(
        await asApp(
          org.tenant,
          'MEMBER',
          org.admin.id,
          `INSERT INTO maintenance.repair_finding (tenant_id, work_order_id, cause, causal_confidence, system_code, recorded_by)
           VALUES ($1, $2, 'x', 'UNKNOWN', $3, $4)`,
          [org.tenant, workOrderId, code, org.admin.id],
        ),
        code,
      ).toBe(rule);
    }
    const elsewhere = () =>
      inTenant(owner, org.tenant, () =>
        owner.query(
          `INSERT INTO maintenance.repair_finding
             (tenant_id, work_order_id, cause, causal_confidence, system_taxonomy, system_code, recorded_by)
           VALUES ($1, $2, 'x', 'UNKNOWN', 'ESSAI_UNITES', 'AUTRE_LISTE', $3)`,
          [org.tenant, workOrderId, org.admin.id],
        ),
      );
    expect(await refusal(elsewhere)).toBe('23514 repair_finding_system_taxonomy');
    expect((await read(org, org.admin, workOrderId)).findings).toEqual([]);
  });
});

describe('chemin de l’annexe D et éléments de clôture (M-07)', () => {
  it('proposer la fin demande le temps, les pièces ou « aucune pièce », et le constat', async () => {
    const org = await organization();
    const assetId = await assetOf(org);
    const { workOrderId } = await propose(org, org.admin, assetId);
    await move(org, org.admin, workOrderId, 'APPROVED');
    await move(org, org.admin, workOrderId, 'IN_PROGRESS');
    expect(await refusal(() => move(org, org.admin, workOrderId, 'TO_VERIFY'))).toBe('maintenance.work_order_incomplete');
    expect((await read(org, org.admin, workOrderId)).missing).toEqual(['LABOUR', 'PARTS', 'FINDING']);
    await labour(org, org.admin, workOrderId);
    await finding(org, org.admin, workOrderId);
    expect((await read(org, org.admin, workOrderId)).missing).toEqual(['PARTS']);
    // La base tient la règle même sans le module.
    expect(
      await asApp(org.tenant, 'MEMBER', org.admin.id, "UPDATE maintenance.work_order SET status = 'TO_VERIFY', status_by = $2 WHERE id = $1", [
        workOrderId,
        org.admin.id,
      ]),
    ).toBe('23514 work_order_incomplete');
    expect(
      await refusal(() => as(org, org.admin, (t, c) => declareNoParts(t, c, { workOrderId, reason: '   ' }))),
    ).toBe('maintenance.reason_required');
    await as(org, org.admin, (t, c) => declareNoParts(t, c, { workOrderId, reason: 'Réglage seulement' }));
    expect(await refusal(() => part(org, org.admin, workOrderId))).toBe('maintenance.no_parts_declared');
    expect(
      await asApp(
        org.tenant,
        'MEMBER',
        org.admin.id,
        "INSERT INTO maintenance.part_requirement (tenant_id, work_order_id, designation, quantity, recorded_by) VALUES ($1, $2, 'x', 1, $3)",
        [org.tenant, workOrderId, org.admin.id],
      ),
    ).toBe('23514 work_entry_no_parts');
    await move(org, org.admin, workOrderId, 'TO_VERIFY');
    // Après la proposition de fin, plus aucune saisie.
    expect(await refusal(() => labour(org, org.admin, workOrderId))).toBe('maintenance.work_order_not_open');
    expect(await refusal(() => finding(org, org.admin, workOrderId))).toBe('maintenance.work_order_not_open');
  });

  it('« aucune pièce » se refuse quand une pièce est déjà saisie ; une quantité nulle se refuse', async () => {
    const org = await organization();
    const { workOrderId } = await propose(org, org.admin, await assetOf(org));
    await move(org, org.admin, workOrderId, 'APPROVED');
    await move(org, org.admin, workOrderId, 'IN_PROGRESS');
    expect(
      await refusal(() =>
        as(org, org.admin, (t, c) => addPart(t, c, { workOrderId, designation: 'Filtre', quantity: '0.000', supplier: null })),
      ),
    ).toBe('maintenance.quantity_invalid');
    await part(org, org.admin, workOrderId);
    expect(
      await refusal(() => as(org, org.admin, (t, c) => declareNoParts(t, c, { workOrderId, reason: 'Aucune' }))),
    ).toBe('maintenance.parts_exist');
    expect(
      await asApp(org.tenant, 'MEMBER', org.admin.id, "UPDATE maintenance.work_order SET no_parts_reason = 'Aucune', no_parts_by = $2 WHERE id = $1", [
        workOrderId,
        org.admin.id,
      ]),
    ).toBe('23514 work_order_parts_exist');
  });

  it('chemins refusés, motifs obligatoires, clôture seulement par la signature, ordre clos figé', async () => {
    const org = await organization();
    const assetId = await assetOf(org);
    const { workOrderId } = await propose(org, org.admin, assetId);
    expect(await refusal(() => move(org, org.admin, workOrderId, 'IN_PROGRESS'))).toBe('maintenance.work_order_transition');
    expect(await refusal(() => move(org, org.admin, workOrderId, 'CANCELLED'))).toBe('maintenance.reason_required');
    expect(
      await asApp(org.tenant, 'MEMBER', org.admin.id, "UPDATE maintenance.work_order SET status = 'CANCELLED', status_by = $2 WHERE id = $1", [
        workOrderId,
        org.admin.id,
      ]),
    ).toBe('23514 work_order_transition_justified');
    const ready = await readyToVerify(org, org.admin, assetId);
    // Fermer sans la signature : refusé par la base.
    expect(
      await asApp(org.tenant, 'MEMBER', org.admin.id, "UPDATE maintenance.work_order SET status = 'CLOSED', status_by = $2 WHERE id = $1", [
        ready,
        org.admin.id,
      ]),
    ).toBe('23514 work_order_release_required');
    // Vérification échouée : retour en cours, avec motif.
    expect(await refusal(() => move(org, org.admin, ready, 'IN_PROGRESS'))).toBe('maintenance.reason_required');
    await move(org, org.admin, ready, 'IN_PROGRESS', 'Bruit encore présent à l’essai');
    await move(org, org.admin, ready, 'TO_VERIFY');
    const chief = await memberWith(org, 'WORKSHOP_MANAGER', null);
    await release(org, chief, ready);
    expect(await refusal(() => move(org, org.admin, ready, 'CANCELLED', 'Trop tard'))).toBe('maintenance.work_order_closed');
    expect(await refusal(() => release(org, chief, ready))).toBe('maintenance.work_order_closed');
    expect(
      await asApp(org.tenant, 'MEMBER', org.admin.id, "UPDATE maintenance.work_order SET status = 'IN_PROGRESS', status_by = $2, status_reason = 'x' WHERE id = $1", [
        ready,
        org.admin.id,
      ]),
    ).toBe('23514 work_order_closed');
    const history = (await read(org, chief, ready)).history;
    expect(history.find(({ fromStatus, toStatus }) => fromStatus === 'TO_VERIFY' && toStatus === 'IN_PROGRESS')?.reason).toBe(
      'Bruit encore présent à l’essai',
    );
    expect(await outbox(org.tenant, 'WorkStarted')).toBe(2);
  });

  it('une annulation, avec motif, rend les anomalies au tri pour un autre ordre', async () => {
    const org = await organization();
    const assetId = await assetOf(org);
    const defectId = await triagedDefect(org, assetId);
    const { workOrderId } = await propose(org, org.admin, assetId, [defectId]);
    await move(org, org.admin, workOrderId, 'CANCELLED', 'Doublon d’un ordre déjà ouvert');
    const [defect] = await as(org, org.admin, (t, c) => listDefects(t, c, assetId, { limit: 10 }));
    expect(defect).toMatchObject({ status: 'TRIAGED', workOrderId: null });
    expect(defect?.history.map(({ toStatus }) => toStatus)).toEqual(['TRIAGED', 'LINKED', 'TRIAGED']);
    expect((await propose(org, org.admin, assetId, [defectId])).number).toBe(2);
    expect(await outbox(org.tenant, 'WorkOrderCancelled')).toBe(1);
  });
});

describe('remise en service signée par une autre personne (M-10, §30.9)', () => {
  it('celui qui a saisi du temps ne signe qu’avec un motif d’exception, gardé et visible', async () => {
    const org = await organization();
    const assetId = await assetOf(org);
    const chief = await memberWith(org, 'WORKSHOP_MANAGER', org.site);
    const workOrderId = await readyToVerify(org, chief, assetId);
    expect(await refusal(() => release(org, chief, workOrderId))).toBe('maintenance.own_work');
    // La base tient la règle même sans le module.
    expect(
      await asApp(org.tenant, 'MEMBER', chief.id, 'INSERT INTO maintenance.technical_release (tenant_id, work_order_id, signed_by) VALUES ($1, $2, $3)', [
        org.tenant,
        workOrderId,
        chief.id,
      ]),
    ).toBe('23514 technical_release_own_work');
    // Une autre personne n'a pas besoin d'exception, et n'en donne pas sans raison.
    expect(await refusal(() => release(org, org.admin, workOrderId, 'Personne d’autre'))).toBe('maintenance.needless_exception');
    await release(org, chief, workOrderId, 'Seul technicien habilité sur le site ce jour');
    const detail = await read(org, org.admin, workOrderId);
    expect(detail.release).toMatchObject({ byMe: false, exceptionReason: 'Seul technicien habilité sur le site ce jour' });
    const [released] = await inTenant(owner, org.tenant, async () => {
      const { rows } = await owner.query<{ payload: { withException: boolean } }>(
        "SELECT payload FROM events.outbox_event WHERE event_type = 'VehicleReleased'",
      );
      return rows;
    });
    expect(released?.payload.withException).toBe(true);
  });

  it('la signature vise un ordre « À vérifier », par l’acteur de la transaction', async () => {
    const org = await organization();
    const assetId = await assetOf(org);
    const { workOrderId } = await propose(org, org.admin, assetId);
    const chief = await memberWith(org, 'WORKSHOP_MANAGER', null);
    expect(await refusal(() => release(org, chief, workOrderId))).toBe('maintenance.work_order_transition');
    expect(
      await asApp(org.tenant, 'MEMBER', chief.id, 'INSERT INTO maintenance.technical_release (tenant_id, work_order_id, signed_by) VALUES ($1, $2, $3)', [
        org.tenant,
        workOrderId,
        chief.id,
      ]),
    ).toBe('23514 technical_release_status');
    const ready = await readyToVerify(org, org.admin, assetId);
    expect(
      await asApp(org.tenant, 'MEMBER', chief.id, 'INSERT INTO maintenance.technical_release (tenant_id, work_order_id, signed_by) VALUES ($1, $2, $3)', [
        org.tenant,
        ready,
        org.admin.id,
      ]),
    ).toBe('23514 technical_release_actor');
  });
});

describe('immobilisation et ordres ouverts', () => {
  it('une immobilisation ne se termine pas directement tant qu’un ordre de l’actif est ouvert ; la dernière signature la termine', async () => {
    const org = await organization();
    const assetId = await assetOf(org);
    const chief = await memberWith(org, 'WORKSHOP_MANAGER', null);
    const defectId = await triagedDefect(org, assetId, true);
    const downtimeId = await openDowntime(org, chief, assetId);
    const first = await readyToVerify(org, org.admin, assetId, [defectId]);
    const second = await readyToVerify(org, org.admin, assetId);
    expect(
      await refusal(() => as(org, chief, (t, c) => endDowntime(t, c, { downtimeId, endedAt: new Date() }))),
    ).toBe('maintenance.downtime_work_order_open');
    // La base tient la règle même sans le module.
    expect(
      await asApp(org.tenant, 'MEMBER', chief.id, 'UPDATE maintenance.downtime_event SET ended_at = now(), ended_by = $2 WHERE id = $1', [
        downtimeId,
        chief.id,
      ]),
    ).toBe('23514 downtime_event_work_order_open');
    await release(org, chief, first);
    expect((await listDowntimes_(org, chief, assetId))[0]?.endedAt).toBeNull();
    await release(org, chief, second);
    expect((await listDowntimes_(org, chief, assetId))[0]?.endedAt).not.toBeNull();
    expect(await outbox(org.tenant, 'DowntimeEnded')).toBe(1);
    // Sans ordre ouvert, la remise en service directe de la mission 2.3 reste permise.
    const other = await assetOf(org);
    const declared = await as(org, org.admin, (t, c) =>
      declareDowntime(t, c, { assetId: other, cause: 'BREAKDOWN', startedAt: hoursAgo(1), plannedEndAt: null, note: 'Pneu crevé' }),
    );
    await as(org, chief, (t, c) => endDowntime(t, c, { downtimeId: declared, endedAt: new Date() }));
  });

  it('signer un ordre sans rapport ne termine pas l’immobilisation due à une autre anomalie', async () => {
    const org = await organization();
    const assetId = await assetOf(org);
    const chief = await memberWith(org, 'WORKSHOP_MANAGER', null);
    const brakes = await triagedDefect(org, assetId, true);
    const other = await triagedDefect(org, assetId);
    // Un ordre sans anomalie, puis un ordre pour l'autre anomalie : l'actif reste immobilisé.
    await release(org, chief, await readyToVerify(org, org.admin, assetId));
    await release(org, chief, await readyToVerify(org, org.admin, assetId, [other]));
    expect((await listDowntimes_(org, chief, assetId))[0]?.endedAt).toBeNull();
    expect(await outbox(org.tenant, 'DowntimeEnded')).toBe(0);
    // L'ordre qui répare la cause la termine.
    const repair = await readyToVerify(org, org.admin, assetId, [brakes]);
    await release(org, chief, repair);
    expect((await listDowntimes_(org, chief, assetId))[0]?.endedAt?.getTime()).toBe(
      (await read(org, chief, repair)).release?.signedAt.getTime(),
    );
    expect(await outbox(org.tenant, 'DowntimeEnded')).toBe(1);
  });

  it.each([
    ['panne déclarée sans anomalie', 'BREAKDOWN'],
    ['créneau d’atelier planifié', 'WORKSHOP_SLOT'],
    ['contrôle légal planifié', 'LEGAL_INSPECTION'],
  ] as const)('%s : la signature la laisse ouverte, la fin directe reste possible ensuite', async (_, cause) => {
    const org = await organization();
    const assetId = await assetOf(org);
    const chief = await memberWith(org, 'WORKSHOP_MANAGER', null);
    const downtimeId = await as(org, org.admin, (t, c) =>
      declareDowntime(t, c, {
        assetId,
        cause,
        startedAt: hoursAgo(1),
        plannedEndAt: cause === 'BREAKDOWN' ? null : new Date(Date.now() + 3_600_000),
        note: 'Motif fictif',
      }),
    );
    const defectId = await triagedDefect(org, assetId);
    await release(org, chief, await readyToVerify(org, org.admin, assetId, [defectId]));
    expect((await listDowntimes_(org, chief, assetId))[0]?.endedAt).toBeNull();
    await as(org, chief, (t, c) => endDowntime(t, c, { downtimeId, endedAt: new Date() }));
    expect((await listDowntimes_(org, chief, assetId))[0]?.endedAt).not.toBeNull();
  });
});

describe('ce qui reste ouvert après une signature', () => {
  it('une autre anomalie critique non résolue garde l’actif immobilisé, jusqu’à la décision d’une personne', async () => {
    const org = await organization();
    const assetId = await assetOf(org);
    const chief = await memberWith(org, 'WORKSHOP_MANAGER', null);
    const cause = await triagedDefect(org, assetId, true, 'CRITICAL');
    await triagedDefect(org, assetId, false, 'CRITICAL');
    await release(org, chief, await readyToVerify(org, org.admin, assetId, [cause]));
    const downtimeId = await openDowntime(org, chief, assetId);
    expect(await outbox(org.tenant, 'DowntimeEnded')).toBe(0);
    await as(org, chief, (t, c) => endDowntime(t, c, { downtimeId, endedAt: new Date() }));
    expect(await outbox(org.tenant, 'DowntimeEnded')).toBe(1);
  });

  it('un arrêt planifié reste ouvert même s’il porte l’anomalie réparée', async () => {
    const org = await organization();
    const assetId = await assetOf(org);
    const chief = await memberWith(org, 'WORKSHOP_MANAGER', null);
    const defectId = await triagedDefect(org, assetId);
    expect(
      await asApp(
        org.tenant,
        'MEMBER',
        org.admin.id,
        `INSERT INTO maintenance.downtime_event (tenant_id, asset_id, cause, started_at, planned_end_at, defect_id, declared_by)
         VALUES ($1, $2, 'WORKSHOP_SLOT', $3, $4, $5, $6)`,
        [org.tenant, assetId, hoursAgo(1), hoursAgo(-1), defectId, org.admin.id],
      ),
    ).toBe('accepté');
    await release(org, chief, await readyToVerify(org, org.admin, assetId, [defectId]));
    expect(await openDowntime(org, chief, assetId)).toBeDefined();
  });
});

describe('deux gestes au même moment', () => {
  const sign = (client: pg.Client, org: Organization, workOrderId: WorkOrderId, signer: Member) =>
    client.query('INSERT INTO maintenance.technical_release (tenant_id, work_order_id, signed_by) VALUES ($1, $2, $3)', [
      org.tenant,
      workOrderId,
      signer.id,
    ]);

  it('deux signatures sur un actif : la seconde voit la première et termine la panne', async () => {
    const org = await organization();
    const assetId = await assetOf(org);
    const chief = await memberWith(org, 'WORKSHOP_MANAGER', null);
    const cause = await triagedDefect(org, assetId, true);
    const first = await readyToVerify(org, org.admin, assetId, [cause]);
    const second = await readyToVerify(org, org.admin, assetId);
    await race(
      owner,
      (hold) =>
        inTenant(app, org.tenant, async () => {
          await sign(app, org, first, chief);
          await hold();
        }),
      () => inTenant(other, org.tenant, () => sign(other, org, second, chief)),
    );
    expect((await listDowntimes_(org, chief, assetId))[0]?.endedAt).not.toBeNull();
  });

  it('deux saisies du même temps par la même personne : une seule reste', async () => {
    const org = await organization();
    const { workOrderId } = await propose(org, org.admin, await assetOf(org));
    await move(org, org.admin, workOrderId, 'APPROVED');
    await move(org, org.admin, workOrderId, 'IN_PROGRESS');
    const [from, to] = [hoursAgo(2), hoursAgo(1)];
    const enter = (client: pg.Client) =>
      client.query(
        'INSERT INTO maintenance.labour_entry (tenant_id, work_order_id, started_at, ended_at, recorded_by) VALUES ($1, $2, $3, $4, $5)',
        [org.tenant, workOrderId, from, to, org.admin.id],
      );
    const second = await race(
      owner,
      (hold) =>
        inTenant(app, org.tenant, async () => {
          await enter(app);
          await hold();
        }),
      () => refusal(() => inTenant(other, org.tenant, () => enter(other))),
    );
    expect(second).toBe('23514 labour_entry_overlap');
  });

  it('un rattachement pendant une approbation attend, puis se refuse', async () => {
    const org = await organization();
    const assetId = await assetOf(org);
    const defectId = await triagedDefect(org, assetId);
    const { workOrderId } = await propose(org, org.admin, assetId);
    const second = await race(
      owner,
      (hold) =>
        inTenant(app, org.tenant, async () => {
          await app.query("UPDATE maintenance.work_order SET status = 'APPROVED', status_by = $2 WHERE id = $1", [
            workOrderId,
            org.admin.id,
          ]);
          await hold();
        }),
      () =>
        refusal(() =>
          inTenant(other, org.tenant, () =>
            other.query("UPDATE maintenance.defect SET status = 'LINKED', work_order_id = $2 WHERE id = $1", [defectId, workOrderId]),
          ),
        ),
    );
    expect(second).toBe('23514 defect_transition');
  });
});

describe('règles tenues par la base, en SQL direct', () => {
  const insertLabour =
    'INSERT INTO maintenance.labour_entry (tenant_id, work_order_id, started_at, ended_at, recorded_by) VALUES ($1, $2, $3, $4, $5)';

  it('le temps saisi : ni futur, ni inversé, ni de plus d’un jour, ni deux fois, ni hors du travail', async () => {
    const org = await organization();
    const assetId = await assetOf(org);
    const { workOrderId } = await propose(org, org.admin, assetId);
    const me = org.admin;
    const direct = (from: Date, to: Date) =>
      asApp(org.tenant, 'MEMBER', me.id, insertLabour, [org.tenant, workOrderId, from, to, me.id]);
    expect(await direct(hoursAgo(2), hoursAgo(1))).toBe('23514 work_entry_status');
    await move(org, me, workOrderId, 'APPROVED');
    await move(org, me, workOrderId, 'IN_PROGRESS');
    expect(await direct(hoursAgo(1), hoursAgo(-1))).toBe('23514 work_entry_future');
    expect(await direct(hoursAgo(1), hoursAgo(2))).toBe('23514 labour_entry_order_check');
    expect(await direct(hoursAgo(26), hoursAgo(1))).toBe('23514 labour_entry_duration_check');
    expect(await refusal(() => labour(org, me, workOrderId, hoursAgo(26), hoursAgo(1)))).toBe('maintenance.labour_too_long');
    const [from, to] = [hoursAgo(4), hoursAgo(2)];
    await labour(org, me, workOrderId, from, to);
    expect(await direct(from, to)).toBe('23514 labour_entry_overlap');
    expect(await refusal(() => labour(org, me, workOrderId, hoursAgo(3), hoursAgo(1)))).toBe('maintenance.labour_overlap');
    // Deux périodes qui se touchent se suivent ; une autre personne travaille en même temps.
    await labour(org, me, workOrderId, to, hoursAgo(1));
    const technician = await memberWith(org, 'TECHNICIAN', null);
    await labour(org, technician, workOrderId, from, to);
    expect((await read(org, me, workOrderId)).labour).toHaveLength(3);
  });

  it('une anomalie se rattache seulement à un ordre « Proposé »', async () => {
    const org = await organization();
    const assetId = await assetOf(org);
    const defectId = await triagedDefect(org, assetId);
    const link = (workOrderId: WorkOrderId) =>
      asApp(org.tenant, 'MEMBER', org.admin.id, "UPDATE maintenance.defect SET status = 'LINKED', work_order_id = $2 WHERE id = $1", [
        defectId,
        workOrderId,
      ]);
    const { workOrderId } = await propose(org, org.admin, assetId);
    await move(org, org.admin, workOrderId, 'APPROVED');
    expect(await link(workOrderId)).toBe('23514 defect_transition');
    expect(await link(await readyToVerify(org, org.admin, assetId))).toBe('23514 defect_transition');
  });

  it('un ordre naît « Proposé », par son auteur ; seul l’acteur change son état ; pas d’exception sans raison', async () => {
    const org = await organization();
    const assetId = await assetOf(org);
    const chief = await memberWith(org, 'WORKSHOP_MANAGER', null);
    expect(
      await asApp(
        org.tenant,
        'MEMBER',
        chief.id,
        "INSERT INTO maintenance.work_order (tenant_id, asset_id, kind, description, proposed_by) VALUES ($1, $2, 'CORRECTIVE', 'x', $3)",
        [org.tenant, assetId, org.admin.id],
      ),
    ).toBe('23514 work_order_actor');
    const { workOrderId } = await propose(org, org.admin, assetId);
    expect(
      await asApp(org.tenant, 'MEMBER', chief.id, "UPDATE maintenance.work_order SET status = 'APPROVED', status_by = $2 WHERE id = $1", [
        workOrderId,
        org.admin.id,
      ]),
    ).toBe('23514 work_order_actor');
    expect(
      await asApp(org.tenant, 'MEMBER', chief.id, "UPDATE maintenance.work_order SET status = 'IN_PROGRESS', status_by = $2 WHERE id = $1", [
        workOrderId,
        chief.id,
      ]),
    ).toBe('23514 work_order_transition');
    // nt_app ne peut pas donner un état à la création : droit de colonne refusé, avant le déclencheur.
    expect(
      await asApp(
        org.tenant,
        'MEMBER',
        chief.id,
        "INSERT INTO maintenance.work_order (tenant_id, asset_id, kind, description, proposed_by, status) VALUES ($1, $2, 'CORRECTIVE', 'x', $3, 'APPROVED')",
        [org.tenant, assetId, chief.id],
      ),
    ).toBe('42501');
    expect(
      await refusal(() =>
        inTenant(owner, org.tenant, () =>
          owner.query(
            "INSERT INTO maintenance.work_order (tenant_id, asset_id, kind, description, proposed_by, status) VALUES ($1, $2, 'CORRECTIVE', 'x', $3, 'APPROVED')",
            [org.tenant, assetId, chief.id],
          ),
        ),
      ),
    ).toBe('23514 work_order_new');
    const ready = await readyToVerify(org, org.admin, assetId);
    expect(
      await asApp(
        org.tenant,
        'MEMBER',
        chief.id,
        "INSERT INTO maintenance.technical_release (tenant_id, work_order_id, signed_by, exception_reason) VALUES ($1, $2, $3, 'Sans objet')",
        [org.tenant, ready, chief.id],
      ),
    ).toBe('23514 technical_release_needless_exception');
  });
});

describe('droits et isolation', () => {
  it('le temps passé se lit par l’atelier du site seulement ; hors de l’atelier, rien ne s’inscrit au carnet', async () => {
    const org = await organization();
    const technician = await memberWith(org, 'TECHNICIAN', org.site);
    const workOrderId = await readyToVerify(org, technician, await assetOf(org));
    const readings = () =>
      inTenant(owner, org.tenant, async () => {
        const { rows } = await owner.query<{ count: string }>(
          "SELECT count(*) FROM privacy.processing_activity_log WHERE purpose = 'work_order_follow_up'",
        );
        return Number(rows[0]?.count);
      });
    for (const role of ['OPERATOR', 'FLEET_MANAGER']) {
      const detail = await read(org, await memberWith(org, role, org.site), workOrderId);
      expect([role, detail.labour, detail.workedByMe]).toEqual([role, null, false]);
    }
    // Technicien sur un autre site, opérateur sur celui-ci : l'atelier d'ailleurs n'est pas celui de l'actif.
    const visitor = await memberWith(org, 'OPERATOR', org.site);
    await make.role(org.tenant, visitor.id, 'TECHNICIAN', org.otherSite);
    expect((await read(org, visitor, workOrderId)).labour).toBeNull();
    expect(await readings()).toBe(0);
    for (const role of ['TECHNICIAN', 'WORKSHOP_MANAGER', 'TENANT_ADMIN']) {
      const detail = await read(org, await memberWith(org, role, org.site), workOrderId);
      expect([role, detail.labour?.length, detail.labour?.[0]?.byMe]).toEqual([role, 1, false]);
    }
    expect(await readings()).toBe(3);
    expect(await read(org, technician, workOrderId)).toMatchObject({ workedByMe: true, labour: [{ byMe: true }] });
    // Sorti de l'atelier, le technicien ne lit plus le temps, mais l'ordre dit encore qu'il y a travaillé.
    await inTenant(owner, org.tenant, () =>
      owner.query('UPDATE iam.role_assignment SET valid_to = now() WHERE membership_id = $1', [technician.id]),
    );
    await make.role(org.tenant, technician.id, 'OPERATOR', org.site);
    expect(await read(org, technician, workOrderId)).toMatchObject({ workedByMe: true, labour: null });
  });

  it('sur un site fermé, l’atelier lit encore le temps passé ; l’opérateur, toujours pas', async () => {
    const org = await organization();
    const chief = await memberWith(org, 'WORKSHOP_MANAGER', org.site);
    const operator = await memberWith(org, 'OPERATOR', org.site);
    const workOrderId = await readyToVerify(org, org.admin, await assetOf(org));
    await as(org, org.admin, (t, c) => endNode(t, c as never, org.site));
    expect((await read(org, chief, workOrderId)).labour).toHaveLength(1);
    expect((await read(org, operator, workOrderId)).labour).toBeNull();
  });

  it('suit les rôles et la portée du site de l’actif', async () => {
    const org = await organization();
    const assetId = await assetOf(org);
    const elsewhere = await memberWith(org, 'WORKSHOP_MANAGER', org.otherSite);
    const operator = await memberWith(org, 'OPERATOR', org.site);
    const fleet = await memberWith(org, 'FLEET_MANAGER', org.site);
    expect(await refusal(() => propose(org, elsewhere, assetId))).toBe('refusé');
    expect(await refusal(() => propose(org, operator, assetId))).toBe('refusé');
    const { workOrderId } = await propose(org, fleet, assetId);
    expect(await refusal(() => move(org, fleet, workOrderId, 'APPROVED'))).toBe('refusé');
    expect(await refusal(() => read(org, elsewhere, workOrderId))).toBe('refusé');
    expect(await as(org, elsewhere, (t, c) => listWorkOrders(t, c, assetId, { limit: 10 }))).toEqual([]);
    // L'opérateur suit l'état de son actif.
    expect((await read(org, operator, workOrderId)).status).toBe('PROPOSED');
  });

  it('un autre client ne lit ni ne touche un ordre, même avec son identifiant', async () => {
    const [victim, intruder] = [await organization(), await organization()];
    const assetId = await assetOf(victim);
    const { workOrderId } = await propose(victim, victim.admin, assetId);
    await move(victim, victim.admin, workOrderId, 'APPROVED');
    await move(victim, victim.admin, workOrderId, 'IN_PROGRESS');
    expect(await refusal(() => read(intruder, intruder.admin, workOrderId))).toBe('refusé');
    expect(await refusal(() => propose(intruder, intruder.admin, assetId))).toBe('refusé');
    expect(await refusal(() => move(intruder, intruder.admin, workOrderId, 'CANCELLED', 'Intrus'))).toBe('refusé');
    expect(await refusal(() => labour(intruder, intruder.admin, workOrderId))).toBe('refusé');
    expect(await refusal(() => part(intruder, intruder.admin, workOrderId))).toBe('refusé');
    expect(await refusal(() => finding(intruder, intruder.admin, workOrderId))).toBe('refusé');
    expect(await refusal(() => release(intruder, intruder.admin, workOrderId))).toBe('refusé');
    expect(await as(intruder, intruder.admin, (t, c) => listWorkOrders(t, c, assetId, { limit: 10 }))).toEqual([]);
    const detail = await read(victim, victim.admin, workOrderId);
    expect(detail).toMatchObject({ status: 'IN_PROGRESS', labour: [], parts: [], findings: [] });
  });

  it('l’historique s’écrit par la base seulement ; le temps est celui de l’acteur ; un accès support n’écrit pas', async () => {
    const org = await organization();
    const assetId = await assetOf(org);
    const { workOrderId } = await propose(org, org.admin, assetId);
    expect(
      await asApp(
        org.tenant,
        'MEMBER',
        org.admin.id,
        "INSERT INTO maintenance.work_order_transition (tenant_id, work_order_id, from_status, to_status, actor_id) VALUES ($1, $2, 'PROPOSED', 'CLOSED', $3)",
        [org.tenant, workOrderId, org.admin.id],
      ),
    ).toBe('42501 work_order_transition_direct');
    expect(
      await asApp(org.tenant, 'MEMBER', org.admin.id, "UPDATE maintenance.work_order SET description = 'autre' WHERE id = $1", [
        workOrderId,
      ]),
    ).toBe('42501');
    expect(await asApp(org.tenant, 'MEMBER', org.admin.id, 'DELETE FROM maintenance.work_order WHERE id = $1', [workOrderId])).toBe(
      '42501',
    );
    await move(org, org.admin, workOrderId, 'APPROVED');
    await move(org, org.admin, workOrderId, 'IN_PROGRESS');
    const technician = await memberWith(org, 'TECHNICIAN', null);
    expect(
      await asApp(
        org.tenant,
        'MEMBER',
        org.admin.id,
        'INSERT INTO maintenance.labour_entry (tenant_id, work_order_id, started_at, ended_at, recorded_by) VALUES ($1, $2, $3, $4, $5)',
        [org.tenant, workOrderId, hoursAgo(2), hoursAgo(1), technician.id],
      ),
    ).toBe('23514 work_entry_actor');
    expect(
      await refusal(() => labour(org, org.admin, workOrderId, hoursAgo(1), new Date(Date.now() + 3_600_000))),
    ).toBe('maintenance.date_future');
    expect(await refusal(() => labour(org, org.admin, workOrderId, hoursAgo(1), hoursAgo(2)))).toBe(
      'maintenance.labour_end_before_start',
    );
    const support = await make.support(org.tenant, org.admin.id, null);
    const actor = support.actor.userId;
    const asSupport = (sql: string, values: unknown[]) => asApp(org.tenant, 'SUPPORT', actor, sql, values);
    expect(
      await asSupport('INSERT INTO maintenance.work_order (tenant_id, asset_id, kind, description, proposed_by) VALUES ($1, $2, $3, $4, $5)', [
        org.tenant,
        assetId,
        'CORRECTIVE',
        'x',
        actor,
      ]),
    ).toBe('23514 work_order_support');
    expect(
      await asSupport("UPDATE maintenance.work_order SET status = 'CANCELLED', status_by = $2, status_reason = 'x' WHERE id = $1", [
        workOrderId,
        actor,
      ]),
    ).toBe('23514 work_order_support');
    expect(
      await asSupport(
        'INSERT INTO maintenance.repair_finding (tenant_id, work_order_id, cause, causal_confidence, recorded_by) VALUES ($1, $2, $3, $4, $5)',
        [org.tenant, workOrderId, 'x', 'UNKNOWN', actor],
      ),
    ).toBe('23514 work_entry_support');
    expect(
      await asSupport('INSERT INTO maintenance.technical_release (tenant_id, work_order_id, signed_by) VALUES ($1, $2, $3)', [
        org.tenant,
        workOrderId,
        actor,
      ]),
    ).toBe('23514 technical_release_support');
  });

  it('un actif sorti ne reçoit pas d’ordre, même écrit en SQL', async () => {
    const org = await organization();
    const assetId = await assetOf(org);
    await inTenant(app, org.tenant, async () => {
      await app.query("UPDATE assets.asset SET lifecycle = 'ACTIVE' WHERE id = $1", [assetId]);
      await app.query("UPDATE assets.asset SET lifecycle = 'RETIRED' WHERE id = $1", [assetId]);
    });
    expect(await refusal(() => propose(org, org.admin, assetId))).toBe('maintenance.asset_retired');
    expect(
      await asApp(org.tenant, 'MEMBER', org.admin.id, 'INSERT INTO maintenance.work_order (tenant_id, asset_id, kind, description, proposed_by) VALUES ($1, $2, $3, $4, $5)', [
        org.tenant,
        assetId,
        'CORRECTIVE',
        'x',
        org.admin.id,
      ]),
    ).toBe('23514 work_order_asset_retired');
  });
});
