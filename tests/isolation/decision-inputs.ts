// Ce que demande une décision depuis la mission 3.35, pour les essais dont ce n'est pas le sujet.
import type { MembershipId } from '@nexttransit/domain';

/** Une solidité toujours permise : au plus égale à la fiabilité. */
export const strength = { strength: 'WEAK', strengthReason: 'Un seul relevé, sans mesure' } as const;
export const baseline = { kind: 'STATEMENT', statement: 'Deux arrêts le mois dernier' } as const;
/** Un jour à l'heure d'Alger, celle des clients d'essai : à 23 h UTC, c'est déjà le lendemain. */
export const dayIn = (days: number) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Algiers' }).format(new Date(Date.now() + days * 86_400_000));
/** Le jour le plus lointain qu'un essai ait à attendre : une action à venir. */
export const firstAction = (ownerId: MembershipId) => ({
  summary: 'Faire ce qui est décidé',
  ownerId,
  dueOn: dayIn(7),
});
