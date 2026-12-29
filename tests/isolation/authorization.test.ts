// Qui peut faire quoi, sur quel nœud, chez quel client, maintenant : la matrice des accès interdits.
import { randomUUID } from 'node:crypto';
import {
  callAuthFunction,
  openDatabase,
  sql,
  withTenant,
  type Database,
  type TenantTransaction,
} from '@nexttransit/database';
import {
  assignableRoles,
  type AssignableRole,
  type MembershipId,
  type OrgNodeId,
  type TenantId,
  type UserId,
} from '@nexttransit/domain';
import {
  assignRole,
  authorize,
  changeMembershipStatus,
  endRole,
  grantSupportAccess,
  listMemberships,
  permissions,
  resolveAccess,
  revokeSupportAccess,
  type Actor,
  type Permission,
} from '@nexttransit/identity';
import { createNode, endNode, listNodes, moveNode } from '@nexttransit/organization';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startProductDatabase, type ProductDatabase } from './database.ts';
import { fixture } from './fixture.ts';
import { race } from './race.ts';
import { inTenant } from './two-tenants.ts';

let database: ProductDatabase;
let owner: pg.Client;
let api: Database;
let auth: Database;
let make: ReturnType<typeof fixture>;
let world: Awaited<ReturnType<typeof buildWorld>>;

beforeAll(async () => {
  database = await startProductDatabase();
  owner = await database.connect('nt_owner');
  make = fixture(await database.connect('nt_owner'));
  const onError = (error: Error) => {
    throw error;
  };
  api = openDatabase(database.urlOf('nt_app'), { maxConnections: 4, onError });
  auth = openDatabase(database.urlOf('nt_auth'), { maxConnections: 1, onError });
  // Trois rôles d'essai : chacun a un droit d'administration sans avoir les autres.
  await owner.query(`
    INSERT INTO iam.role VALUES ('ESSAI_ROLES'), ('ESSAI_SUPPORT'), ('ESSAI_MEMBRES');
    INSERT INTO iam.role_permission VALUES
      ('ESSAI_ROLES', 'role.assign'), ('ESSAI_ROLES', 'organization.read'),
      ('ESSAI_ROLES', 'import.read'), ('ESSAI_ROLES', 'import.manage'),
      ('ESSAI_ROLES', 'asset.read'), ('ESSAI_ROLES', 'asset.manage'), ('ESSAI_ROLES', 'meter.record'),
      ('ESSAI_ROLES', 'expense.read'), ('ESSAI_ROLES', 'fuel.read'), ('ESSAI_ROLES', 'downtime_cost.read'), ('ESSAI_ROLES', 'expense.manage'),
      ('ESSAI_ROLES', 'contract.read'), ('ESSAI_ROLES', 'contract.manage'), ('ESSAI_ROLES', 'contract.confirm'),
      ('ESSAI_ROLES', 'defect.report'), ('ESSAI_ROLES', 'downtime.declare'), ('ESSAI_ROLES', 'downtime.plan'),
      ('ESSAI_ROLES', 'work_order.propose'), ('ESSAI_ROLES', 'service_plan.manage'), ('ESSAI_ROLES', 'inspection.record'), ('ESSAI_ROLES', 'inspection_limit.manage'),
      ('ESSAI_ROLES', 'decision_case.read'), ('ESSAI_ROLES', 'decision_case.prepare'), ('ESSAI_ROLES', 'decision_case.decide'),
      ('ESSAI_ROLES', 'decision_action.execute'),
      ('ESSAI_ROLES', 'alert.read'), ('ESSAI_ROLES', 'alert.treat'),
      ('ESSAI_ROLES', 'assignment.read'), ('ESSAI_ROLES', 'assignment.manage'),
      ('ESSAI_ROLES', 'position.read'), ('ESSAI_ROLES', 'device.manage'),
      ('ESSAI_SUPPORT', 'support.grant'), ('ESSAI_MEMBRES', 'member.manage');`);
  world = await buildWorld();
});
afterAll(async () => {
  await (api as Database | undefined)?.close();
  await (auth as Database | undefined)?.close();
  await (database as ProductDatabase | undefined)?.stop();
});

/**
 * Client A :   entité ─┬─ région ─┬─ dépôt ── équipe
 *                      │          ├─ voisin
 *                      │          └─ fermé (terminé) ── sous-fermé
 *                      └─ autre région ── loin
 */
