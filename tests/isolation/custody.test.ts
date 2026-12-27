// Transferts et affectations (mission 3.7) avec la vraie base : une arrivée confirmée déplace l'équipement, on sait qui
// l'avait et où il était à une date, et aucune personne ne se nomme sans la formalité du client (loi 18-07).
import {
  activateAsset,
  assignAsset,
  cancelMovement,
  confirmArrival,
  createClass,
  endAssignment,
  listCustody,
  readAsset,
  readAssetCustody,
  registerAsset,
  retireAsset,
  startMovement,
  voidAssignment,
} from '@nexttransit/assets';
import { assetCustodyResponse, custodyResponse, peopleResponse, type AssignmentRequest } from '@nexttransit/contracts';
import { openDatabase, withTenant, type Database, type TenantTransaction } from '@nexttransit/database';
import {
  AccessDenied,
  RuleViolation,
  type AssetClassId,
  type AssetId,
  type AssetMovementId,
  type MembershipId,
  type OrgNodeId,
  type PersonId,
  type TenantId,
  type UserId,
} from '@nexttransit/domain';
import type { Session } from '@nexttransit/identity';
import { closePerson, correctPerson, createPerson, createTeam, endNode, readPeople, setPersonPolicy } from '@nexttransit/organization';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readers, writers } from '../../apps/api/dist/callers.js';
import { startProductDatabase, type ProductDatabase } from './database.ts';
import { fixture } from './fixture.ts';
import { race } from './race.ts';
import { inTenant } from './two-tenants.ts';

let database: ProductDatabase;
let api: Database;
let make: ReturnType<typeof fixture>;
let app: pg.Client;
let second: pg.Client;
let admin: pg.Client;

beforeAll(async () => {
  database = await startProductDatabase();
  api = openDatabase(database.urlOf('nt_app'), {
    maxConnections: 2,
    onError: (error) => {
      throw error;
    },
  });
  make = fixture(await database.connect('nt_owner'));
  app = await database.connect('nt_app');
  second = await database.connect('nt_app');
  admin = await database.connect();
});
afterAll(async () => {
  await (api as Database | undefined)?.close();
  await (database as ProductDatabase | undefined)?.stop();
});

interface Member {
  id: MembershipId;
  userId: UserId;
}
interface Company {
  tenant: TenantId;
  entity: OrgNodeId;
  site: OrgNodeId;
  otherSite: OrgNodeId;
  team: OrgNodeId;
  admin: Member;
  classId: AssetClassId;
}
function as<T>(
  { tenant }: { tenant: TenantId },
  member: Member,
  work: (t: TenantTransaction, read: ReturnType<typeof readers>, write: ReturnType<typeof writers>) => Promise<T>,
) {
  const actor = { kind: 'MEMBER', membershipId: member.id } as const;
  return withTenant(api, tenant, (t) => work(t, readers(t, actor), writers(t, actor, { userId: member.userId } as Session)), actor);
}
async function memberWith({ tenant }: { tenant: TenantId }, role: string, node: OrgNodeId | null = null): Promise<Member> {
  const member = await make.member(tenant);
  await make.role(tenant, member.id, role, node);
  return member;
}
async function company(): Promise<Company> {
  const tenant = await make.tenant();
  const { nodeId } = await make.legalEntity(tenant);
  const parent = { id: nodeId, type: 'LEGAL_ENTITY' } as const;
  const [site, otherSite] = [await make.node(tenant, 'SITE', parent), await make.node(tenant, 'SITE', parent)];
  const member = await memberWith({ tenant }, 'TENANT_ADMIN');
  return as({ tenant }, member, async (t, _, write) => {
    const classId = await createClass(t, write.assets, { code: 'PORTEUR', name: 'Porteur', meters: [], requiredIdentifiers: [] });
    const team = await createTeam(t, write.organization, { parent: site.id, code: 'EQ-1', name: 'Équipe fictive' });
    return { tenant, entity: nodeId, site: site.id, otherSite: otherSite.id, team, admin: member, classId };
  });
}
const ago = (hours: number) => new Date(Date.now() - hours * 3_600_000);
const truck = (org: Company, code = 'CAM-1', site = org.site): Promise<AssetId> =>
  as(org, org.admin, async (t, _, write) => {
    const { assetId } = await registerAsset(t, write.assets, { siteNodeId: site, classId: org.classId, internalCode: code, identifiers: {}, readings: [] });
    await activateAsset(t, write.assets, assetId);
    return assetId;
  });
