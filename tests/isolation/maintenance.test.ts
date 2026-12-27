// Anomalies et immobilisations (mission 2.3) avec la vraie base : signalement sans télématique, tri, rejet,
// immobilisation et remise en service ; règles tenues par la base ; droits par nœud ; isolation entre clients.
import { createClass, registerAsset, type Caller as AssetsCaller } from '@nexttransit/assets';
import { openDatabase, withTenant, type Database, type TenantTransaction } from '@nexttransit/database';
import {
  AccessDenied,
  RuleViolation,
  type AssetId,
  type DefectId,
  type DowntimeEventId,
  type LegalEntityId,
  type MembershipId,
  type OrgNodeId,
  type TenantId,
  type UserId,
} from '@nexttransit/domain';
import { authorize } from '@nexttransit/identity';
import {
  declareDowntime,
  endDowntime,
  listDefects,
  listDowntimes,
  listSystems,
  rejectDefect,
  reportDefect,
  triageDefect,
  type Caller,
  type NewDefect,
} from '@nexttransit/maintenance';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { root } from '../../tools/database.ts';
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

/** Un actif d'un site du client, à kilomètres, saisi par l'administrateur avec le module Actifs. */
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

const defectOf = (assetId: AssetId, more: Partial<NewDefect> = {}): NewDefect => ({
  assetId,
  severity: 'HIGH',
  description: 'Fuite d’huile sous le moteur\nvue au départ',
  observedAt: hoursAgo(2),
  immobilize: false,
  ...more,
});

const report = (org: Organization, member: Member, defect: NewDefect) =>
  as(org, member, (transaction, caller) => reportDefect(transaction, caller, defect));
const triage = (org: Organization, member: Member, defectId: DefectId, severity: NewDefect['severity'], reason?: string) =>
  as(org, member, (transaction, caller) => triageDefect(transaction, caller, { defectId, severity, reason: reason ?? null }));
const defects = (org: Organization, member: Member, assetId: AssetId) =>
  as(org, member, (transaction, caller) => listDefects(transaction, caller, assetId, { limit: 50 }));
const downtimes = (org: Organization, member: Member, assetId: AssetId) =>
  as(org, member, (transaction, caller) => listDowntimes(transaction, caller, assetId, { limit: 50 }));
const end = (org: Organization, member: Member, downtimeId: DowntimeEventId, endedAt: Date) =>
  as(org, member, (transaction, caller) => endDowntime(transaction, caller, { downtimeId, endedAt }));

const outbox = (tenant: TenantId, type: string) =>
  inTenant(owner, tenant, async () => {
    const { rows } = await owner.query<{ count: string }>(
      'SELECT count(*) FROM events.outbox_event WHERE event_type = $1',
      [type],
    );
    return Number(rows[0]?.count);
  });

/** Une requête de nt_app avec un acteur, comme le pose withTenant : ce que la base accepte, sans le module. */
const asAppMember = (tenant: TenantId, member: MembershipId, sql: string, values: unknown[] = []) =>
  refusal(() =>
    inTenant(app, tenant, async () => {
      await app.query("SELECT set_config('app.actor_kind', 'MEMBER', true), set_config('app.actor_id', $1, true)", [member]);
      return app.query(sql, values);
    }),
  );

describe('signalement sans télématique', () => {
  it('un opérateur signale une anomalie critique vue plus tôt et immobilise l’actif dès sa déclaration', async () => {
    const org = await organization();
    const assetId = await assetOf(org);
    const operator = await memberWith(org, 'OPERATOR', org.site);
    const observedAt = hoursAgo(3);
    const { defectId, downtimeId } = await report(
      org,
      operator,
      defectOf(assetId, { severity: 'CRITICAL', observedAt, immobilize: true }),
    );
    expect(downtimeId).not.toBeNull();
    const [defect] = await defects(org, operator, assetId);
    expect(defect).toMatchObject({
      id: defectId,
      severity: 'CRITICAL',
      reportedSeverity: 'CRITICAL',
      status: 'REPORTED',
      description: 'Fuite d’huile sous le moteur\nvue au départ',
      reportedByMe: true,
      rejectionReason: null,
      history: [],
    });
    expect(defect?.observedAt.getTime()).toBe(observedAt.getTime());
    expect((await defects(org, org.admin, assetId))[0]?.reportedByMe).toBe(false);
    const [downtime] = await downtimes(org, operator, assetId);
    expect(downtime).toMatchObject({ id: downtimeId, cause: 'BREAKDOWN', planned: false, defectId, endedAt: null });
    // La panne commence à la déclaration (ARB-38), pas à l'heure constatée.
    expect(downtime?.startedAt.getTime()).toBeGreaterThan(observedAt.getTime());
    expect(downtime?.startedAt.getTime()).toBeGreaterThanOrEqual(Date.now() - 60_000);
    expect(await outbox(org.tenant, 'DefectReported')).toBe(1);
    expect(await outbox(org.tenant, 'DowntimeStarted')).toBe(1);
  });

  it('immobilise l’actif même si l’horloge de la base avance sur celle de l’application', async () => {
    const org = await organization();
    const assetId = await assetOf(org);
    const late = Date.now() - 60_000;
    const clock = vi.spyOn(Date, 'now').mockReturnValue(late);
    try {
      const { downtimeId } = await report(org, org.admin, defectOf(assetId, { observedAt: new Date(late - 3_600_000), immobilize: true }));
      expect(downtimeId).not.toBeNull();
      // Une heure saisie, elle, reste refusée dès que l'application la voit future.
      expect(await refusal(() => report(org, org.admin, defectOf(assetId, { observedAt: new Date(late + 1000) })))).toBe(
        'maintenance.date_future',
      );
      const declare = (startedAt: Date) =>
        refusal(() =>
          as(org, org.admin, (transaction, caller) =>
            declareDowntime(transaction, caller, { assetId, cause: 'BREAKDOWN', startedAt, plannedEndAt: null, note: 'Panne' }),
          ),
        );
      expect(await declare(new Date(late + 1000))).toBe('maintenance.date_future');
      expect(await declare(new Date(Number.NaN))).toBe('maintenance.date_invalid');
    } finally {
      clock.mockRestore();
    }
    const [defect] = await defects(org, org.admin, assetId);
    const [downtime] = await downtimes(org, org.admin, assetId);
    expect(downtime?.startedAt).toEqual(defect?.reportedAt);
  });

  it('refuse une description vide, une heure future ou impossible, sans rien écrire', async () => {
    const org = await organization();
    const assetId = await assetOf(org);
    const tries = [
      defectOf(assetId, { description: '   ' }),
      defectOf(assetId, { description: 'a\u0007b' }),
      defectOf(assetId, { observedAt: new Date(Date.now() + 3_600_000) }),
      defectOf(assetId, { observedAt: new Date(Number.NaN) }),
    ];
    const verdicts = [];
    for (const one of tries) verdicts.push(await refusal(() => report(org, org.admin, one)));
    expect(verdicts).toEqual([
      'maintenance.description_invalid',
      'maintenance.description_invalid',
      'maintenance.date_future',
      'maintenance.date_invalid',
    ]);
    expect(await defects(org, org.admin, assetId)).toEqual([]);
    expect(await outbox(org.tenant, 'DefectReported')).toBe(0);
  });
});