async function buildWorld() {
  const a = await make.tenant();
  const entity = await make.node(a, 'LEGAL_ENTITY');
  const region = await make.node(a, 'BUSINESS_UNIT', entity);
  const otherRegion = await make.node(a, 'BUSINESS_UNIT', entity);
  const site = await make.node(a, 'SITE', region);
  const closed = await make.node(a, 'SITE', region, { from: -3, to: -1 });
  const closedEntity = await make.node(a, 'LEGAL_ENTITY', undefined, { from: -3, to: -1 });
  const nodes = {
    entity: entity.id,
    region: region.id,
    otherRegion: otherRegion.id,
    site: site.id,
    team: (await make.node(a, 'TEAM', site)).id,
    neighbour: (await make.node(a, 'SITE', region)).id,
    far: (await make.node(a, 'SITE', otherRegion)).id,
    closed: closed.id,
    closedEntity: closedEntity.id,
    underClosedEntity: (await make.node(a, 'SITE', closedEntity)).id,
    underClosed: (await make.node(a, 'TEAM', closed)).id,
    upcoming: (await make.node(a, 'SITE', region, { from: 2 })).id,
  };

  type Period = Parameters<typeof make.role>[4];
  const memberWith = async (
    role: string | null,
    node: OrgNodeId | null = null,
    period?: Period,
    status: 'ACTIVE' | 'SUSPENDED' | 'REVOKED' = 'ACTIVE',
  ) => {
    const member = await make.member(a, { status });
    const assignment = role ? await make.role(a, member.id, role, node, period) : '';
    return { ...member, assignment };
  };
  const admin = await memberWith('TENANT_ADMIN');
  const members = {
    admin,
    secondAdmin: await memberWith('TENANT_ADMIN'),
    regionAdmin: await memberWith('TENANT_ADMIN', nodes.region),
    manager: await memberWith('FLEET_MANAGER', nodes.site),
    auditor: await memberWith('AUDITOR'),
    nobody: await memberWith(null),
    technician: await memberWith('TECHNICIAN'),
    roleGiver: await memberWith('ESSAI_ROLES'),
    supportGiver: await memberWith('ESSAI_SUPPORT'),
    memberManager: await memberWith('ESSAI_MEMBRES', nodes.entity),
    clientMemberManager: await memberWith('ESSAI_MEMBRES'),
    hourAdmin: await memberWith('TENANT_ADMIN', null, { to: 1 }),
    expired: await memberWith('TENANT_ADMIN', null, { from: -3, to: -1 }),
    upcoming: await memberWith('TENANT_ADMIN', null, { from: 2 }),
    ofClosed: await memberWith('TENANT_ADMIN', nodes.closed),
    suspended: await memberWith('TENANT_ADMIN', null, {}, 'SUSPENDED'),
    revoked: await memberWith('TENANT_ADMIN', null, {}, 'REVOKED'),
    suspendedWithSupport: await memberWith(null, null, {}, 'SUSPENDED'),
  };
  const support = {
    valid: await make.support(a, admin.id, nodes.site),
    expired: await make.support(a, admin.id, null, { from: -3, to: -1 }),
    revoked: await make.support(a, admin.id, null, { revoked: true }),
    suspendedMember: await make.support(a, admin.id, null, { userId: members.suspendedWithSupport.userId }),
  };

  const other = async (status: 'ACTIVE' | 'SUSPENDED' | 'CLOSED') => {
    const id = await make.tenant(status);
    const entityOf = await make.node(id, 'LEGAL_ENTITY');
    const adminOf = await make.member(id);
    const assignment = await make.role(id, adminOf.id, 'TENANT_ADMIN', null);
    const supportOf = await make.support(id, adminOf.id, null);
    return { id, node: entityOf.id, admin: adminOf, assignment, support: supportOf };
  };
  const disabled = await make.user('DISABLED');
  await make.member(a, { userId: disabled });
  return {
    a,
    nodes,
    members,
    support,
    b: await other('ACTIVE'),
    suspended: await other('SUSPENDED'),
    closed: await other('CLOSED'),
    disabled,
  };
}

class Undo extends Error {
  readonly value: unknown;
  constructor(value: unknown) {
    super('Annulation voulue');
    this.value = value;
  }
}

/** Exécute dans le client A (ou un autre) et annule tout : aucun essai n'en influence un autre. */
async function attempt(
  work: (transaction: TenantTransaction) => Promise<unknown>,
  tenant: TenantId = world.a,
): Promise<unknown> {
  try {
    await withTenant(api, tenant, async (transaction) => {
      throw new Undo(await work(transaction));
    });
  } catch (error) {
    if (error instanceof Undo) return error.value;
    if (error instanceof pg.DatabaseError) return error.code;
    if (error instanceof Error) return `${error.name} : ${error.message}`;
  }
  throw new Error('Essai non annulé');
}
const inMinutes = (minutes: number) => new Date(Date.now() + minutes * 60_000);
const denied = 'AccessDenied : Accès refusé';
const broken = (rule: string) => `RuleViolation : Règle non respectée : ${rule}`;

const can = (actor: Actor, permission: Permission, node: OrgNodeId | null, tenant?: TenantId) =>
  attempt((transaction) => authorize(transaction, actor).can(permission, node), tenant);
const visible = (actor: Actor, permission: Permission, tenant?: TenantId) =>
  attempt(async (transaction) => {
    const nodes = await listNodes(transaction, authorize(transaction, actor).visibleNodes(permission));
    return nodes.map(({ id }) => id).sort();
  }, tenant);
const give = (
  actor: Actor,
  membershipId: MembershipId,
  role: AssignableRole,
  node: OrgNodeId | null,
  period: { validFrom?: Date; validTo?: Date } = {},
) => attempt((transaction) => assignRole(transaction, actor, { membershipId, role, node, ...period }));
const end = (actor: Actor, assignment: string) =>
  attempt((transaction) => endRole(transaction, actor, assignment));
const setStatus = (actor: Actor, member: MembershipId, status: 'ACTIVE' | 'SUSPENDED' | 'REVOKED') =>
  attempt((transaction) => changeMembershipStatus(transaction, actor, member, status));
const openSupport = (actor: Actor, userId: UserId, node: OrgNodeId | null, hours = 1) =>
  attempt((transaction) => grantSupportAccess(transaction, actor, { userId, reason: 'Essai', node, hours }));
const closeSupport = (actor: Actor, id: string) =>
  attempt((transaction) => revokeSupportAccess(transaction, actor, id));
const inOrganization = (
  { id, actor }: { id: MembershipId; actor: Actor },
  work: (transaction: TenantTransaction, caller: Parameters<typeof createNode>[1]) => Promise<unknown>,
) =>
  attempt((transaction) =>
    work(transaction, { membershipId: id, can: authorize(transaction, actor).can }),
  );
const site = (parent: OrgNodeId | null) => ({ type: 'SITE' as const, parent, code: randomUUID(), name: 'Dépôt' });

/** Requête directe avec le rôle de base, dans le client A si `tenant` est donné. Code d'erreur ou lignes. */
async function direct(
  role: 'nt_app' | 'nt_worker' | 'nt_auth' | 'nt_publisher',
  query: string,
  values: unknown[] = [],
  tenant?: string,
): Promise<unknown> {
  const client = await database.connect(role);
  try {
    const run = () => client.query<Record<string, unknown>>(query, values);
    return (await (tenant === undefined ? run() : inTenant(client, tenant, run))).rows;
  } catch (error) {
    if (error instanceof pg.DatabaseError) return error.code;
    throw error;
  }
}
const noRight = '42501';