const depart = (org: Company, asset: AssetId, hours: number, to = org.otherSite, member = org.admin) =>
  as(org, member, (t, _, write) => startMovement(t, write.assets, asset, { to, departedAt: ago(hours), reason: null }));
const arrive = (org: Company, movement: AssetMovementId, hours: number, member = org.admin) =>
  as(org, member, (t, _, write) => confirmArrival(t, write.assets, movement, ago(hours)));
const cancel = (org: Company, movement: AssetMovementId, member = org.admin) =>
  as(org, member, (t, _, write) => cancelMovement(t, write.assets, movement, 'Pas parti'));
const team = (org: Company): AssignmentRequest['holder'] => ({ kind: 'TEAM', id: org.team });
const assign = (org: Company, asset: AssetId, holder: AssignmentRequest['holder'], from: number, to: number | null = null, member = org.admin) =>
  as(org, member, (t, _, write) => assignAsset(t, write.assets, asset, { holder, startsAt: ago(from), endsAt: to === null ? null : ago(to) }));
const allow = (org: Company, allowed = true) =>
  as(org, org.admin, (t, _, write) => setPersonPolicy(t, write.people, { allowed, legalReference: allowed ? 'Formalité fictive' : null }));
const person = async (org: Company, name = 'Personne Fictive'): Promise<{ kind: 'PERSON'; id: PersonId }> => ({
  kind: 'PERSON',
  id: await as(org, org.admin, (t, _, write) => createPerson(t, write.people, { name, kind: 'DRIVER', employer: null })),
});
const read = async (org: Company, asset: AssetId, hours = 0, member = org.admin) =>
  assetCustodyResponse.parse(await as(org, member, (t, reader) => readAssetCustody(t, reader.assets, asset, { at: ago(hours), limit: 50 })));
const list = async (org: Company, member = org.admin) =>
  custodyResponse.parse(await as(org, member, (t, reader) => listCustody(t, reader.assets, { limit: 50 })));
const refusal = async (work: Promise<unknown>): Promise<string> => {
  try {
    await work;
    return 'accepté';
  } catch (error) {
    if (error instanceof AccessDenied) return 'accès refusé';
    if (error instanceof RuleViolation) return error.rule;
    if (error instanceof pg.DatabaseError) return [error.code, error.constraint].filter(Boolean).join(' ');
    throw error;
  }
};
/** L'équipement est enregistré depuis dix jours : l'heure de la base ne se choisit pas, un essai la recule. */
const registeredLongAgo = async (asset: AssetId) => {
  await admin.query('BEGIN');
  await admin.query('SET LOCAL session_replication_role = replica');
  await admin.query('UPDATE assets.asset SET created_at = $2 WHERE id = $1', [asset, ago(240)]);
  await admin.query('COMMIT');
};

