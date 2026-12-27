// Affectations : qui a l'équipement, de quand à quand. Une équipe, ou une personne si le client a fait sa formalité : la
// base refuse un nom sans elle (loi 18-07). Aucun chevauchement ; une erreur s'annule avec son motif et reste visible.
import type { AssignmentRequest, HolderKind } from '@nexttransit/contracts';
import { activeTenant, recordProcessing, type TenantTransaction } from '@nexttransit/database';
import { AccessDenied, type AssetAssignmentId, type AssetId, type OrgNodeId, type PersonId } from '@nexttransit/domain';
import { randomUUID } from 'node:crypto';
import { refuse, translated, type AssetRefusal, type Caller } from './caller.js';
import { recordAssetEvent } from './outbox.js';
import { assetPlace, placeOf, visiblePlace } from './places.js';

/** Finalité inscrite au carnet pour chaque nom lu ou écrit (loi 18-07). */
export const assignmentPurpose = 'equipment_assignment';

const refusals: Record<string, AssetRefusal> = {
  asset_assignment_overlap: 'assets.assignment_overlap',
  asset_assignment_movement: 'assets.assignment_movement',
  asset_assignment_order: 'assets.assignment_order',
  asset_assignment_ended: 'assets.assignment_ended',
  asset_assignment_voided: 'assets.assignment_ended',
  asset_assignment_team: 'assets.not_a_team',
  person_not_allowed: 'assets.person_not_allowed',
  person_closed: 'assets.person_closed',
  custody_future: 'assets.custody_future',
  custody_asset_retired: 'assets.asset_retired',
};

const steps = { STARTED: 1, ENDED: 2, VOIDED: 3 } as const;

/** L'événement ne dit jamais qui, seulement s'il s'agit d'une personne ou d'une équipe. */
async function record(
  transaction: TenantTransaction,
  caller: Caller,
  step: keyof typeof steps,
  { id, holderKind, site, at }: { id: AssetAssignmentId; holderKind: HolderKind; site: OrgNodeId; at: Date },
) {
  const place = await placeOf(transaction, site);
  await recordAssetEvent(transaction, {
    type: 'AssetAssigned',
    aggregateType: 'asset_assignment',
    aggregateId: id,
    aggregateVersion: steps[step],
    payload: { assignmentId: id, step, holderKind, at: at.toISOString() },
    occurredAt: at,
    actor: caller.userId,
    legalEntityId: place?.legalEntityId ?? null,
    site,
    provenance: { channel: caller.channel, correlationId: randomUUID() },
  });
}

/** Confie l'équipement à partir d'une heure passée ou présente ; `endsAt` : il l'a déjà rendu. */
export async function assignAsset(
  transaction: TenantTransaction,
  caller: Caller,
  assetId: AssetId,
  { holder, startsAt, endsAt }: { holder: AssignmentRequest['holder']; startsAt: Date; endsAt: Date | null },
): Promise<AssetAssignmentId> {
  const { site } = await assetPlace(transaction, assetId, true);
  if (!(await caller.can('assignment.manage', site))) throw new AccessDenied();
  if (holder.kind === 'TEAM') {
    const team = await visiblePlace(transaction, caller, holder.id);
    if (team.type !== 'TEAM') refuse('assets.not_a_team');
    if (team.closed) refuse('assets.site_closed');
  } else {
    // Inconnue ici ou chez un autre client : la même réponse.
    const person = await transaction.selectFrom('org.person').select('id').where('id', '=', holder.id).executeTakeFirst();
    if (!person) throw new AccessDenied();
  }
  const { id } = await translated(
    () =>
      transaction
        .insertInto('assets.asset_assignment')
        .values({
          tenant_id: activeTenant,
          asset_id: assetId,
          person_id: holder.kind === 'PERSON' ? holder.id : null,
          team_node_id: holder.kind === 'TEAM' ? holder.id : null,
          starts_at: startsAt,
          ends_at: endsAt,
          ended_by: endsAt && caller.membershipId,
          created_by: caller.membershipId,
        })
        .returning('id')
        .executeTakeFirstOrThrow(),
    refusals,
  );
  if (holder.kind === 'PERSON') await recordPerson(transaction, 'COLLECT', holder.id);
  await record(transaction, caller, 'STARTED', { id, holderKind: holder.kind, site, at: startsAt });
  if (endsAt) await record(transaction, caller, 'ENDED', { id, holderKind: holder.kind, site, at: endsAt });
  return id;
}

const recordPerson = (transaction: TenantTransaction, operation: 'COLLECT' | 'UPDATE', id: PersonId) =>
  recordProcessing(transaction, { operation, purpose: assignmentPurpose, subjectType: 'person', subjectIds: [id] });

async function change(
  transaction: TenantTransaction,
  caller: Caller,
  id: AssetAssignmentId,
  { step, at, values }: { step: 'ENDED'; at: Date; values: { ends_at: Date; ended_by: Caller['membershipId'] } } | { step: 'VOIDED'; at: Date; values: { voided_by: Caller['membershipId']; void_reason: string } },
): Promise<void> {
  const assignment = await transaction
    .selectFrom('assets.asset_assignment')
    .select(['asset_id', 'person_id'])
    .where('id', '=', id)
    .executeTakeFirst();
  if (!assignment) throw new AccessDenied();
  const { site } = await assetPlace(transaction, assignment.asset_id, true);
  if (!(await caller.can('assignment.manage', site))) throw new AccessDenied();
  await translated(() => transaction.updateTable('assets.asset_assignment').set(values).where('id', '=', id).execute(), refusals);
  if (assignment.person_id) await recordPerson(transaction, 'UPDATE', assignment.person_id);
  await record(transaction, caller, step, { id, holderKind: assignment.person_id ? 'PERSON' : 'TEAM', site, at });
}

/** L'équipement est rendu. */
export const endAssignment = (transaction: TenantTransaction, caller: Caller, id: AssetAssignmentId, endsAt: Date): Promise<void> =>
  change(transaction, caller, id, { step: 'ENDED', at: endsAt, values: { ends_at: endsAt, ended_by: caller.membershipId } });

/** Annule une affectation écrite par erreur : elle ne dit plus qui avait l'équipement. */
export const voidAssignment = (transaction: TenantTransaction, caller: Caller, id: AssetAssignmentId, reason: string): Promise<void> =>
  change(transaction, caller, id, { step: 'VOIDED', at: new Date(), values: { voided_by: caller.membershipId, void_reason: reason } });

/** L'arrivée d'un transfert rend l'équipement : la même fin qu'un retour, avec son événement et sa ligne au carnet. */
export async function endOnArrival(
  transaction: TenantTransaction,
  caller: Caller,
  { assetId, site, at }: { assetId: AssetId; site: OrgNodeId; at: Date },
): Promise<void> {
  const ended = await transaction
    .updateTable('assets.asset_assignment')
    .set({ ends_at: at, ended_by: caller.membershipId })
    .where('asset_id', '=', assetId)
    .where('ends_at', 'is', null)
    .where('voided_at', 'is', null)
    .returning(['id', 'person_id'])
    .execute();
  for (const { id, person_id: person } of ended) {
    if (person) await recordPerson(transaction, 'UPDATE', person);
    await record(transaction, caller, 'ENDED', { id, holderKind: person ? 'PERSON' : 'TEAM', site, at });
  }
}