describe('ce qui est permis', () => {
  it("un rôle donné sur un nœud vaut pour ce nœud et ses descendants, et pour rien d'autre", async () => {
    const { manager, admin, auditor, technician, regionAdmin } = world.members;
    const { entity, region, otherRegion, site: depot, team, neighbour, far } = world.nodes;
    const { closed, underClosed, underClosedEntity, closedEntity } = world.nodes;
    const read = 'organization.read';
    expect(await visible(manager.actor, read)).toEqual([depot, team].sort());
    expect(await visible(regionAdmin.actor, read)).toEqual([region, depot, team, neighbour, closed, underClosed].sort());
    const open = [entity, region, otherRegion, depot, team, neighbour, far];
    const all = [...open, closed, underClosed, closedEntity, underClosedEntity].sort();
    expect(await visible(admin.actor, read)).toEqual(all);
    expect(await visible(auditor.actor, read)).toEqual(all);
    expect(await visible(admin.actor, 'organization.manage')).toEqual(open.sort());
    expect(await visible(technician.actor, read)).toEqual([]);
    expect(await can(manager.actor, read, depot)).toBe(true);
    expect(await can(manager.actor, read, team)).toBe(true);
    expect(await can(admin.actor, 'settings.manage', null)).toBe(true);
  });

  it("un nœud terminé et ce qu'il contient restent lisibles, et se reconnaissent", async () => {
    const { closed, underClosed, region, site: depot } = world.nodes;
    expect(await visible(world.members.ofClosed.actor, 'organization.read')).toEqual([closed, underClosed].sort());
    const states = await attempt(async (transaction) => {
      const { visibleNodes } = authorize(transaction, world.members.regionAdmin.actor);
      const nodes = await listNodes(transaction, visibleNodes('organization.read'));
      return Object.fromEntries(nodes.map((node) => [node.id, node.closed]));
    });
    expect(states).toMatchObject({ [region]: false, [depot]: false, [closed]: true, [underClosed]: true });
  });

  it('un accès support valide lit dans sa portée seulement', async () => {
    const { actor } = world.support.valid;
    expect(await visible(actor, 'organization.read')).toEqual([world.nodes.site, world.nodes.team].sort());
  });

  it('un administrateur donne et retire un rôle, gère un membre et un accès support', async () => {
    const { admin, regionAdmin, roleGiver, manager, nobody, ofClosed, suspended } = world.members;
    const { site: depot, region } = world.nodes;
    const uuid = expect.stringMatching(/^[0-9a-f-]{36}$/) as unknown;
    expect(await give(admin.actor, nobody.id, 'TENANT_ADMIN', null)).toEqual(uuid);
    expect(await give(regionAdmin.actor, nobody.id, 'AUDITOR', depot)).toEqual(uuid);
    expect(await give(roleGiver.actor, nobody.id, 'FLEET_MANAGER', region)).toEqual(uuid);
    expect(await end(regionAdmin.actor, manager.assignment)).toBeUndefined();
    expect(await end(admin.actor, ofClosed.assignment)).toBeUndefined(); // sur un nœud terminé
    expect(await end(admin.actor, world.members.upcoming.assignment)).toBeUndefined();
    expect(await give(world.members.hourAdmin.actor, nobody.id, 'AUDITOR', null, { validTo: inMinutes(30) })).toEqual(uuid);
    expect(await setStatus(world.members.clientMemberManager.actor, nobody.id, 'SUSPENDED')).toBeUndefined();
    expect(await setStatus(admin.actor, ofClosed.id, 'SUSPENDED')).toBeUndefined(); // rôle sur un nœud terminé
    expect(await setStatus(admin.actor, manager.id, 'SUSPENDED')).toBeUndefined();
    expect(await setStatus(admin.actor, suspended.id, 'ACTIVE')).toBeUndefined();
    expect(await openSupport(admin.actor, await make.user(), depot, 72)).toEqual(uuid);
    expect(await closeSupport(regionAdmin.actor, world.support.valid.id)).toBeUndefined();
  });

  it("un administrateur crée, déplace et termine un nœud", async () => {
    const { regionAdmin } = world.members;
    const { region, site: depot, team, neighbour } = world.nodes;
    const result = await inOrganization(regionAdmin, async (transaction, caller) => {
      const created = await createNode(transaction, caller, site(region));
      await moveNode(transaction, caller, team, neighbour);
      await endNode(transaction, caller, depot);
      const { visibleNodes } = authorize(transaction, regionAdmin.actor);
      const nodes = await listNodes(transaction, visibleNodes('organization.manage'));
      return { created, parents: Object.fromEntries(nodes.map((node) => [node.id, node.parentId])) };
    });
    const { created } = result as { created: OrgNodeId };
    expect(result).toEqual({
      created,
      parents: { [region]: world.nodes.entity, [neighbour]: region, [created]: region, [team]: neighbour },
    });
  });

  it('une personne retrouve ses clients, et entre à un seul titre', async () => {
    const { manager, suspended } = world.members;
    const elsewhere = await make.tenant('SUSPENDED');
    await make.member(elsewhere, { userId: manager.userId });
    const summary = (await listMemberships(auth, manager.userId)).map((one) => [
      one.tenantId,
      one.tenantStatus,
      one.membershipStatus,
    ]);
    expect(summary.sort()).toEqual(
      [
        [world.a, 'ACTIVE', 'ACTIVE'],
        [elsewhere, 'SUSPENDED', 'ACTIVE'],
      ].sort(),
    );
    expect(await listMemberships(auth, suspended.userId)).toMatchObject([{ membershipStatus: 'SUSPENDED' }]);
    expect(await resolveAccess(auth, manager.userId, world.a)).toEqual(manager.actor);
    expect(await resolveAccess(auth, world.support.valid.userId, world.a)).toEqual(world.support.valid.actor);
  });

  it('une révocation termine les rôles : un retour ne les rend pas', async () => {
    const { admin, manager } = world.members;
    const open = await attempt(async (transaction) => {
      await changeMembershipStatus(transaction, admin.actor, manager.id, 'REVOKED');
      const { rows } = await sql`SELECT id FROM iam.role_assignment
        WHERE membership_id = ${manager.id} AND (valid_to IS NULL OR valid_to > clock_timestamp())`.execute(transaction);
      return rows;
    });
    expect(open).toEqual([]);
  });
});