describe('transferts', () => {
  it('un départ ne déplace rien ; l’arrivée confirmée déplace, sans changer le cycle de vie', async () => {
    const org = await company();
    const asset = await truck(org);
    const movement = await depart(org, asset, 5);
    expect(await read(org, asset)).toMatchObject({
      site: { id: org.site },
      movement: { id: movement, canReceive: true, canCancel: true },
      answer: { site: null, transit: { from: { id: org.site }, to: { id: org.otherSite } } },
    });
    expect((await list(org)).enRoute).toMatchObject([{ code: 'CAM-1', canOpen: true }]);
    await arrive(org, movement, 1);
    const seen = await read(org, asset);
    expect(seen).toMatchObject({ site: { id: org.otherSite }, movement: null, answer: { site: { id: org.otherSite }, transit: null } });
    expect((await list(org)).enRoute).toEqual([]);
    expect((await as(org, org.admin, (t, reader) => readAsset(t, reader.assets, asset))).lifecycle).toBe('ACTIVE');
    expect(await refusal(arrive(org, movement, 0))).toBe('assets.movement_ended');
    expect(await refusal(cancel(org, movement))).toBe('assets.movement_ended');
  });

  it('un transfert annulé ne compte pas, et l’équipement repart', async () => {
    const org = await company();
    const asset = await truck(org);
    await registeredLongAgo(asset);
    await cancel(org, await depart(org, asset, 5));
    expect(await read(org, asset, 3)).toMatchObject({ answer: { site: { id: org.site }, transit: null }, movements: [{ cancelled: { reason: 'Pas parti' } }] });
    await depart(org, asset, 2);
    expect(await refusal(depart(org, asset, 1))).toBe('assets.movement_open');
  });

  it('refuse un trajet impossible', async () => {
    const org = await company();
    const asset = await truck(org);
    expect(await refusal(depart(org, asset, 1, org.site))).toBe('assets.movement_same_site');
    expect(await refusal(depart(org, asset, 1, org.entity))).toBe('assets.not_a_site');
    expect(await refusal(depart(org, asset, -1))).toBe('assets.custody_future');
    const movement = await depart(org, asset, 3);
    expect(await refusal(arrive(org, movement, 4))).toBe('assets.arrival_order');
    expect(await refusal(arrive(org, movement, -1))).toBe('assets.custody_future');
    await arrive(org, movement, 2);
    expect(await refusal(depart(org, asset, 2.5, org.site))).toBe('assets.movement_order');
    await as(org, org.admin, (t, _, write) => endNode(t, write.organization, org.site));
    expect(await refusal(depart(org, asset, 1, org.site))).toBe('assets.site_closed');
  });

  it('le site qui reçoit confirme, celui qui envoie annule, et chacun ne voit que ses lieux', async () => {
    const org = await company();
    const asset = await truck(org);
    const [sender, receiver] = [await memberWith(org, 'FLEET_MANAGER', org.site), await memberWith(org, 'FLEET_MANAGER', org.otherSite)];
    // Il ne voit pas l'autre site : il ne peut pas y envoyer.
    expect(await refusal(depart(org, asset, 5, org.otherSite, sender))).toBe('accès refusé');
    const movement = await depart(org, asset, 5);
    expect(await list(org, receiver)).toMatchObject({ assets: [], enRoute: [{ canReceive: true, canCancel: false, canOpen: false }] });
    expect(await list(org, sender)).toMatchObject({ assets: [{ enRoute: true }], enRoute: [{ canReceive: false, canCancel: true, canOpen: true }] });
    expect(await refusal(read(org, asset, 0, receiver))).toBe('accès refusé');
    expect(await refusal(arrive(org, movement, 1, sender))).toBe('accès refusé');
    expect(await refusal(cancel(org, movement, receiver))).toBe('accès refusé');
    await arrive(org, movement, 1, receiver);
    expect(await refusal(read(org, asset, 0, sender))).toBe('accès refusé');
    expect(await read(org, asset, 0, receiver)).toMatchObject({ site: { id: org.otherSite } });
  });
});

