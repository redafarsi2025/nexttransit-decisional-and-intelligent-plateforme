// Le calendrier du jeu de démonstration : tout se compte en jours avant le chargement, à l'heure du client fictif.
// Un geste a donc toujours lieu dans le passé, quel que soit le jour où la démonstration se charge.

/** Fuseau des clients de démonstration. */
export const timezone = 'Africa/Algiers';

/** Nombre de jours d'activité racontés avant le chargement. */
export const historyDays = 182;

export interface Calendar {
  /** « AAAA-MM-JJ », `daysAgo` jours avant le chargement ; un nombre négatif donne un jour à venir. */
  day: (daysAgo: number) => string;
  /** « AAAA-MM-JJTHH:MM », comme l'écran l'envoie. */
  moment: (daysAgo: number, time: string) => string;
  /** Vrai le jour de repos hebdomadaire des clients fictifs. */
  isRest: (daysAgo: number) => boolean;
}

/** `restDay` : 0 pour dimanche, 5 pour vendredi. */
export function calendarFrom(loadedAt: Date, restDay = 5): Calendar {
  const today = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(loadedAt);
  const dateOf = (daysAgo: number) => new Date(Date.parse(`${today}T00:00:00Z`) - daysAgo * 86_400_000);
  const day = (daysAgo: number) => dateOf(daysAgo).toISOString().slice(0, 10);
  return {
    day,
    moment: (daysAgo, time) => `${day(daysAgo)}T${time}`,
    isRest: (daysAgo) => dateOf(daysAgo).getUTCDay() === restDay,
  };
}