/** [accès tenté, essai, refus attendu]. Chaque ligne est un accès interdit différent. */
type Refusal = [title: string, attempt: () => Promise<unknown>, expected: unknown];

const refusals: Record<string, Refusal[]> = {
  'clients croisés': [
    ['droit sur un nœud de B', () => can(world.members.admin.actor, 'organization.read', world.b.node), false],
    ["droits d'un membre de B dans A", () => can(world.b.admin.actor, 'organization.read', null), false],
    ["nœuds visibles d'un membre de B dans A", () => visible(world.b.admin.actor, 'organization.read'), []],
    ["droits d'un accès support de B dans A", () => can(world.b.support.actor, 'organization.read', null), false],
    ['donner un rôle à un membre de B', () => give(world.members.admin.actor, world.b.admin.id, 'AUDITOR', null), denied],
    ['donner un rôle sur un nœud de B', () => give(world.members.admin.actor, world.members.nobody.id, 'AUDITOR', world.b.node), denied],
    ['terminer un rôle de B', () => end(world.members.admin.actor, world.b.assignment), denied],
    ['suspendre un membre de B', () => setStatus(world.members.admin.actor, world.b.admin.id, 'SUSPENDED'), denied],
    ['ouvrir un accès support sur un nœud de B', async () => openSupport(world.members.admin.actor, await make.user(), world.b.node), denied],
    ['révoquer un accès support de B', () => closeSupport(world.members.admin.actor, world.b.support.id), denied],
    ['créer un nœud chez B', () => inOrganization(world.members.admin, (t, caller) => createNode(t, caller, site(world.b.node))), denied],
    ['déplacer un nœud de B', () => inOrganization(world.members.admin, (t, caller) => moveNode(t, caller, world.b.node, world.nodes.entity)), denied],
    ['déplacer un nœud vers B', () => inOrganization(world.members.admin, (t, caller) => moveNode(t, caller, world.nodes.site, world.b.node)), denied],
    ['terminer un nœud de B', () => inOrganization(world.members.admin, (t, caller) => endNode(t, caller, world.b.node)), denied],
    ['entrer chez B sans appartenance', () => resolveAccess(auth, world.members.admin.userId, world.b.id), null],
    ["entrer chez B avec l'accès support de A", () => resolveAccess(auth, world.support.valid.userId, world.b.id), null],
  ],
  portée: [
    ['le parent', () => can(world.members.manager.actor, 'organization.read', world.nodes.region), false],
    ['la racine', () => can(world.members.manager.actor, 'organization.read', world.nodes.entity), false],
    ['le voisin', () => can(world.members.manager.actor, 'organization.read', world.nodes.neighbour), false],
    ['une autre branche', () => can(world.members.regionAdmin.actor, 'organization.read', world.nodes.far), false],
    ['tout le client, avec un rôle sur un nœud', () => can(world.members.regionAdmin.actor, 'settings.manage', null), false],
    ['modifier un nœud terminé', () => can(world.members.admin.actor, 'organization.manage', world.nodes.closed), false],
    ['modifier sous un nœud terminé', () => can(world.members.admin.actor, 'organization.manage', world.nodes.underClosed), false],
    ['modifier sous une entité juridique terminée', () => can(world.members.admin.actor, 'organization.manage', world.nodes.underClosedEntity), false],
    ['créer sous un nœud terminé', () => inOrganization(world.members.admin, (t, caller) => createNode(t, caller, { ...site(world.nodes.closed), type: 'TEAM' })), denied],
    ['déplacer vers un nœud terminé', () => inOrganization(world.members.admin, (t, caller) => moveNode(t, caller, world.nodes.team, world.nodes.closed)), denied],
    ['sortir un nœud de son parent terminé', () => inOrganization(world.members.admin, (t, caller) => moveNode(t, caller, world.nodes.underClosed, world.nodes.site)), denied],
    ['lire un nœud terminé hors de sa portée', () => can(world.members.manager.actor, 'organization.read', world.nodes.closed), false],
    ['un nœud à venir', () => can(world.members.admin.actor, 'organization.read', world.nodes.upcoming), false],
    ['modifier avec un rôle posé sur un nœud terminé', () => visible(world.members.ofClosed.actor, 'organization.manage'), []],
    ['une permission que le rôle ne donne pas', () => can(world.members.manager.actor, 'organization.manage', world.nodes.site), false],
    ['une personne sans rôle', () => can(world.members.nobody.actor, 'organization.read', world.nodes.site), false],
    ['un nœud inconnu, même réponse', () => can(world.members.admin.actor, 'organization.read', randomUUID() as OrgNodeId), false],
    ['créer une entité juridique depuis une région', () => inOrganization(world.members.regionAdmin, (t, caller) => createNode(t, caller, { ...site(null), type: 'LEGAL_ENTITY' })), denied],
    ['créer un nœud hors de sa région', () => inOrganization(world.members.regionAdmin, (t, caller) => createNode(t, caller, site(world.nodes.otherRegion))), denied],
    ['sortir un nœud de sa région', () => inOrganization(world.members.regionAdmin, (t, caller) => moveNode(t, caller, world.nodes.site, world.nodes.otherRegion)), denied],
    ['prendre un nœud hors de sa région', () => inOrganization(world.members.regionAdmin, (t, caller) => moveNode(t, caller, world.nodes.far, world.nodes.region)), denied],
    ['terminer un nœud sans droit de gestion', () => inOrganization(world.members.manager, (t, caller) => endNode(t, caller, world.nodes.site)), denied],
  ],
  élévation: [
    ['se donner un rôle', () => give(world.members.admin.actor, world.members.admin.id, 'AUDITOR', null), denied],
    ['retirer son propre rôle', () => end(world.members.admin.actor, world.members.admin.assignment), denied],
    ['changer son propre état', () => setStatus(world.members.admin.actor, world.members.admin.id, 'SUSPENDED'), denied],
    ['donner un rôle sans role.assign', () => give(world.members.auditor.actor, world.members.nobody.id, 'TECHNICIAN', null), denied],
    ["donner un rôle plus fort que le sien", () => give(world.members.roleGiver.actor, world.members.nobody.id, 'TENANT_ADMIN', null), denied],
    ["donner une permission que l'on n'a pas", () => give(world.members.roleGiver.actor, world.members.nobody.id, 'AUDITOR', world.nodes.site), denied],
    ['retirer un rôle plus fort que le sien', () => end(world.members.roleGiver.actor, world.members.secondAdmin.assignment), denied],
    ['donner un rôle au-dessus de sa région', () => give(world.members.regionAdmin.actor, world.members.nobody.id, 'AUDITOR', world.nodes.entity), denied],
    ['donner un rôle sur tout le client depuis une région', () => give(world.members.regionAdmin.actor, world.members.nobody.id, 'AUDITOR', null), denied],
    ['retirer un rôle hors de sa région', () => end(world.members.regionAdmin.actor, world.members.auditor.assignment), denied],
    ["donner un rôle sur un nœud terminé", () => give(world.members.admin.actor, world.members.nobody.id, 'AUDITOR', world.nodes.closed), denied],
    ['donner le rôle SUPPORT', () => give(world.members.admin.actor, world.members.nobody.id, 'SUPPORT' as AssignableRole, null), broken('role_assignment_support_check')],
    ['révoquer un membre plus fort que soi', () => setStatus(world.members.clientMemberManager.actor, world.members.secondAdmin.id, 'REVOKED'), denied],
    ['suspendre un membre plus fort que soi sur un nœud', () => setStatus(world.members.clientMemberManager.actor, world.members.regionAdmin.id, 'SUSPENDED'), denied],
    ['suspendre un membre dont le rôle plus fort est à venir', () => setStatus(world.members.clientMemberManager.actor, world.members.upcoming.id, 'SUSPENDED'), denied],
    ['réactiver un membre plus fort que soi', () => setStatus(world.members.clientMemberManager.actor, world.members.suspended.id, 'ACTIVE'), denied],
    ["donner sans fin un rôle que l'on a pour une heure", () => give(world.members.hourAdmin.actor, world.members.nobody.id, 'AUDITOR', null), denied],
    ['donner un rôle plus longtemps que le sien', () => give(world.members.hourAdmin.actor, world.members.nobody.id, 'AUDITOR', null, { validTo: inMinutes(90) }), denied],
    ['gérer les membres depuis un nœud', () => setStatus(world.members.memberManager.actor, world.members.nobody.id, 'SUSPENDED'), denied],
    ['ouvrir un accès support sans support.grant', async () => openSupport(world.members.roleGiver.actor, await make.user(), null), denied],
    ['terminer deux fois le même rôle', () => attempt(async (t) => {
      await endRole(t, world.members.admin.actor, world.members.manager.assignment);
      await endRole(t, world.members.admin.actor, world.members.manager.assignment);
    }), denied],
    ['ouvrir un accès support hors de sa région', async () => openSupport(world.members.regionAdmin.actor, await make.user(), world.nodes.far), denied],
    ['ouvrir un accès support sur tout le client depuis une région', async () => openSupport(world.members.regionAdmin.actor, await make.user(), null), denied],
    ["ouvrir un accès support sans avoir soi-même la lecture qu'il donne", async () => openSupport(world.members.supportGiver.actor, await make.user(), null), denied],
    ['ouvrir un accès support à un membre', () => openSupport(world.members.admin.actor, world.members.nobody.userId, null), denied],
    ["s'ouvrir un accès support", () => openSupport(world.members.admin.actor, world.members.admin.userId, null), denied],
    ['donner un rôle avec un accès support', () => give(world.support.valid.actor, world.members.nobody.id, 'TECHNICIAN', world.nodes.site), denied],
    ['terminer un rôle déjà expiré', () => end(world.members.admin.actor, world.members.expired.assignment), denied],
  ],
  appartenance: [
    ['un membre suspendu garde ses rôles, sans effet', () => can(world.members.suspended.actor, 'organization.read', null), false],
    ['un membre révoqué', () => visible(world.members.revoked.actor, 'organization.read'), []],
    ["l'entrée d'un membre suspendu", () => resolveAccess(auth, world.members.suspended.userId, world.a), null],
    ["l'entrée d'un membre révoqué", () => resolveAccess(auth, world.members.revoked.userId, world.a), null],
    ["l'entrée d'une identité désactivée", () => resolveAccess(auth, world.disabled, world.a), null],
    ["les clients d'une identité désactivée", () => listMemberships(auth, world.disabled), []],
    ["les clients d'un membre révoqué", () => listMemberships(auth, world.members.revoked.userId), []],
    ['donner un rôle à un membre révoqué', () => give(world.members.admin.actor, world.members.revoked.id, 'AUDITOR', null), denied],
    ['réactiver un membre révoqué', () => setStatus(world.members.admin.actor, world.members.revoked.id, 'ACTIVE'), denied],
  ],
  'état du client': [
    ['agir chez un client suspendu', () => can(world.suspended.admin.actor, 'organization.read', null, world.suspended.id), false],
    ['voir les nœuds d’un client fermé', () => visible(world.closed.admin.actor, 'organization.read', world.closed.id), []],
    ['entrer chez un client suspendu', () => resolveAccess(auth, world.suspended.admin.userId, world.suspended.id), null],
    ['entrer chez un client fermé', () => resolveAccess(auth, world.closed.admin.userId, world.closed.id), null],
    ['agir chez un client suspendu par accès support', () => can(world.suspended.support.actor, 'organization.read', null, world.suspended.id), false],
    ['entrer chez un client inconnu, même réponse', () => resolveAccess(auth, world.members.admin.userId, randomUUID() as TenantId), null],
  ],
  'dates du rôle': [
    ['un rôle expiré', () => can(world.members.expired.actor, 'organization.read', null), false],
    ['un rôle à venir', () => can(world.members.upcoming.actor, 'organization.read', null), false],
    [
      'un rôle terminé dans la même transaction',
      () =>
        attempt(async (transaction) => {
          await endRole(transaction, world.members.admin.actor, world.members.manager.assignment);
          return authorize(transaction, world.members.manager.actor).can('organization.read', world.nodes.site);
        }),
      false,
    ],
    [
      'antidater un rôle',
      () => give(world.members.admin.actor, world.members.nobody.id, 'AUDITOR', null, { validFrom: new Date(0) }),
      broken('role_assignment_check'),
    ],
  ],
  'accès support': [
    ['expiré', () => can(world.support.expired.actor, 'organization.read', null), false],
    ['révoqué', () => can(world.support.revoked.actor, 'organization.read', null), false],
    ['entrer avec un accès expiré', () => resolveAccess(auth, world.support.expired.userId, world.a), null],
    ['entrer avec un accès révoqué', () => resolveAccess(auth, world.support.revoked.userId, world.a), null],
    ['hors de sa portée', () => can(world.support.valid.actor, 'organization.read', world.nodes.neighbour), false],
    ['modifier', () => can(world.support.valid.actor, 'organization.manage', world.nodes.site), false],
    ['lire les membres', () => can(world.support.valid.actor, 'member.read', world.nodes.site), false],
    ['entrer quand on est aussi membre suspendu', () => resolveAccess(auth, world.support.suspendedMember.userId, world.a), null],
    ['agir quand on est aussi membre suspendu', () => can(world.support.suspendedMember.actor, 'organization.read', null), false],
    ['durer plus de 72 heures', async () => openSupport(world.members.admin.actor, await make.user(), null, 73), broken('support_access_grant_duration_check')],
    ['révoquer deux fois', () => closeSupport(world.members.admin.actor, world.support.revoked.id), denied],
    ['révoquer sans support.grant', () => closeSupport(world.members.auditor.actor, world.support.valid.id), denied],
    ['ouvrir à une personne inconnue', () => openSupport(world.members.admin.actor, randomUUID() as UserId, null), denied],
  ],
  'client falsifié': [
    [
      'insérer avec le tenant_id de B',
      () => attempt((t) => sql`INSERT INTO org.person (tenant_id, display_name, kind) VALUES (${world.b.id}, 'X', 'DRIVER')`.execute(t)),
      noRight,
    ],
    [
      'lire B en le demandant dans la requête',
      () => attempt(async (t) => (await sql`SELECT id FROM org.org_node WHERE tenant_id = ${world.b.id}`.execute(t)).rows),
      [],
    ],
    ['un contexte vide', () => attempt(async (t) => (await sql`SELECT id FROM iam.tenant`.execute(t)).rows, '' as TenantId), []],
    ["un contexte qui n'est pas un identifiant", () => attempt((t) => sql`SELECT id FROM iam.tenant`.execute(t), "' OR true --" as TenantId), broken('22P02')],
    ["nt_auth pose un contexte et lit", () => direct('nt_auth', 'SELECT id FROM iam.tenant', [], world.a), noRight],
  ],
  'rôles de la base': [
    ['nt_app lit les identités', () => direct('nt_app', 'SELECT email FROM iam.user_identity'), noRight],
    ['nt_worker lit les identités', () => direct('nt_worker', 'SELECT email FROM iam.user_identity'), noRight],
    ['nt_app crée un client', () => attempt((t) => sql`INSERT INTO iam.tenant (id, tenant_id) VALUES (${world.a}, ${world.a})`.execute(t)), noRight],
    ['nt_app supprime son client', () => attempt((t) => sql`DELETE FROM iam.tenant`.execute(t)), noRight],
    ["nt_app change l'état de son client", () => attempt((t) => sql`UPDATE iam.tenant SET status = 'ACTIVE'`.execute(t)), noRight],
    ["nt_app change l'identifiant de son client", () => attempt((t) => sql`UPDATE iam.tenant SET id = id`.execute(t)), noRight],
    ['nt_app ajoute une permission à un rôle', () => attempt((t) => sql`INSERT INTO iam.role_permission VALUES ('OPERATOR', 'role.assign')`.execute(t)), noRight],
    ['nt_app efface une attribution', () => attempt((t) => sql`DELETE FROM iam.role_assignment`.execute(t)), noRight],
    ["nt_app change le rôle d'une attribution", () => attempt((t) => sql`UPDATE iam.role_assignment SET role_code = 'TENANT_ADMIN'`.execute(t)), noRight],
    ["nt_app prolonge un accès support", () => attempt((t) => sql`UPDATE iam.support_access_grant SET expires_at = now()`.execute(t)), noRight],
    ["nt_app antidate un accès support pour le prolonger", () => attempt((t) => sql`INSERT INTO iam.support_access_grant (tenant_id, created_at) VALUES (${world.a}, now())`.execute(t)), noRight],
    ['nt_app crée une appartenance', () => attempt((t) => sql`INSERT INTO iam.tenant_membership (tenant_id, user_id) VALUES (${world.a}, ${world.disabled})`.execute(t)), noRight],
    ['nt_app appelle resolve_access', () => attempt((t) => sql`SELECT iam.resolve_access(${world.disabled}, ${world.b.id})`.execute(t)), noRight],
    ['nt_app appelle list_memberships', () => attempt((t) => sql`SELECT iam.list_memberships(${world.b.admin.userId})`.execute(t)), noRight],
    ['nt_worker appelle list_memberships', () => direct('nt_worker', 'SELECT iam.list_memberships($1)', [world.b.admin.userId]), noRight],
    ['nt_app devient nt_definer', () => direct('nt_app', 'SET ROLE nt_definer'), noRight],
    ['nt_worker suspend un membre', () => direct('nt_worker', "UPDATE iam.tenant_membership SET status = 'SUSPENDED'", [], world.a), noRight],
    ['nt_auth lit les appartenances sans passer par sa fonction', () => direct('nt_auth', 'SELECT id FROM iam.tenant_membership'), noRight],
    ['nt_publisher lit un client', () => direct('nt_publisher', 'SELECT id FROM iam.tenant', [], world.a), noRight],
  ],
  'vue des membres': [
    ['sans client', () => direct('nt_app', 'SELECT email FROM iam.tenant_member_view'), []],
    ["les membres d'un autre client", () => direct('nt_app', 'SELECT email FROM iam.tenant_member_view WHERE tenant_id = $1', [world.b.id], world.a), []],
    ['un membre révoqué', () => direct('nt_app', 'SELECT email FROM iam.tenant_member_view WHERE membership_id = $1', [world.members.revoked.id], world.a), []],
    ['une personne en accès support', async () => direct('nt_app', 'SELECT email FROM iam.tenant_member_view WHERE email = $1', [await emailOf(world.support.valid.userId)], world.a), []],
    ['écrire par la vue', () => direct('nt_app', "UPDATE iam.tenant_member_view SET status = 'ACTIVE'", [], world.a), '55000'],
    ['nt_worker', () => direct('nt_worker', 'SELECT email FROM iam.tenant_member_view', [], world.a), noRight],
  ],
};

