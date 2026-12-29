// Le trajet d'un jour, coupé là où rien n'a été reçu : une ligne tirée à travers un trou inventerait une route.

export interface Place {
  latitude: number;
  longitude: number;
  measuredAt: string;
}
/** Une partie sans trou. `line` : longitude puis latitude, comme les lit le moteur de carte. */
export interface Leg {
  from: string;
  to: string;
  line: [number, number][];
}

/** Les parties d'un trajet, dans l'ordre. `afterGap` : rien n'a été reçu juste avant ce point. */
export function legsOf(points: readonly (Place & { afterGap: boolean })[]): Leg[] {
  const legs: Leg[] = [];
  for (const { latitude, longitude, measuredAt, afterGap } of points) {
    const current = legs.at(-1);
    if (!current || afterGap) legs.push({ from: measuredAt, to: measuredAt, line: [[longitude, latitude]] });
    else {
      current.to = measuredAt;
      current.line.push([longitude, latitude]);
    }
  }
  return legs;
}

const units = [
  ['day', 86_400_000],
  ['hour', 3_600_000],
  ['minute', 60_000],
  ['second', 1000],
] as const;

/** L'âge d'un signal, dans la langue de la page (« il y a 12 minutes »). Un âge ne s'arrondit jamais vers le haut. */
export function ageText(locale: string, since: string, now: string): string {
  const age = Math.max(0, Date.parse(now) - Date.parse(since));
  const [unit, length] = units.find(([, one]) => age >= one) ?? (['second', 1000] as const);
  return new Intl.RelativeTimeFormat(locale, { numberingSystem: 'latn', numeric: 'always' } as Intl.RelativeTimeFormatOptions).format(-Math.floor(age / length), unit);
}

/** HYPOTHÈSE SD-42 : le délai vient du serveur. */
export const isOld = (since: string, now: string, silenceMinutes: number): boolean => Date.parse(now) - Date.parse(since) > silenceMinutes * 60_000;