describe('tri et rejet', () => {
  it('le déclarant ne baisse jamais la gravité, même s’il a le droit de trier ; il peut la monter', async () => {
    const org = await organization();
    const assetId = await assetOf(org);
    const chief = await memberWith(org, 'WORKSHOP_MANAGER', org.site);
    const { defectId } = await report(org, chief, defectOf(assetId, { severity: 'HIGH' }));
    expect(await refusal(() => triage(org, chief, defectId, 'LOW', 'Simple suintement'))).toBe('maintenance.reporter_lowers');
    // La base tient la règle même sans le module.
    expect(
      await asAppMember(
        org.tenant,
        chief.id,
        "UPDATE maintenance.defect SET severity = 'LOW', status = 'TRIAGED', triaged_by = $1, triage_reason = 'x' WHERE id = $2",
        [chief.id, defectId],
      ),
    ).toBe('23514 defect_reporter_lowers');
    await triage(org, chief, defectId, 'CRITICAL');
    const [defect] = await defects(org, chief, assetId);
    expect(defect).toMatchObject({ severity: 'CRITICAL', reportedSeverity: 'HIGH', status: 'TRIAGED' });
    expect(defect?.history).toMatchObject([
      { fromStatus: 'REPORTED', toStatus: 'TRIAGED', fromSeverity: 'HIGH', toSeverity: 'CRITICAL', reason: null },
    ]);
    expect(await outbox(org.tenant, 'DefectTriaged')).toBe(1);
  });

  it('une autre personne baisse la gravité avec un motif, jamais sans ; le motif ne sert qu’une fois', async () => {
    const org = await organization();
    const assetId = await assetOf(org);
    const operator = await memberWith(org, 'OPERATOR', org.site);
    const chief = await memberWith(org, 'WORKSHOP_MANAGER', org.site);
    const { defectId } = await report(org, operator, defectOf(assetId, { severity: 'CRITICAL' }));
    expect(await refusal(() => triage(org, chief, defectId, 'MEDIUM'))).toBe('maintenance.reason_required');
    expect(
      await asAppMember(
        org.tenant,
        chief.id,
        "UPDATE maintenance.defect SET severity = 'MEDIUM', status = 'TRIAGED', triaged_by = $1 WHERE id = $2",
        [chief.id, defectId],
      ),
    ).toBe('23514 defect_transition_justified');
    await triage(org, chief, defectId, 'MEDIUM', 'Voyant d’usure, pas de fuite');
    expect(await refusal(() => triage(org, chief, defectId, 'MEDIUM'))).toBe('maintenance.nothing_changed');
    // Le motif précédent est rangé dans l'historique et retiré : il ne justifie pas une nouvelle baisse.
    expect(
      await asAppMember(
        org.tenant,
        chief.id,
        "UPDATE maintenance.defect SET severity = 'LOW', triaged_by = $1 WHERE id = $2",
        [chief.id, defectId],
      ),
    ).toBe('23514 defect_transition_justified');
    const [defect] = await defects(org, chief, assetId);
    expect(defect?.history.map(({ toSeverity, reason }) => [toSeverity, reason])).toEqual([
      ['MEDIUM', 'Voyant d’usure, pas de fuite'],
    ]);
  });

  it('un rejet demande un motif, garde la gravité, et ferme l’anomalie', async () => {
    const org = await organization();
    const assetId = await assetOf(org);
    const chief = await memberWith(org, 'WORKSHOP_MANAGER', org.site);
    const { defectId } = await report(org, org.admin, defectOf(assetId));
    const reject = (reason: string) =>
      as(org, chief, (transaction, caller) => rejectDefect(transaction, caller, { defectId, reason }));
    expect(await refusal(() => reject('  '))).toBe('maintenance.reason_required');
    await reject('Doublon du signalement de la veille');
    expect(await refusal(() => reject('Encore'))).toBe('maintenance.defect_closed');
    expect(await refusal(() => triage(org, chief, defectId, 'CRITICAL'))).toBe('maintenance.defect_closed');
    expect(
      await asAppMember(
        org.tenant,
        chief.id,
        "UPDATE maintenance.defect SET status = 'TRIAGED', rejection_reason = NULL, triaged_by = $1 WHERE id = $2",
        [chief.id, defectId],
      ),
    ).toBe('23514 defect_closed');
    const [defect] = await defects(org, chief, assetId);
    expect(defect).toMatchObject({
      status: 'REJECTED',
      severity: 'HIGH',
      rejectionReason: 'Doublon du signalement de la veille',
      history: [{ fromStatus: 'REPORTED', toStatus: 'REJECTED', reason: 'Doublon du signalement de la veille' }],
    });
    expect(await outbox(org.tenant, 'DefectRejected')).toBe(1);
  });
});