async function emailOf(userId: UserId): Promise<unknown> {
  const { rows } = await owner.query<{ email: string }>('SELECT email FROM iam.user_identity WHERE id = $1', [userId]);
  return rows[0]?.email;
}

describe.each(Object.entries(refusals))('refusé : %s', (_family, cases) => {
  it.each(cases)('%s', async (_title, work, expected) => {
    expect(await work()).toEqual(expected);
  });
});

it('la matrice compte au moins 50 accès interdits différents (§33.4)', () => {
  const titles = Object.entries(refusals).flatMap(([family, cases]) => cases.map(([title]) => `${family} : ${title}`));
  expect(new Set(titles).size).toBe(titles.length);
  expect(titles.length).toBeGreaterThanOrEqual(50);
});

it('la vue des membres ne montre que ceux du client actif', async () => {
  const rows = await direct('nt_app', 'SELECT membership_id, email FROM iam.tenant_member_view', [], world.b.id);
  expect(rows).toEqual([{ membership_id: world.b.admin.id, email: await emailOf(world.b.admin.userId) }]);
});

describe('dernier administrateur', () => {
  it('ne peut être retiré, suspendu ni révoqué par personne', async () => {
    const tenant = await make.tenant();
    const admin = await make.member(tenant);
    const assignment = await make.role(tenant, admin.id, 'TENANT_ADMIN', null);
    const dated = await make.member(tenant); // a les mêmes droits, mais avec une échéance : ne compte pas
    await make.role(tenant, dated.id, 'TENANT_ADMIN', null, { to: 1 });
    const refused = broken('last_tenant_admin');
    expect(await attempt((t) => endRole(t, dated.actor, assignment), tenant)).toBe(refused);
    for (const status of ['SUSPENDED', 'REVOKED'] as const) {
      const work = (t: TenantTransaction) => changeMembershipStatus(t, dated.actor, admin.id, status);
      expect(await attempt(work, tenant)).toBe(refused);
    }
  });

  it("deux administrateurs qui se retirent l'un l'autre au même moment : un seul y parvient", async () => {
    const tenant = await make.tenant();
    const [one, two] = [await make.member(tenant), await make.member(tenant)];
    const roleOfOne = await make.role(tenant, one.id, 'TENANT_ADMIN', null);
    const roleOfTwo = await make.role(tenant, two.id, 'TENANT_ADMIN', null);
    const second = await race(
      owner,
      (hold) =>
        withTenant(api, tenant, async (transaction) => {
          await endRole(transaction, one.actor, roleOfTwo);
          await hold();
        }),
      () => attempt((transaction) => endRole(transaction, two.actor, roleOfOne), tenant),
    );
    expect(second).toBe(denied);
  });
});