describe('affectations', () => {
  it('dit qui avait l’équipement, et où il était, à chaque date', async () => {
    const org = await company();
    const asset = await truck(org);
    await registeredLongAgo(asset);
    await allow(org);
    const [first, next] = [await person(org, 'Première Personne'), await person(org, 'Seconde Personne')];
    await assign(org, asset, first, 100, 80);
    await assign(org, asset, next, 60);
    await arrive(org, await depart(org, asset, 50), 40);
    await assign(org, asset, team(org), 30);
    const at = async (hours: number) => {
      const { site, transit, holder } = (await read(org, asset, hours)).answer;
      return [site?.id ?? (transit ? 'en route' : null), holder?.name ?? null];
    };
    expect(await at(300)).toEqual([null, null]);
    expect(await at(120)).toEqual([org.site, null]);
    expect(await at(90)).toEqual([org.site, 'Première Personne']);
    expect(await at(70)).toEqual([org.site, null]);
    expect(await at(55)).toEqual([org.site, 'Seconde Personne']);
    expect(await at(45)).toEqual(['en route', 'Seconde Personne']);
    // L'arrivée rend l'équipement : la suite est une nouvelle affectation.
    expect(await at(35)).toEqual([org.otherSite, null]);
    expect(await at(0)).toEqual([org.otherSite, 'Équipe fictive']);
    expect(await list(org)).toMatchObject({ held: 1, free: 0, assets: [{ holder: { kind: 'TEAM', name: 'Équipe fictive' } }] });
  });

  it('refuse un chevauchement, une date future et un transfert au milieu', async () => {
    const org = await company();
    const asset = await truck(org);
    const held = await assign(org, asset, team(org), 10);
    expect(await refusal(assign(org, asset, team(org), 5))).toBe('assets.assignment_overlap');
    expect(await refusal(assign(org, asset, team(org), 12, 9))).toBe('assets.assignment_overlap');
    await assign(org, asset, team(org), 12, 11);
    expect(await refusal(depart(org, asset, 11))).toBe('assets.movement_order');
    const end = (hours: number) => as(org, org.admin, (t, _, write) => endAssignment(t, write.assets, held, ago(hours)));
    expect(await refusal(end(11))).toBe('assets.assignment_order');
    expect(await refusal(end(-1))).toBe('assets.custody_future');
    await end(8);
    expect(await refusal(end(7))).toBe('assets.assignment_ended');
    expect(await refusal(assign(org, asset, team(org), -1))).toBe('assets.custody_future');
    const movement = await depart(org, asset, 6);
    expect(await refusal(assign(org, asset, team(org), 5))).toBe('assets.assignment_movement');
    await arrive(org, movement, 4);
    expect(await refusal(assign(org, asset, team(org), 5))).toBe('assets.assignment_movement');
    await assign(org, asset, team(org), 3);
    expect(await refusal(assign(org, asset, { kind: 'TEAM', id: org.site }, 7, 7))).toBe('assets.not_a_team');
  });

  it('une arrivée rend l’équipement : aucune affectation ne l’enjambe, dans aucun ordre', async () => {
    const org = await company();
    const [asset, other] = [await truck(org), await truck(org, 'CAM-2')];
    await arrive(org, await depart(org, asset, 50), 40);
    expect(await refusal(assign(org, asset, team(org), 60, 20))).toBe('assets.assignment_movement');
    await assign(org, asset, team(org), 60, 41);
    await assign(org, asset, team(org), 39, 20);
    // Rendu après l'arrivée qu'on veut confirmer : les deux ne peuvent pas être vrais.
    const held = await assign(org, other, team(org), 10);
    const movement = await depart(org, other, 8);
    await as(org, org.admin, (t, _, write) => endAssignment(t, write.assets, held, ago(2)));
    expect(await refusal(arrive(org, movement, 6))).toBe('assets.arrival_before_return');
    await arrive(org, movement, 1);
  });

  it('l’arrivée qui rend l’équipement le dit : un événement, et une ligne au carnet pour une personne', async () => {
    const org = await company();
    const asset = await truck(org);
    await allow(org);
    const holder = await person(org);
    const held = await assign(org, asset, holder, 10);
    await arrive(org, await depart(org, asset, 5), 1);
    const { rows } = await admin.query<{ steps: string[]; updates: number }>(
      `SELECT (SELECT array_agg(o.payload ->> 'step' ORDER BY o.aggregate_version) FROM events.outbox_event o WHERE o.tenant_id = $1 AND o.aggregate_id = $2) AS steps,
         (SELECT count(*)::int FROM privacy.processing_activity_log WHERE tenant_id = $1 AND operation = 'UPDATE' AND subject_id = $3) AS updates`,
      [org.tenant, held, holder.id],
    );
    expect(rows).toEqual([{ steps: ['STARTED', 'ENDED'], updates: 1 }]);
  });

  it('un équipement sorti n’est plus sur aucun site, mais son passé reste', async () => {
    const org = await company();
    const asset = await truck(org);
    await registeredLongAgo(asset);
    await as(org, org.admin, (t, _, write) => retireAsset(t, write.assets, asset, null));
    expect((await read(org, asset)).answer).toMatchObject({ exited: true, site: null, transit: null });
    expect((await read(org, asset, 5)).answer).toMatchObject({ exited: false, site: { id: org.site } });
  });

  it('une affectation annulée ne dit plus qui l’avait, et libère la période', async () => {
    const org = await company();
    const asset = await truck(org);
    const wrong = await assign(org, asset, team(org), 10);
    const undo = () => as(org, org.admin, (t, _, write) => voidAssignment(t, write.assets, wrong, 'Mauvaise équipe'));
    await undo();
    expect(await refusal(undo())).toBe('assets.assignment_ended');
    expect(await read(org, asset, 5)).toMatchObject({ answer: { holder: null }, assignments: [{ voided: { reason: 'Mauvaise équipe' } }] });
    await assign(org, asset, team(org), 10);
  });

  it('un équipement en route ou confié ne sort pas du parc', async () => {
    const org = await company();
    const [moving, held] = [await truck(org, 'EN-ROUTE'), await truck(org, 'CONFIE')];
    const movement = await depart(org, moving, 2);
    await assign(org, held, team(org), 2);
    const retire = (asset: AssetId) => as(org, org.admin, (t, _, write) => retireAsset(t, write.assets, asset, null));
    expect([await refusal(retire(moving)), await refusal(retire(held))]).toEqual(['assets.exit_custody', 'assets.exit_custody']);
    await cancel(org, movement);
    await retire(moving);
    expect(await refusal(depart(org, moving, 1))).toBe('assets.asset_retired');
    expect(await refusal(assign(org, moving, team(org), 1))).toBe('assets.asset_retired');
  });

  it('deux affectations au même moment : une seule passe', async () => {
    const org = await company();
    const asset = await truck(org);
    const insert = (on: pg.Client) =>
      on.query('INSERT INTO assets.asset_assignment (tenant_id, asset_id, team_node_id, starts_at, created_by) VALUES ($1, $2, $3, $4, $5)', [org.tenant, asset, org.team, ago(1), org.admin.id]);
    const late = race(
      admin,
      (hold) =>
        inTenant(app, org.tenant, async () => {
          await insert(app);
          await hold();
        }),
      () => refusal(inTenant(second, org.tenant, () => insert(second))),
    );
    expect(await late).toBe('23514 asset_assignment_overlap');
  });
});