describe('système touché (mission 3.3)', () => {
  const codes = [
    'ENGINE',
    'COOLING',
    'FUEL_SYSTEM',
    'EXHAUST',
    'TRANSMISSION',
    'BRAKES',
    'WHEELS_TYRES',
    'UNDERCARRIAGE',
    'STEERING',
    'SUSPENSION',
    'ELECTRICAL',
    'HYDRAULICS',
    'WORK_EQUIPMENT',
    'BODY',
    'CAB_SAFETY',
  ];
  const triageWith = (org: Organization, member: Member, defectId: DefectId, systemCode?: string | null) =>
    as(org, member, (transaction, caller) => triageDefect(transaction, caller, { defectId, severity: 'HIGH', systemCode }));
  /** Un code propre à un essai, ajouté par le propriétaire comme le ferait une migration, puis retiré à l'heure dite. */
  let position = 100;
  const listed = async (code: string, taxonomy = 'ASSET_SYSTEM') => {
    position += 1;
    await owner.query(
      `INSERT INTO packs.taxonomy_item (taxonomy, code, position, label_fr, label_ar, label_en) VALUES ($1, $2, $3, 'x', 'x', 'x')`,
      [taxonomy, code, position],
    );
  };
  const retire = (code: string, at: Date) =>
    owner.query("UPDATE packs.taxonomy_item SET retired_at = $2 WHERE taxonomy = 'ASSET_SYSTEM' AND code = $1", [code, at]);

  it('une liste commune de quinze systèmes, chacun nommé et illustré dans les trois langues, dans l’ordre', async () => {
    const org = await organization();
    const systems = await as(org, org.admin, (transaction) => listSystems(transaction));
    const base = systems.filter(({ code }) => codes.includes(code));
    expect(base.map(({ code }) => code)).toEqual(codes);
    for (const { code, label, examples, retired } of base) {
      expect(retired, code).toBe(false);
      for (const text of [label, examples]) {
        expect(text?.fr, code).toMatch(/^\p{Script=Latin}/u);
        expect(text?.en, code).toMatch(/^\p{Script=Latin}/u);
        expect(text?.ar, code).toMatch(/^\p{Script=Arabic}/u);
      }
    }
    expect(base[5]).toMatchObject({ code: 'BRAKES', label: { fr: 'Freins', ar: 'الفرامل', en: 'Brakes' } });
  });

  it('l’application et le worker lisent la liste, sans jamais l’écrire', async () => {
    const worker = await database.connect('nt_worker');
    for (const client of [app, worker]) {
      expect((await client.query("SELECT FROM packs.taxonomy_item WHERE code = 'BRAKES'")).rowCount).toBe(1);
      for (const statement of [
        "INSERT INTO packs.taxonomy_item (taxonomy, code, position, label_fr, label_ar, label_en) VALUES ('ASSET_SYSTEM', 'X', 99, 'x', 'x', 'x')",
        "UPDATE packs.taxonomy_item SET label_fr = 'x'",
        'DELETE FROM packs.taxonomy_item',
      ]) {
        expect(await refusal(() => client.query(statement)), statement).toBe('42501');
      }
    }
  });

  it('la liste refuse un code sans ses trois libellés, à moitié illustré, deux fois au même rang, ou né d’une autre liste', async () => {
    const add = (columns: string, values: string) =>
      refusal(() => owner.query(`INSERT INTO packs.taxonomy_item (taxonomy, code, ${columns}) VALUES ('ASSET_SYSTEM', 'ESSAI', ${values})`));
    await listed('AUTRE_PARENT', 'ESSAI_LISTE');
    const labels = ['label_fr', 'label_ar', 'label_en'];
    const examples = ['examples_fr', 'examples_ar', 'examples_en'];
    const all = `position, ${[...labels, ...examples].join(', ')}`;
    for (const [index, label] of labels.entries()) {
      const others = labels.filter((one) => one !== label);
      expect(await add(`position, ${others.join(', ')}`, "90, 'x', 'x'"), label).toBe('23502');
      const blank = [...labels, ...examples].map((_one, at) => (at === index ? "' '" : "'x'")).join(', ');
      expect(await add(all, `90, ${blank}`), label).toBe(`23514 taxonomy_item_${label}_check`);
    }
    for (const [index, example] of examples.entries()) {
      const blank = [...labels, ...examples].map((_one, at) => (at === index + 3 ? "' '" : "'x'")).join(', ');
      expect(await add(all, `90, ${blank}`), example).toBe(`23514 taxonomy_item_${example}_check`);
    }
    expect(await add('position, label_fr, label_ar, label_en', "0, 'x', 'x', 'x'")).toBe('23514 taxonomy_item_position_check');
    // Un code est son propre parent ; un nom de liste ou un code mal formé, ou trop long.
    expect(await add('position, label_fr, label_ar, label_en, parent_code', "90, 'x', 'x', 'x', 'ESSAI'")).toBe(
      '23514 taxonomy_item_check',
    );
    for (const [taxonomy, code, rule] of [
      ['essai', 'ESSAI', 'taxonomy_item_taxonomy_check'],
      ['ASSET_SYSTEM', 'essai', 'taxonomy_item_code_check'],
      ['ASSET_SYSTEM', 'X'.repeat(41), 'taxonomy_item_code_check'],
    ] as const) {
      expect(await refusal(() => listed(code, taxonomy)), code).toBe(`23514 ${rule}`);
    }
    expect(await add('position, label_fr, label_ar, label_en, examples_fr', "90, 'x', 'x', 'x', 'x'")).toBe(
      '23514 taxonomy_item_examples_check',
    );
    expect(await add('position, label_fr, label_ar, label_en', "1, 'x', 'x', 'x'")).toBe('23505 taxonomy_item_position_key');
    expect(await add('position, label_fr, label_ar, label_en, parent_code', "90, 'x', 'x', 'x', 'AUTRE_PARENT'")).toBe(
      '23503 taxonomy_item_parent_fkey',
    );
    // Un système cité par une panne ne s'efface pas : il se retire.
    const org = await organization();
    await report(org, org.admin, defectOf(await assetOf(org), { systemCode: 'BRAKES' }));
    expect(await refusal(() => owner.query("DELETE FROM packs.taxonomy_item WHERE code = 'BRAKES'"))).toBe('23503 defect_system_fkey');
  });

  it('la migration refuse une anomalie déjà là avec un système hors de la liste, au lieu de la laisser passer', async () => {
    const org = await organization();
    const { defectId } = await report(org, org.admin, defectOf(await assetOf(org)));
    const file = readFileSync(join(root, 'database/migrations/socle/20261224200000_systeme_touche.sql'), 'utf8');
    const added = /ALTER TABLE maintenance\.defect NO FORCE[^]*?ALTER TABLE maintenance\.defect FORCE ROW LEVEL SECURITY;/.exec(file)?.[0];
    const superuser = await database.connect();
    // La table revient à son état d'avant la migration, avec ou sans un code hors liste, puis rejoue l'ajout. Rien ne reste.
    const replay = async (code: string | null) => {
      await superuser.query('BEGIN');
      try {
        await superuser.query('ALTER TABLE maintenance.defect DROP COLUMN system_taxonomy');
        await superuser.query('SET LOCAL session_replication_role = replica');
        await superuser.query('UPDATE maintenance.defect SET system_code = $2 WHERE id = $1', [defectId, code]);
        await superuser.query('SET LOCAL ROLE nt_owner');
        return await refusal(() => superuser.query(added ?? ''));
      } finally {
        await superuser.query('ROLLBACK');
      }
    };
    expect(await replay('ZZZ')).toBe('23503 defect_system_fkey');
    expect(await replay('BRAKES')).toBe('accepté');
    expect(await replay(null)).toBe('accepté');
  });

  it('se dit au signalement, ou reste « non précisé » ; l’événement le porte', async () => {
    const org = await organization();
    const assetId = await assetOf(org);
    const operator = await memberWith(org, 'OPERATOR', org.site);
    await report(org, operator, defectOf(assetId, { systemCode: 'BRAKES' }));
    await report(org, operator, defectOf(assetId, { systemCode: null }));
    // Un appel d'avant la mission, sans le champ, fonctionne encore.
    await report(org, operator, defectOf(assetId));
    expect((await defects(org, operator, assetId)).map(({ systemCode }) => systemCode)).toEqual([null, null, 'BRAKES']);
    const sent = await inTenant(owner, org.tenant, async () => {
      const { rows } = await owner.query<{ code: string | null }>(
        "SELECT payload ->> 'systemCode' AS code FROM events.outbox_event WHERE event_type = 'DefectReported' ORDER BY id",
      );
      return rows.map(({ code }) => code);
    });
    expect(sent).toEqual(['BRAKES', null, null]);
  });

  it('se complète et se corrige au tri ; l’historique garde l’ancien ; sans le champ, il ne change pas', async () => {
    const org = await organization();
    const assetId = await assetOf(org);
    const operator = await memberWith(org, 'OPERATOR', org.site);
    const chief = await memberWith(org, 'WORKSHOP_MANAGER', org.site);
    const { defectId } = await report(org, operator, defectOf(assetId));
    expect(await refusal(() => triageWith(org, operator, defectId, 'ENGINE'))).toBe('refusé');
    await triageWith(org, chief, defectId, 'ENGINE');
    await triageWith(org, chief, defectId, 'EXHAUST');
    expect(await refusal(() => triageWith(org, chief, defectId, 'EXHAUST'))).toBe('maintenance.nothing_changed');
    expect(await refusal(() => triageWith(org, chief, defectId))).toBe('maintenance.nothing_changed');
    await triage(org, chief, defectId, 'CRITICAL');
    await triage(org, chief, defectId, 'HIGH', 'Vérifié');
    await triageWith(org, chief, defectId, null);
    const [defect] = await defects(org, chief, assetId);
    expect(defect?.systemCode).toBeNull();
    expect(defect?.history.map(({ fromSystemCode, toSystemCode }) => [fromSystemCode, toSystemCode])).toEqual([
      [null, 'ENGINE'],
      ['ENGINE', 'EXHAUST'],
      ['EXHAUST', 'EXHAUST'],
      ['EXHAUST', 'EXHAUST'],
      ['EXHAUST', null],
    ]);
  });

  it('un code inconnu, d’une autre liste ou retiré est refusé, au signalement et au tri, par le module et par la base', async () => {
    const org = await organization();
    const assetId = await assetOf(org);
    await listed('AUTRE_LISTE', 'ESSAI_UNITES');
    await listed('RETIRE');
    await listed('BIENTOT_RETIRE');
    await retire('RETIRE', hoursAgo(1));
    await retire('BIENTOT_RETIRE', new Date(Date.now() + 3_600_000));
    const { defectId } = await report(org, org.admin, defectOf(assetId));
    const insert = `INSERT INTO maintenance.defect (tenant_id, asset_id, reported_severity, severity, system_code, description, observed_at, reported_by)
      VALUES ($1, $2, 'LOW', 'LOW', $3, 'x', now() - interval '1 hour', $4)`;
    for (const [code, rule] of [
      ['INCONNU', '23503 defect_system_fkey'],
      ['AUTRE_LISTE', '23503 defect_system_fkey'],
      ['RETIRE', '23514 asset_system_retired'],
    ] as const) {
      expect(await refusal(() => report(org, org.admin, defectOf(assetId, { systemCode: code }))), code).toBe('maintenance.system_unknown');
      expect(await refusal(() => triageWith(org, org.admin, defectId, code)), code).toBe('maintenance.system_unknown');
      expect(await asAppMember(org.tenant, org.admin.id, insert, [org.tenant, assetId, code, org.admin.id]), code).toBe(rule);
    }
    // La liste visée ne se choisit pas.
    expect(
      await asAppMember(
        org.tenant,
        org.admin.id,
        `INSERT INTO maintenance.defect
           (tenant_id, asset_id, reported_severity, severity, system_taxonomy, system_code, description, observed_at, reported_by)
         VALUES ($1, $2, 'LOW', 'LOW', 'ESSAI_UNITES', 'AUTRE_LISTE', 'x', now(), $3)`,
        [org.tenant, assetId, org.admin.id],
      ),
    ).toBe('42501');
    const elsewhere = () =>
      inTenant(owner, org.tenant, () =>
        owner.query(
          `INSERT INTO maintenance.defect
             (tenant_id, asset_id, reported_severity, severity, system_taxonomy, system_code, description, observed_at, reported_by)
           VALUES ($1, $2, 'LOW', 'LOW', 'ESSAI_UNITES', 'AUTRE_LISTE', 'x', now(), $3)`,
          [org.tenant, assetId, org.admin.id],
        ),
      );
    expect(await refusal(elsewhere)).toBe('23514 defect_system_taxonomy');
    // Le même code retiré d'une autre liste n'empêche rien.
    await listed('BODY', 'ESSAI_UNITES');
    await owner.query("UPDATE packs.taxonomy_item SET retired_at = now() - interval '1 hour' WHERE taxonomy = 'ESSAI_UNITES'");
    await triageWith(org, org.admin, defectId, 'BODY');
    // Un retrait daté de demain ne retire rien aujourd'hui.
    await triageWith(org, org.admin, defectId, 'BIENTOT_RETIRE');
    const systems = await as(org, org.admin, (transaction) => listSystems(transaction));
    expect(systems.filter(({ code }) => code.endsWith('RETIRE')).map(({ code, retired }) => [code, retired])).toEqual([
      ['RETIRE', true],
      ['BIENTOT_RETIRE', false],
    ]);
  });

  it('une anomalie qui portait un système retiré depuis garde son tri possible', async () => {
    const org = await organization();
    const assetId = await assetOf(org);
    await listed('ANCIEN');
    const { defectId } = await report(org, org.admin, defectOf(assetId, { systemCode: 'ANCIEN' }));
    await retire('ANCIEN', hoursAgo(1));
    await triageWith(org, org.admin, defectId, 'ANCIEN');
    expect((await defects(org, org.admin, assetId))[0]).toMatchObject({ status: 'TRIAGED', systemCode: 'ANCIEN' });
    await triageWith(org, org.admin, defectId, 'BRAKES');
    expect(await refusal(() => triageWith(org, org.admin, defectId, 'ANCIEN'))).toBe('maintenance.system_unknown');
  });

  it('un rejet garde le système ; une anomalie rejetée n’en change plus', async () => {
    const org = await organization();
    const assetId = await assetOf(org);
    const { defectId } = await report(org, org.admin, defectOf(assetId, { systemCode: 'BRAKES' }));
    expect(
      await asAppMember(
        org.tenant,
        org.admin.id,
        "UPDATE maintenance.defect SET status = 'REJECTED', rejection_reason = 'x', system_code = 'BODY', triaged_by = $1 WHERE id = $2",
        [org.admin.id, defectId],
      ),
    ).toBe('23514 defect_transition');
    await as(org, org.admin, (transaction, caller) => rejectDefect(transaction, caller, { defectId, reason: 'Doublon' }));
    expect(await refusal(() => triageWith(org, org.admin, defectId, 'BODY'))).toBe('maintenance.defect_closed');
    expect((await defects(org, org.admin, assetId))[0]).toMatchObject({
      systemCode: 'BRAKES',
      history: [{ toStatus: 'REJECTED', fromSystemCode: 'BRAKES', toSystemCode: 'BRAKES' }],
    });
  });
});