describe('au même moment', () => {
  /** Client avec deux administrateurs, une région et un dépôt ; `chief` n'administre que la région. */
  const scene = async () => {
    const tenant = await make.tenant();
    const entity = await make.node(tenant, 'LEGAL_ENTITY');
    const region = await make.node(tenant, 'BUSINESS_UNIT', entity);
    const elsewhere = await make.node(tenant, 'BUSINESS_UNIT', entity);
    const depot = await make.node(tenant, 'SITE', region);
    const [admin, leaving, chief, friend] = [await make.member(tenant), await make.member(tenant), await make.member(tenant), await make.member(tenant)];
    await make.role(tenant, admin.id, 'TENANT_ADMIN', null);
    await make.role(tenant, chief.id, 'TENANT_ADMIN', region.id);
    return {
      tenant, admin, leaving, chief, friend,
      region: region.id, elsewhere: elsewhere.id, depot: depot.id,
      assignment: await make.role(tenant, leaving.id, 'TENANT_ADMIN', null),
      support: await make.support(tenant, admin.id, null),
      newcomer: await make.user(),
    };
  };
  type Scene = Awaited<ReturnType<typeof scene>>;
  type Step = (transaction: TenantTransaction, now: Scene) => Promise<unknown>;
  const callerOf = (t: TenantTransaction, { id, actor }: Scene['admin']) => ({ membershipId: id, can: authorize(t, actor).can });
  /** Le résultat de `second`, lancé quand `first` a écrit sans avoir validé. */
  const secondOf = async (first: Step, second: Step) => {
    const now = await scene();
    return race(
      owner,
      (hold) =>
        withTenant(api, now.tenant, async (transaction) => {
          await first(transaction, now);
          await hold();
        }),
      () => attempt((transaction) => second(transaction, now), now.tenant),
    );
  };

  it.each<[string, Step]>([
    ['donner un rôle', (t, now) => assignRole(t, now.leaving.actor, { membershipId: now.friend.id, role: 'TENANT_ADMIN', node: null })],
    ['suspendre un membre', (t, now) => changeMembershipStatus(t, now.leaving.actor, now.friend.id, 'SUSPENDED')],
    ['ouvrir un accès support', (t, now) => grantSupportAccess(t, now.leaving.actor, { userId: now.newcomer, reason: 'Essai', node: null, hours: 1 })],
    ['révoquer un accès support', (t, now) => revokeSupportAccess(t, now.leaving.actor, now.support.id)],
    ['créer un nœud', (t, now) => createNode(t, callerOf(t, now.leaving), site(now.region))],
    ['déplacer un nœud', (t, now) => moveNode(t, callerOf(t, now.leaving), now.depot, now.elsewhere)],
    ['terminer un nœud', (t, now) => endNode(t, callerOf(t, now.leaving), now.depot)],
  ])('un droit retiré ne sert plus à %s', async (_title, action) => {
    expect(await secondOf((t, now) => endRole(t, now.admin.actor, now.assignment), action)).toBe(denied);
  });

  it.each<[string, Step, Step]>([
    [
      'reprendre un nœud sorti de sa région',
      (t, now) => moveNode(t, callerOf(t, now.admin), now.depot, now.elsewhere),
      (t, now) => moveNode(t, callerOf(t, now.chief), now.depot, now.region),
    ],
    [
      'déplacer un nœud terminé',
      (t, now) => endNode(t, callerOf(t, now.admin), now.depot),
      (t, now) => moveNode(t, callerOf(t, now.chief), now.depot, now.region),
    ],
    [
      'créer sous un nœud terminé',
      (t, now) => endNode(t, callerOf(t, now.admin), now.depot),
      (t, now) => createNode(t, callerOf(t, now.chief), { ...site(now.depot), type: 'TEAM' }),
    ],
    [
      'terminer deux fois un nœud',
      (t, now) => endNode(t, callerOf(t, now.admin), now.depot),
      (t, now) => endNode(t, callerOf(t, now.chief), now.depot),
    ],
  ])('on ne peut pas %s', async (_title, first, second) => {
    expect(await secondOf(first, second)).toBe(denied);
  });
});