describe('nommer une personne (loi 18-07)', () => {
  it('sans formalité, aucun nom ne s’écrit, mais une équipe peut avoir l’équipement', async () => {
    const org = await company();
    const asset = await truck(org);
    expect(await refusal(person(org))).toBe('organization.person_not_allowed');
    await assign(org, asset, team(org), 5, 4);
    await allow(org);
    const holder = await person(org);
    await assign(org, asset, holder, 3, 2);
    await allow(org, false);
    // Le verrou refermé garde l'historique et n'accepte plus aucun nom.
    expect(await refusal(person(org))).toBe('organization.person_not_allowed');
    expect(await refusal(assign(org, asset, holder, 1))).toBe('assets.person_not_allowed');
    expect((await read(org, asset, 2.5)).answer.holder).toEqual({ kind: 'PERSON', name: 'Personne Fictive' });
  });

  it('le nom ne se montre qu’avec le droit de le lire, et chaque lecture s’inscrit au carnet', async () => {
    const org = await company();
    const asset = await truck(org);
    await allow(org);
    const holder = await person(org);
    await assign(org, asset, holder, 3);
    const entries = async (operation: string) => {
      const { rows } = await admin.query<{ count: number }>(
        `SELECT count(*)::int AS count FROM privacy.processing_activity_log WHERE tenant_id = $1 AND operation = $2 AND subject_type = 'person' AND subject_id = $3`,
        [org.tenant, operation, holder.id],
      );
      return rows[0]?.count;
    };
    expect([await entries('COLLECT'), await entries('READ')]).toEqual([2, 0]);
    const mechanic = await memberWith(org, 'WORKSHOP_MANAGER');
    expect(await read(org, asset, 0, mechanic)).toMatchObject({ canReadNames: false, canAssign: false, answer: { holder: { kind: 'PERSON', name: null } }, assignments: [{ holder: { name: null } }] });
    expect(await list(org, mechanic)).toMatchObject({ canReadNames: false, assets: [{ holder: { kind: 'PERSON', name: null } }] });
    expect(await entries('READ')).toBe(0);
    await read(org, asset);
    await list(org);
    expect(await entries('READ')).toBe(2);
    expect(peopleResponse.parse(await as(org, org.admin, (t, _, write) => readPeople(t, write.people)))).toMatchObject({ policy: { allowed: true, legalReference: 'Formalité fictive' }, people: [{ name: 'Personne Fictive' }] });
    expect(await entries('READ')).toBe(3);
    expect(await refusal(as(org, mechanic, (t, _, write) => readPeople(t, write.people)))).toBe('accès refusé');
  });

  it('seul l’administrateur ouvre le verrou ; une fiche se corrige et se ferme, sauf si la personne a un équipement', async () => {
    const org = await company();
    const asset = await truck(org);
    const manager = await memberWith(org, 'FLEET_MANAGER');
    expect(await refusal(as(org, manager, (t, _, write) => setPersonPolicy(t, write.people, { allowed: true, legalReference: 'X' })))).toBe('accès refusé');
    await allow(org);
    const holder = await person(org);
    const held = await assign(org, asset, holder, 3, null, manager);
    const change = { name: 'Nom Corrigé', kind: 'EMPLOYEE', employer: null } as const;
    await as(org, manager, (t, _, write) => correctPerson(t, write.people, holder.id, change));
    expect((await read(org, asset)).answer.holder?.name).toBe('Nom Corrigé');
    const close = () => as(org, manager, (t, _, write) => closePerson(t, write.people, holder.id));
    expect(await refusal(close())).toBe('organization.person_holds_asset');
    await as(org, manager, (t, _, write) => endAssignment(t, write.assets, held, ago(1)));
    await close();
    expect(await refusal(close())).toBe('organization.person_closed');
    expect(await refusal(assign(org, asset, holder, 0.5))).toBe('assets.person_closed');
    expect((await as(org, manager, (t, _, write) => readPeople(t, write.people))).people).toEqual([]);
    // Le droit de rectification reste, personne partie et verrou refermé ; l'audit garde qui a corrigé, sans aucun nom.
    await allow(org, false);
    await as(org, manager, (t, _, write) => correctPerson(t, write.people, holder.id, { ...change, name: 'Nom Exact' }));
    expect((await read(org, asset, 2)).answer.holder?.name).toBe('Nom Exact');
    const { rows } = await admin.query<{ actor: string }>(
      `SELECT actor_id AS actor FROM ops.audit_log WHERE tenant_id = $1 AND object_id = $2 ORDER BY id DESC LIMIT 1`,
      [org.tenant, holder.id],
    );
    expect(rows).toEqual([{ actor: manager.id }]);
  });

  it('un motif d’annulation peut citer quelqu’un : il se lit avec le même droit que les noms', async () => {
    const org = await company();
    const asset = await truck(org);
    const wrong = await assign(org, asset, team(org), 3);
    await as(org, org.admin, (t, _, write) => voidAssignment(t, write.assets, wrong, 'Un nom cité'));
    const mechanic = await memberWith(org, 'WORKSHOP_MANAGER');
    expect((await read(org, asset)).assignments).toMatchObject([{ voided: { reason: 'Un nom cité' } }]);
    expect((await read(org, asset, 0, mechanic)).assignments).toMatchObject([{ voided: { reason: null } }]);
  });

  it('aucun nom ni motif ne part dans le journal d’audit ou dans un événement', async () => {
    const org = await company();
    const asset = await truck(org);
    await allow(org);
    const holder = await person(org, 'NOM-SECRET');
    const held = await assign(org, asset, holder, 3);
    await as(org, org.admin, (t, _, write) => correctPerson(t, write.people, holder.id, { name: 'AUTRE-SECRET', kind: 'DRIVER', employer: 'EMPLOYEUR-SECRET' }));
    await as(org, org.admin, (t, _, write) => voidAssignment(t, write.assets, held, 'MOTIF-SECRET'));
    await as(org, org.admin, async (t, _, write) => {
      const movement = await startMovement(t, write.assets, asset, { to: org.otherSite, departedAt: ago(1), reason: 'DEPART-SECRET' });
      await cancelMovement(t, write.assets, movement, 'ANNULATION-SECRET');
    });
    const { rows } = await admin.query<{ audit: string; events: string }>(
      `SELECT (SELECT string_agg(to_jsonb(l)::text, '') FROM ops.audit_log l WHERE tenant_id = $1) AS audit,
         (SELECT string_agg(to_jsonb(o)::text, '') FROM events.outbox_event o WHERE tenant_id = $1) AS events`,
      [org.tenant],
    );
    expect(rows[0]?.audit).toContain(holder.id);
    expect(rows[0]?.audit).not.toMatch(/SECRET/);
    expect(rows[0]?.events).toContain('AssetAssigned');
    expect(rows[0]?.events).not.toContain(holder.id);
    expect(rows[0]?.events).not.toMatch(/SECRET/);
  });
});