describe('immobilisation et remise en service', () => {
  it('une panne, puis la remise en service ; une seule période ouverte, aucun chevauchement', async () => {
    const org = await organization();
    const assetId = await assetOf(org);
    const chief = await memberWith(org, 'WORKSHOP_MANAGER', org.site);
    const declare = (startedAt: Date, cause: 'BREAKDOWN' | 'WORKSHOP_SLOT' = 'BREAKDOWN', plannedEndAt: Date | null = null) =>
      as(org, chief, (transaction, caller) =>
        declareDowntime(transaction, caller, { assetId, cause, startedAt, plannedEndAt, note: 'Moteur ne démarre pas' }),
      );
    const first = await declare(hoursAgo(10));
    expect(await refusal(() => declare(hoursAgo(1)))).toBe('maintenance.downtime_open');
    expect(await refusal(() => end(org, chief, first, hoursAgo(11)))).toBe('maintenance.end_before_start');
    expect(await refusal(() => end(org, chief, first, new Date(Date.now() + 60_000)))).toBe('maintenance.date_future');
    await end(org, chief, first, hoursAgo(5));
    expect(await refusal(() => end(org, chief, first, hoursAgo(4)))).toBe('maintenance.downtime_closed');
    // Une période qui commencerait avant la fin de la précédente la chevaucherait.
    expect(await refusal(() => declare(hoursAgo(6)))).toBe('maintenance.downtime_overlap');
    const second = await declare(hoursAgo(5), 'WORKSHOP_SLOT', new Date(Date.now() + 86_400_000));
    const list = await downtimes(org, chief, assetId);
    expect(list.map(({ id, planned, endedAt }) => [id, planned, endedAt === null])).toEqual([
      [second, true, true],
      [first, false, false],
    ]);
    expect(list[1]?.note).toBe('Moteur ne démarre pas');
    expect(await outbox(org.tenant, 'DowntimeStarted')).toBe(2);
    expect(await outbox(org.tenant, 'DowntimeEnded')).toBe(1);
  });

  it('un arrêt planifié a une fin prévue après son début ; une panne n’en a pas', async () => {
    const org = await organization();
    const assetId = await assetOf(org);
    const declare = (cause: 'BREAKDOWN' | 'LEGAL_INSPECTION', plannedEndAt: Date | null) =>
      refusal(() =>
        as(org, org.admin, (transaction, caller) =>
          declareDowntime(transaction, caller, { assetId, cause, startedAt: hoursAgo(1), plannedEndAt, note: 'Contrôle' }),
        ),
      );
    expect(await declare('LEGAL_INSPECTION', null)).toBe('maintenance.planned_end_required');
    expect(await declare('LEGAL_INSPECTION', hoursAgo(2))).toBe('maintenance.planned_end_before_start');
    expect(await declare('BREAKDOWN', hoursAgo(-2))).toBe('maintenance.planned_end_forbidden');
    expect(
      await asAppMember(
        org.tenant,
        org.admin.id,
        `INSERT INTO maintenance.downtime_event (tenant_id, asset_id, cause, started_at, note, declared_by)
         VALUES ($1, $2, 'WORKSHOP_SLOT', now() - interval '1 hour', 'Vidange', $3)`,
        [org.tenant, assetId, org.admin.id],
      ),
    ).toBe('23514 downtime_event_planned_end_check');
    expect(await declare('LEGAL_INSPECTION', hoursAgo(-2))).toBe('accepté');
  });

  it('deux déclarations simultanées du même actif : une seule période ouverte', async () => {
    const org = await organization();
    const assetId = await assetOf(org);
    const insert = (client: pg.Client, hours: number) =>
      client.query(
        `INSERT INTO maintenance.downtime_event (tenant_id, asset_id, cause, started_at, note, declared_by)
         VALUES ($1, $2, 'BREAKDOWN', now() - make_interval(hours => $3), 'Panne', $4)`,
        [org.tenant, assetId, hours, org.admin.id],
      );
    const second = await race(
      owner,
      (hold) =>
        inTenant(app, org.tenant, async () => {
          await insert(app, 2);
          await hold();
        }),
      () => refusal(() => inTenant(other, org.tenant, () => insert(other, 1))),
    );
    expect(second).toBe('23514 downtime_event_open');
  });

  it('un actif sorti ne reçoit ni anomalie ni immobilisation, même écrites en SQL', async () => {
    const org = await organization();
    const assetId = await assetOf(org);
    await inTenant(app, org.tenant, async () => {
      await app.query("UPDATE assets.asset SET lifecycle = 'ACTIVE' WHERE id = $1", [assetId]);
      await app.query("UPDATE assets.asset SET lifecycle = 'RETIRED' WHERE id = $1", [assetId]);
    });
    expect(await refusal(() => report(org, org.admin, defectOf(assetId)))).toBe('maintenance.asset_retired');
    expect(
      await asAppMember(
        org.tenant,
        org.admin.id,
        `INSERT INTO maintenance.defect (tenant_id, asset_id, reported_severity, severity, description, observed_at, reported_by)
         VALUES ($1, $2, 'LOW', 'LOW', 'x', now(), $3)`,
        [org.tenant, assetId, org.admin.id],
      ),
    ).toBe('23514 defect_asset_retired');
    expect(
      await asAppMember(
        org.tenant,
        org.admin.id,
        `INSERT INTO maintenance.downtime_event (tenant_id, asset_id, cause, started_at, note, declared_by)
         VALUES ($1, $2, 'BREAKDOWN', now(), 'Panne', $3)`,
        [org.tenant, assetId, org.admin.id],
      ),
    ).toBe('23514 downtime_event_asset_retired');
  });
});

