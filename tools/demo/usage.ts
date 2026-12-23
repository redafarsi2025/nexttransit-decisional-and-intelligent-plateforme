// L'usage fictif de chaque équipement, jour par jour. Relevés, pleins et dépenses lisent la même courbe : les écrans
// ne se contredisent donc pas. Aucun hasard : deux chargements le même jour donnent les mêmes chiffres.
import { historyDays, type Calendar } from './calendar.ts';
import type { DemoSector, DemoVehicle } from './sectors.ts';

/** Arrêts racontés, en jours avant le chargement : `from` est le premier jour arrêté, `to` le jour du retour. */
export const stops = {
  repeat: [
    { from: 128, to: 123 },
    { from: 71, to: 65 },
    { from: 3, to: 0 },
  ],
  slot: [{ from: 40, to: 39 }],
  inspection: [{ from: 55, to: 52 }],
  thirsty: [{ from: 100, to: 98 }],
  retired: [{ from: 63, to: 59 }],
  toSign: [{ from: 3, to: 0 }],
} as const;

/** Dernier jour où l'équipement donne des nouvelles. */
export const silentSince = 62;
/** Jour où l'équipement est sorti du parc. */
export const retiredOn = 38;

export interface Usage {
  /** Valeur du compteur au soir de ce jour. */
  meter: (vehicle: DemoVehicle, kind: 'KM' | 'HOURS', daysAgo: number) => number;
  /** On a encore des nouvelles de l'équipement ce jour-là. */
  reported: (vehicle: DemoVehicle, daysAgo: number) => boolean;
  /** L'équipement a travaillé ce jour-là, et on le sait. */
  worked: (vehicle: DemoVehicle, daysAgo: number) => boolean;
}

export function usageOf(sector: DemoSector, calendar: Calendar): Usage {
  const { cast } = sector;
  const reported: Usage['reported'] = ({ code }, daysAgo) =>
    !(code === cast.silent && daysAgo < silentSince) && !(code === cast.retired && daysAgo <= retiredOn);
  const worked: Usage['worked'] = (vehicle, daysAgo) => {
    const { code } = vehicle;
    if (calendar.isRest(daysAgo) || !reported(vehicle, daysAgo)) return false;
    return !Object.entries(stops).some(
      ([role, periods]) =>
        cast[role as keyof typeof stops] === code && periods.some(({ from, to }) => daysAgo <= from && daysAgo > to),
    );
  };
  const meter: Usage['meter'] = (vehicle, kind, daysAgo) => {
    const course = kind === 'KM' ? vehicle.km : vehicle.hours;
    if (!course) throw new Error(`Démonstration : ${vehicle.code} n'a pas de compteur ${kind}`);
    const position = sector.vehicles.indexOf(vehicle);
    let value = course.start;
    for (let day = historyDays - 1; day >= daysAgo; day -= 1) {
      // Des journées inégales, de 80 % à 120 % de l'usage courant.
      if (worked(vehicle, day)) value += course.perDay * (0.8 + 0.1 * ((day * 7 + position * 3) % 5));
    }
    return Math.round(value);
  };
  return { meter, reported, worked };
}