describe('la base seule', () => {
  it('le site d’un équipement ne change que par une arrivée confirmée', async () => {
    const org = await company();
    const asset = await truck(org);
    const direct = (...steps: [string, unknown[]][]) =>
      refusal(
        inTenant(app, org.tenant, async () => {
          for (const [text, values] of steps) await app.query(text, values);
        }),
      );
    const move: [string, unknown[]] = [
      'UPDATE org.operational_entity SET org_node_id = $2 WHERE id = (SELECT entity_id FROM assets.asset WHERE id = $1)',
      [asset, org.otherSite],
    ];
    expect(await direct(move)).toBe('23514 asset_place_arrival');
    const movement = await depart(org, asset, 3);
    expect(await direct(move)).toBe('23514 asset_place_arrival');
    const receive: [string, unknown[]] = ['UPDATE assets.asset_movement SET arrived_at = $2, received_by = $3 WHERE id = $1', [movement, ago(1), org.admin.id]];
    expect(await direct(receive)).toBe('23514 asset_movement_place');
    expect(await direct(receive, move)).toBe('accepté');
    // Une arrivée d'hier ne permet pas de repartir aujourd'hui sans transfert.
    expect(await direct([move[0], [asset, org.site]])).toBe('23514 asset_place_arrival');
    expect(await direct(['UPDATE assets.asset_movement SET arrived_at = $2 WHERE id = $1', [movement, ago(2)]])).toBe('23514 asset_movement_ended');
    expect(await direct(['UPDATE assets.asset_movement SET to_node_id = $2 WHERE id = $1', [movement, org.site]])).toBe('42501');
  });

  it('une arrivée ne laisse pas l’équipement confié au départ', async () => {
    const org = await company();
    const asset = await truck(org);
    await assign(org, asset, team(org), 5);
    const movement = await depart(org, asset, 3);
    const skipped = inTenant(app, org.tenant, async () => {
      await app.query('UPDATE assets.asset_movement SET arrived_at = $2, received_by = $3 WHERE id = $1', [movement, ago(1), org.admin.id]);
      await app.query('UPDATE org.operational_entity SET org_node_id = $2 WHERE id = (SELECT entity_id FROM assets.asset WHERE id = $1)', [asset, org.otherSite]);
    });
    expect(await refusal(skipped)).toBe('23514 asset_movement_holder');
  });

  it('chaque ligne porte son auteur, un seul détenteur, une seule fin et une vraie origine', async () => {
    const org = await company();
    const asset = await truck(org);
    await allow(org);
    const holder = await person(org);
    const other = await memberWith(org, 'FLEET_MANAGER');
    const direct = (text: string, values: unknown[], actor?: MembershipId) =>
      refusal(
        inTenant(app, org.tenant, async () => {
          if (actor) await app.query("SELECT set_config('app.actor_id', $1, true)", [actor]);
          await app.query(text, values);
        }),
      );
    const policy = 'INSERT INTO org.person_policy (tenant_id, people_allowed, created_by) VALUES ($1, $2, $3)';
    const move = 'INSERT INTO assets.asset_movement (tenant_id, asset_id, from_node_id, to_node_id, departed_at, created_by) VALUES ($1, $2, $3, $4, now(), $5)';
    const give = 'INSERT INTO assets.asset_assignment (tenant_id, asset_id, person_id, team_node_id, starts_at, created_by) VALUES ($1, $2, $3, $4, $5, $6)';
    const { id: author } = org.admin;
    // L'auteur écrit est toujours la personne connectée.
    expect(await direct(policy, [org.tenant, false, author], other.id)).toBe('23514 person_policy_actor');
    expect(await direct("INSERT INTO org.person (tenant_id, display_name, kind, created_by) VALUES ($1, 'X', 'DRIVER', $2)", [org.tenant, author], other.id)).toBe('23514 person_actor');
    expect(await direct(move, [org.tenant, asset, org.site, org.otherSite, author], other.id)).toBe('23514 asset_movement_actor');
    expect(await direct(give, [org.tenant, asset, null, org.team, ago(1), author], other.id)).toBe('23514 asset_assignment_actor');
    // Ce que l'API ne laisse pas passer, la base le refuse aussi.
    expect(await direct(policy, [org.tenant, true, author])).toBe('23514 person_policy_reference');
    expect(await direct(move, [org.tenant, asset, org.otherSite, org.site, author])).toBe('23514 asset_movement_origin');
    expect(await direct(move, [org.tenant, asset, org.site, org.entity, author])).toBe('23514 asset_movement_site');
    expect(await direct(give, [org.tenant, asset, null, org.site, ago(1), author])).toBe('23514 asset_assignment_team');
    expect(await direct(give, [org.tenant, asset, holder.id, org.team, ago(1), author])).toBe('23514 asset_assignment_one_holder');
    expect(await direct(give, [org.tenant, asset, null, null, ago(1), author])).toBe('23514 asset_assignment_one_holder');

    const held = await assign(org, asset, team(org), 5, 4);
    await direct('UPDATE assets.asset_assignment SET voided_by = $2, void_reason = $3, ends_at = $4 WHERE id = $1', [held, author, 'Faux', ago(1)]);
    const [voided] = (await read(org, asset)).assignments;
    expect(voided?.voided).not.toBeNull();
    // Annuler ne change pas la période écrite.
    expect(Date.now() - Date.parse(voided?.endsAt ?? '')).toBeGreaterThan(3 * 3_600_000);

    const movement = await depart(org, asset, 3);
    const both = 'UPDATE assets.asset_movement SET arrived_at = $2, received_by = $3, cancelled_by = $3, cancel_reason = $4 WHERE id = $1';
    expect(await direct(both, [movement, ago(1), author, 'Les deux'])).toBe('23514 asset_movement_one_end');
  });

  it('pendant une sortie du parc, un départ de personne ou un réglage du verrou, l’autre geste attend puis se juge', async () => {
    const org = await company();
    const asset = await truck(org);
    await allow(org);
    const holder = await person(org);
    const { id: author } = org.admin;
    /** `first` reste ouverte pendant que `next` s'exécute sur une autre connexion. */
    const during = (first: [string, unknown[]], next: [string, unknown[]]) =>
      race(
        admin,
        (hold) =>
          inTenant(app, org.tenant, async () => {
            await app.query(...first);
            await hold();
          }),
        () => refusal(inTenant(second, org.tenant, () => second.query(...next))),
      );
    const give = 'INSERT INTO assets.asset_assignment (tenant_id, asset_id, person_id, starts_at, created_by) VALUES ($1, $2, $3, $4, $5)';
    expect(await during(['UPDATE org.person SET closed_by = $2 WHERE id = $1', [holder.id, author]], [give, [org.tenant, asset, holder.id, ago(1), author]])).toBe('23514 person_closed');
    const move = 'INSERT INTO assets.asset_movement (tenant_id, asset_id, from_node_id, to_node_id, departed_at, created_by) VALUES ($1, $2, $3, $4, $5, $6)';
    expect(await during(["UPDATE assets.asset SET lifecycle = 'RETIRED' WHERE id = $1", [asset]], [move, [org.tenant, asset, org.site, org.otherSite, ago(1), author]])).toBe('23514 custody_asset_retired');

    const ended: string[] = [];
    const policy = (on: pg.Client, hold?: () => Promise<void>) =>
      inTenant(on, org.tenant, async () => {
        await on.query('INSERT INTO org.person_policy (tenant_id, people_allowed, created_by) VALUES ($1, false, $2)', [org.tenant, author]);
        await hold?.();
      }).then(() => ended.push(on === app ? 'premier' : 'second'));
    await race(admin, (hold) => policy(app, hold), () => policy(second));
    expect(ended).toEqual(['premier', 'second']);
  });

  it('un accès support n’écrit ni transfert, ni affectation, ni personne, ni verrou', async () => {
    const org = await company();
    const asset = await truck(org);
    const support = (text: string, values: unknown[]) =>
      refusal(
        inTenant(app, org.tenant, async () => {
          await app.query("SELECT set_config('app.actor_kind', 'SUPPORT', true)");
          await app.query(text, values);
        }),
      );
    expect([
      await support('INSERT INTO assets.asset_movement (tenant_id, asset_id, from_node_id, to_node_id, departed_at, created_by) VALUES ($1, $2, $3, $4, now(), $5)', [org.tenant, asset, org.site, org.otherSite, org.admin.id]),
      await support('INSERT INTO assets.asset_assignment (tenant_id, asset_id, team_node_id, starts_at, created_by) VALUES ($1, $2, $3, now(), $4)', [org.tenant, asset, org.team, org.admin.id]),
      await support("INSERT INTO org.person (tenant_id, display_name, kind, created_by) VALUES ($1, 'X', 'DRIVER', $2)", [org.tenant, org.admin.id]),
      await support('INSERT INTO org.person_policy (tenant_id, people_allowed, created_by) VALUES ($1, false, $2)', [org.tenant, org.admin.id]),
    ]).toEqual(['23514 asset_movement_support', '23514 asset_assignment_support', '23514 person_support', '23514 person_policy_support']);
  });

  it("n'atteint rien d'un autre client", async () => {
    const [org, other] = [await company(), await company()];
    const [mine, theirs] = [await truck(org), await truck(other)];
    const movement = await depart(other, theirs, 3);
    await allow(org);
    await allow(other);
    const stranger = await person(other);
    expect(await refusal(depart(org, mine, 1, other.site))).toBe('accès refusé');
    expect(await refusal(depart(org, theirs, 1))).toBe('accès refusé');
    expect(await refusal(arrive(org, movement, 1))).toBe('accès refusé');
    expect(await refusal(assign(org, mine, stranger, 1))).toBe('accès refusé');
    expect(await refusal(assign(org, mine, team(other), 1))).toBe('accès refusé');
    expect(await refusal(as(org, org.admin, (t, _, write) => closePerson(t, write.people, stranger.id)))).toBe('accès refusé');
    expect(await list(org)).toMatchObject({ enRoute: [], assets: [{ assetId: mine }] });
  });
});