describe('droits et isolation', () => {
  it('suit les rôles et la portée : signaler, trier, planifier, remettre en service', async () => {
    const org = await organization();
    const here = await assetOf(org);
    const there = await assetOf(org, org.otherSite);
    const operator = await memberWith(org, 'OPERATOR', org.site);
    const technician = await memberWith(org, 'TECHNICIAN', org.site);
    const fleet = await memberWith(org, 'FLEET_MANAGER', org.site);
    const auditor = await memberWith(org, 'AUDITOR', null);
    const { defectId } = await report(org, operator, defectOf(here));
    expect(await refusal(() => report(org, operator, defectOf(there)))).toBe('refusé');
    expect(await refusal(() => report(org, auditor, defectOf(here)))).toBe('refusé');
    expect(await refusal(() => triage(org, operator, defectId, 'CRITICAL'))).toBe('refusé');
    expect(await refusal(() => triage(org, fleet, defectId, 'CRITICAL'))).toBe('refusé');
    const plan = (member: Member) =>
      refusal(() =>
        as(org, member, (transaction, caller) =>
          declareDowntime(transaction, caller, {
            assetId: here,
            cause: 'WORKSHOP_SLOT',
            startedAt: hoursAgo(1),
            plannedEndAt: hoursAgo(-1),
            note: 'Vidange',
          }),
        ),
      );
    expect(await plan(operator)).toBe('refusé');
    expect(await plan(technician)).toBe('refusé');
    const downtime = await as(org, technician, (transaction, caller) =>
      declareDowntime(transaction, caller, { assetId: here, cause: 'BREAKDOWN', startedAt: hoursAgo(1), plannedEndAt: null, note: 'Panne' }),
    );
    expect(await refusal(() => end(org, technician, downtime, new Date()))).toBe('refusé');
    expect(await refusal(() => end(org, fleet, downtime, new Date()))).toBe('refusé');
    // L'auditeur lit tout le client ; l'opérateur ne lit pas l'autre site.
    expect(await defects(org, auditor, here)).toHaveLength(1);
    expect(await downtimes(org, auditor, here)).toHaveLength(1);
    await report(org, org.admin, defectOf(there));
    expect(await defects(org, operator, there)).toEqual([]);
    expect(await refusal(() => end(org, org.admin, downtime, new Date()))).toBe('accepté');
  });

  it('un autre client ne lit ni ne touche une anomalie ou une immobilisation, même avec leur identifiant', async () => {
    const [victim, intruder] = [await organization(), await organization()];
    const assetId = await assetOf(victim);
    const { defectId, downtimeId } = await report(victim, victim.admin, defectOf(assetId, { immobilize: true }));
    expect(downtimeId).not.toBeNull();
    expect(await defects(intruder, intruder.admin, assetId)).toEqual([]);
    expect(await downtimes(intruder, intruder.admin, assetId)).toEqual([]);
    expect(await refusal(() => report(intruder, intruder.admin, defectOf(assetId)))).toBe('refusé');
    expect(await refusal(() => triage(intruder, intruder.admin, defectId, 'LOW', 'Intrus'))).toBe('refusé');
    expect(
      await refusal(() =>
        as(intruder, intruder.admin, (transaction, caller) => rejectDefect(transaction, caller, { defectId, reason: 'Intrus' })),
      ),
    ).toBe('refusé');
    expect(await refusal(() => end(intruder, intruder.admin, downtimeId as DowntimeEventId, new Date()))).toBe('refusé');
    expect(
      await refusal(() =>
        as(intruder, intruder.admin, (transaction, caller) =>
          declareDowntime(transaction, caller, { assetId, cause: 'BREAKDOWN', startedAt: hoursAgo(1), plannedEndAt: null, note: 'Intrus' }),
        ),
      ),
    ).toBe('refusé');
    const [defect] = await defects(victim, victim.admin, assetId);
    expect(defect).toMatchObject({ status: 'REPORTED', history: [] });
    expect((await downtimes(victim, victim.admin, assetId))[0]?.endedAt).toBeNull();
  });

  it('l’historique s’écrit par la base seulement ; un signalement ne se réécrit pas ; un accès support n’écrit pas', async () => {
    const org = await organization();
    const assetId = await assetOf(org);
    const { defectId } = await report(org, org.admin, defectOf(assetId));
    expect(
      await asAppMember(
        org.tenant,
        org.admin.id,
        `INSERT INTO maintenance.defect_transition
           (tenant_id, defect_id, from_status, to_status, from_severity, to_severity, actor_id, reason)
         VALUES ($1, $2, 'REPORTED', 'TRIAGED', 'HIGH', 'LOW', $3, 'faux')`,
        [org.tenant, defectId, org.admin.id],
      ),
    ).toBe('42501 defect_transition_direct');
    expect(
      await asAppMember(org.tenant, org.admin.id, "UPDATE maintenance.defect SET description = 'autre' WHERE id = $1", [
        defectId,
      ]),
    ).toBe('42501');
    expect(
      await asAppMember(org.tenant, org.admin.id, 'DELETE FROM maintenance.defect WHERE id = $1', [defectId]),
    ).toBe('42501');
    // Le tri est signé par l'acteur de la transaction, pas par une autre personne.
    const chief = await memberWith(org, 'WORKSHOP_MANAGER', null);
    expect(
      await asAppMember(
        org.tenant,
        org.admin.id,
        "UPDATE maintenance.defect SET status = 'TRIAGED', triaged_by = $1 WHERE id = $2",
        [chief.id, defectId],
      ),
    ).toBe('23514 defect_actor');
    const support = await make.support(org.tenant, org.admin.id, null);
    const asSupport = await refusal(() =>
      inTenant(app, org.tenant, async () => {
        await app.query("SELECT set_config('app.actor_kind', 'SUPPORT', true), set_config('app.actor_id', $1, true)", [
          support.actor.userId,
        ]);
        return app.query(
          `INSERT INTO maintenance.defect (tenant_id, asset_id, reported_severity, severity, description, observed_at, reported_by)
           VALUES ($1, $2, 'LOW', 'LOW', 'x', now(), $3)`,
          [org.tenant, assetId, org.admin.id],
        );
      }),
    );
    expect(asSupport).toBe('23514 defect_support');
  });
});

