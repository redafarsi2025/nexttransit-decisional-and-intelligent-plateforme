// Ce que demande une décision depuis la mission 3.35, pour les essais dont ce n'est pas le sujet.
import type { MembershipId } from '@nexttransit/domain';

/** Une solidité toujours permise : au plus égale à la fiabilité. */
export const strength = { strength: 'WEAK', strengthReason: 'Un seul relevé, sans mesure' } as const;
export const baseline = { kind: 'STATEMENT', statement: 'Deux arrêts le mois dernier' } as const;
/** Le jour le plus lointain qu'un essai ait à attendre : une action à venir. */
export const firstAction = (ownerId: MembershipId) => ({
  summary: 'Faire ce qui est décidé',
  ownerId,
  dueOn: new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10),
});