describe('catalogue des rôles', () => {
  const read = async (query: string) =>
    (await owner.query<{ code: string }>(query)).rows.map(({ code }) => code).sort();

  it('le code et la base connaissent les mêmes permissions et les mêmes rôles', async () => {
    // La base trie selon sa langue, JavaScript selon les codes : l'ordre ne compte pas ici.
    expect((await read('SELECT code FROM iam.permission')).sort()).toEqual([...permissions].sort());
    expect(await read("SELECT code FROM iam.role WHERE code NOT LIKE 'ESSAI%'")).toEqual(
      [...assignableRoles, 'SUPPORT'].sort(),
    );
  });

  it("TENANT_ADMIN a toutes les permissions : sinon il ne pourrait plus donner certains rôles", async () => {
    const held = await read("SELECT permission_code AS code FROM iam.role_permission WHERE role_code = 'TENANT_ADMIN'");
    expect(held.sort()).toEqual([...permissions].sort());
  });

  it("un accès support ne donne aucun rôle, même si une erreur de catalogue lui en donnait le droit", async () => {
    const admin = await database.connect('nt_owner');
    await admin.query("INSERT INTO iam.role_permission VALUES ('SUPPORT', 'role.assign')");
    try {
      const { actor } = world.support.valid;
      expect(await can(actor, 'role.assign', world.nodes.site)).toBe(true);
      expect(await give(actor, world.members.nobody.id, 'TECHNICIAN', world.nodes.site)).toBe(denied);
    } finally {
      await admin.query("DELETE FROM iam.role_permission WHERE role_code = 'SUPPORT' AND permission_code = 'role.assign'");
    }
  });

  it('SUPPORT lit seulement', async () => {
    const held = await read("SELECT permission_code AS code FROM iam.role_permission WHERE role_code = 'SUPPORT'");
    expect(held.filter((code) => !code.endsWith('.read'))).toEqual([]);
  });
});