describe('règles tenues par la base, en SQL direct', () => {
  /** Une requête de nt_app avec l'acteur `kind`, comme le pose withTenant. */
  const asApp = (tenant: TenantId, kind: 'MEMBER' | 'SUPPORT', actor: string, sql: string, values: unknown[] = []) =>
    refusal(() =>
      inTenant(app, tenant, async () => {
        await app.query("SELECT set_config('app.actor_kind', $1, true), set_config('app.actor_id', $2, true)", [kind, actor]);
        return app.query(sql, values);
      }),
    );
  const newDowntime = `INSERT INTO maintenance.downtime_event (tenant_id, asset_id, cause, started_at, note, defect_id, declared_by)
                       VALUES ($1, $2, 'BREAKDOWN', $3, $4, NULL, $5)`;

  it('une déclaration manuelle porte son motif (§11.6)', async () => {
    const org = await organization();
    const assetId = await assetOf(org);
    const declare = (note: string | null) =>
      refusal(() =>
        as(org, org.admin, (transaction, caller) =>
          declareDowntime(transaction, caller, { assetId, cause: 'BREAKDOWN', startedAt: hoursAgo(1), plannedEndAt: null, note }),
        ),
      );
    expect(await declare(null)).toBe('maintenance.reason_required');
    expect(await declare('  ')).toBe('maintenance.reason_required');
    expect(await asAppMember(org.tenant, org.admin.id, newDowntime, [org.tenant, assetId, hoursAgo(1), null, org.admin.id])).toBe(
      '23514 downtime_event_reason',
    );
    expect(await declare('Moteur ne démarre pas')).toBe('accepté');
  });

  it('heure future, état forcé à la création, période close figée', async () => {
    const org = await organization();
    const assetId = await assetOf(org);
    const future = new Date(Date.now() + 3_600_000);
    const member = (sql: string, values: unknown[]) => asAppMember(org.tenant, org.admin.id, sql, values);
    const newDefect = `INSERT INTO maintenance.defect
                         (tenant_id, asset_id, reported_severity, severity, description, observed_at, reported_by)
                       VALUES ($1, $2, 'HIGH', $3, 'x', $4, $5)`;
    expect(await member(newDefect, [org.tenant, assetId, 'HIGH', future, org.admin.id])).toBe('23514 defect_future');
    // Une anomalie naît signalée, avec la gravité déclarée.
    expect(await member(newDefect, [org.tenant, assetId, 'LOW', hoursAgo(1), org.admin.id])).toBe('23514 defect_new');
    expect(await member(newDowntime, [org.tenant, assetId, future, 'Panne', org.admin.id])).toBe('23514 downtime_event_future');
    // Une période ne naît pas close : sa fin passe par la remise en service.
    expect(
      await member(
        `INSERT INTO maintenance.downtime_event (tenant_id, asset_id, cause, started_at, note, declared_by)
         SELECT $1, $2, 'BREAKDOWN', now() - interval '2 hours', 'Panne', $3`,
        [org.tenant, assetId, org.admin.id],
      ),
    ).toBe('accepté');
    const [open] = await downtimes(org, org.admin, assetId);
    const id = open?.id ?? '';
    const close = `UPDATE maintenance.downtime_event SET ended_at = $2, ended_by = $3, end_note = $4 WHERE id = $1`;
    expect(await member(close, [id, future, org.admin.id, null])).toBe('23514 downtime_event_future');
    expect(await member(close, [id, null, null, 'x'])).toBe('23514 downtime_event_end_required');
    expect(await member(close, [id, hoursAgo(1), org.admin.id, null])).toBe('accepté');
    // Une période close ne se rouvre ni ne se déplace : FL-02 en dépend.
    expect(await member(close, [id, hoursAgo(1.5), org.admin.id, null])).toBe('23514 downtime_event_closed');
    expect(await member(close, [id, hoursAgo(1), org.admin.id, 'réécrit'])).toBe('23514 downtime_event_closed');
    expect(
      await member(
        `INSERT INTO maintenance.downtime_event (tenant_id, asset_id, cause, started_at, note, declared_by, ended_at, ended_by)
         VALUES ($1, $2, 'BREAKDOWN', now() - interval '30 minutes', 'Panne', $3, now(), $3)`,
        [org.tenant, assetId, org.admin.id],
      ),
    ).toBe('42501');
  });

  it('un accès support n’écrit ni anomalie ni immobilisation, ni à la création ni au changement', async () => {
    const org = await organization();
    const assetId = await assetOf(org);
    const { defectId, downtimeId } = await report(org, org.admin, defectOf(assetId, { immobilize: true }));
    const support = await make.support(org.tenant, org.admin.id, null);
    const asSupport = (sql: string, values: unknown[]) => asApp(org.tenant, 'SUPPORT', support.actor.userId, sql, values);
    // L'auteur nommé est l'acteur lui-même : seul le refus du support peut répondre.
    const actor = support.actor.userId;
    expect(
      await asSupport(
        `INSERT INTO maintenance.defect (tenant_id, asset_id, reported_severity, severity, description, observed_at, reported_by)
         VALUES ($1, $2, 'LOW', 'LOW', 'x', now(), $3)`,
        [org.tenant, assetId, actor],
      ),
    ).toBe('23514 defect_support');
    expect(
      await asSupport("UPDATE maintenance.defect SET status = 'TRIAGED', triaged_by = $2 WHERE id = $1", [defectId, actor]),
    ).toBe('23514 defect_support');
    expect(await asSupport(newDowntime, [org.tenant, assetId, hoursAgo(1), 'Panne', actor])).toBe('23514 downtime_event_support');
    expect(
      await asSupport('UPDATE maintenance.downtime_event SET ended_at = now(), ended_by = $2 WHERE id = $1', [downtimeId, actor]),
    ).toBe('23514 downtime_event_support');
  });
});
