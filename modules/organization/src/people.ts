// Personnes que le client peut nommer (loi 18-07). Le verrou est fermé tant que le client n'a pas dit sous quelle
// formalité il les nomme. Une fiche garde le nom, le genre de lien et l'employeur, rien d'autre ; toute collecte et
// toute lecture s'inscrivent au carnet, et le journal d'audit n'en recopie pas le nom.
import type { PeopleResponse, PersonPolicyRequest, PersonRequest } from '@nexttransit/contracts';
import { activeTenant, recordProcessing, sql, type Expression, type TenantTransaction } from '@nexttransit/database';
import { AccessDenied, RuleViolation, type MembershipId, type OrgNodeId, type PersonId } from '@nexttransit/domain';
import type { organizationRefusals } from './places.js';

export type PeoplePermission = 'assignment.manage' | 'assignment.authorize';
export interface PeopleCaller {
  membershipId: MembershipId;
  can: (permission: PeoplePermission, node: OrgNodeId | null) => Promise<boolean>;
  visibleNodes: (permission: PeoplePermission) => Expression<OrgNodeId>;
}

const purpose = 'equipment_assignment';
const refusals: Record<string, (typeof organizationRefusals)[number]> = {
  person_not_allowed: 'organization.person_not_allowed',
  person_closed: 'organization.person_closed',
  person_holds_asset: 'organization.person_holds_asset',
};

/** La base tient les règles ; ses refus deviennent les codes du module. */
async function translated<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    const { constraint } = error as { constraint?: unknown };
    const code = typeof constraint === 'string' ? refusals[constraint] : undefined;
    if (code) throw new RuleViolation(code);
    throw error;
  }
}

/** La liste est commune au client, comme celle des tiers : qui affecte un équipement quelque part peut la lire. */
async function demandAssigner(transaction: TenantTransaction, caller: PeopleCaller): Promise<void> {
  if (await caller.can('assignment.manage', null)) return;
  const { rows } = await sql<{ allowed: boolean }>`
    SELECT EXISTS ${caller.visibleNodes('assignment.manage')} AS allowed`.execute(transaction);
  if (rows[0]?.allowed !== true) throw new AccessDenied();
}

/** Le verrou, et les personnes à qui confier un équipement, sans celles qui sont parties. */
export async function readPeople(transaction: TenantTransaction, caller: PeopleCaller): Promise<PeopleResponse> {
  await demandAssigner(transaction, caller);
  const { rows: policies } = await sql<NonNullable<PeopleResponse['policy']>>`
    SELECT p.people_allowed AS allowed, p.legal_reference AS "legalReference", author.display_name AS "setBy",
      to_json(p.created_at) #>> '{}' AS "setAt"
    FROM org.person_policy p
    LEFT JOIN iam.tenant_member_view author ON author.tenant_id = p.tenant_id AND author.membership_id = p.created_by
    ORDER BY p.created_at DESC, p.id DESC LIMIT 1`.execute(transaction);
  const people = await transaction
    .selectFrom('org.person')
    .select(['id', 'display_name as name', 'kind', 'employer'])
    .where('closed_at', 'is', null)
    .orderBy('display_name')
    .orderBy('id')
    .execute();
  await recordProcessing(transaction, { operation: 'READ', purpose, subjectType: 'person', subjectIds: people.map(({ id }) => id) });
  return { policy: policies[0] ?? null, people, canAuthorize: await caller.can('assignment.authorize', null) };
}

/**
 * Ouvre ou ferme le verrou. Fermé, personne ne s'ajoute et rien ne se confie à une personne ; l'historique reste, et une
 * fiche se corrige encore.
 */
export async function setPersonPolicy(
  transaction: TenantTransaction,
  caller: PeopleCaller,
  { allowed, legalReference }: PersonPolicyRequest,
): Promise<void> {
  if (!(await caller.can('assignment.authorize', null))) throw new AccessDenied();
  await transaction
    .insertInto('org.person_policy')
    .values({ tenant_id: activeTenant, people_allowed: allowed, legal_reference: legalReference, created_by: caller.membershipId })
    .execute();
}

export async function createPerson(
  transaction: TenantTransaction,
  caller: PeopleCaller,
  { name, kind, employer }: PersonRequest,
): Promise<PersonId> {
  await demandAssigner(transaction, caller);
  const { id } = await translated(() =>
    transaction
      .insertInto('org.person')
      .values({ tenant_id: activeTenant, display_name: name, kind, employer, created_by: caller.membershipId })
      .returning('id')
      .executeTakeFirstOrThrow(),
  );
  await recordProcessing(transaction, { operation: 'COLLECT', purpose, subjectType: 'person', subjectIds: [id] });
  return id;
}

/**
 * Corrige une fiche (droit de rectification), même verrou refermé ou personne partie : l'historique montre alors le nom
 * corrigé. Le journal d'audit et le carnet gardent qui l'a corrigée et quand, sans l'ancien nom.
 */
export async function correctPerson(
  transaction: TenantTransaction,
  caller: PeopleCaller,
  id: PersonId,
  { name, kind, employer }: PersonRequest,
): Promise<void> {
  await change(transaction, caller, id, { display_name: name, kind, employer });
}

/** La personne est partie : elle ne reçoit plus d'équipement. Refusé tant qu'elle en a un. */
export async function closePerson(transaction: TenantTransaction, caller: PeopleCaller, id: PersonId): Promise<void> {
  await change(transaction, caller, id, { closed_by: caller.membershipId });
}

async function change(
  transaction: TenantTransaction,
  caller: PeopleCaller,
  id: PersonId,
  values: { closed_by: MembershipId } | { display_name: string; kind: PersonRequest['kind']; employer: string | null },
): Promise<void> {
  await demandAssigner(transaction, caller);
  const changed = await translated(() =>
    transaction
      .updateTable('org.person')
      .set({ ...values, version: sql`version + 1` })
      .where('id', '=', id)
      .executeTakeFirst(),
  );
  if (changed.numUpdatedRows === 0n) throw new AccessDenied();
  await recordProcessing(transaction, { operation: 'UPDATE', purpose, subjectType: 'person', subjectIds: [id] });
}