describe("transaction d'un client", () => {
  it('une connexion rendue ne garde aucun client', async () => {
    const onError = () => undefined;
    const single = openDatabase(database.urlOf('nt_app'), { maxConnections: 1, onError });
    // Seul appel sans client que le paquet permette ; détourné ici pour lire le réglage de la connexion.
    const context = () => callAuthFunction(single, 'current_setting' as never, ...(['app.tenant_id', true] as never));
    try {
      const inside = await withTenant(single, world.a, async (transaction) =>
        (await sql`SELECT current_setting('app.tenant_id') AS tenant`.execute(transaction)).rows,
      );
      expect(inside).toEqual([{ tenant: world.a }]);
      expect(await context()).toEqual([{ current_setting: '' }]);
    } finally {
      await single.close();
    }
  });

  it('une transaction gardée après sa fin est inutilisable', async () => {
    const kept = await withTenant(api, world.a, (transaction) => Promise.resolve({ transaction }));
    await expect(sql`SELECT 1`.execute(kept.transaction)).rejects.toThrow();
  });

  it("une valeur mal formée ne revient pas dans le message", async () => {
    const { admin } = world.members;
    expect(await can(admin.actor, 'organization.read', 'secret' as OrgNodeId)).toBe(broken('22P02'));
    expect(await openSupport(admin.actor, await make.user(), null, 1.5)).toBe(broken('22P02'));
  });

  it("une règle refusée ne montre jamais la donnée en cause", async () => {
    const { admin } = world.members;
    const code = randomUUID();
    const twice = inOrganization(admin, async (transaction, caller) => {
      await createNode(transaction, caller, { ...site(world.nodes.region), code });
      await createNode(transaction, caller, { ...site(world.nodes.region), code });
    });
    expect(await twice).toBe(broken('org_node_tenant_id_code_key'));
  });
});
