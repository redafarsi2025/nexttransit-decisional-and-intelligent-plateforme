// Les positions GPS : un véhicule en route, un boîtier qui s'est tu, un autre passé d'un équipement à l'autre, et un
// dernier à poser en direct devant le prospect. Elles entrent par la vraie réception, avec la forme des messages de
// Flespi ; elles portent la marque « essai », comme toute position de cette étape.
import { sectors } from '../sectors.ts';
import { along, routes, type Place } from '../routes.ts';
import type { Chapter, Stage, Story } from '../story.ts';

const minute = 60_000;
/** Un point toutes les minutes en route. À l'arrêt, un signe toutes les quatre minutes. */
const [step, idle] = [minute, 4 * minute];
/** Le trou du trajet : la part du chemin faite sans que rien n'arrive. */
const gap = { from: 0.45, to: 0.7 };

type Measure = readonly [at: number, place: Place];
function journey(road: readonly Place[], from: number, to: number, hole = false): Measure[] {
  const measures: Measure[] = [];
  for (let at = from; at <= to; at += step) {
    const part = (at - from) / (to - from);
    if (!hole || part < gap.from || part > gap.to) measures.push([at, along(road, part)]);
  }
  return measures;
}
function still(place: Place, from: number, to: number): Measure[] {
  return Array.from({ length: Math.floor((to - from) / idle) + 1 }, (_, index) => [from + index * idle, place]);
}

async function* reception({ sector, calendar, post, gps }: Stage): Story {
  const route = routes[sector.slug];
  if (!route) return;
  const { travelling, silent, moved } = route;
  // Le jour de repos, le geste a lieu la veille : l'heure écrite recule avec lui.
  const moment = (day: number, time: string) => calendar.moment(calendar.isRest(day) ? day + 1 : day, time);
  const at = (day: number, time: string) => Date.parse(`${calendar.moment(day, time)}:00+01:00`);
  // Des numéros qui ne désignent aucun vrai boîtier, tous différents.
  const place = sectors.findIndex(({ slug }) => slug === sector.slug) + 1;
  const idents = [1, 2, 3, 4].map((number) => `9900000000${String(place)}000${String(number)}`) as [string, string, string, string];

  yield [7, '08:30'];
  await gps.open();
  const [onTheRoad, quiet, shared] = [await gps.assign(idents[0]), await gps.assign(idents[1]), await gps.assign(idents[2])];
  await gps.assign(idents[3]);
  yield [5, '08:00'];
  const attach = (device: string, assetCode: string, from: string) => post('parc', `/devices/${device}/mappings`, { assetCode, from });
  const installed = moment(5, '08:00');
  await attach(onTheRoad, travelling.asset, installed);
  await attach(quiet, silent.asset, installed);
  await attach(shared, moved.from, installed);
  yield [2, '17:30'];
  await attach(shared, moved.to, moment(2, '17:30'));
  yield [1, '18:30'];
  // Aujourd'hui se compte à partir de l'heure du chargement : le trajet vient de finir.
  const now = Date.now();
  await gps.receive(onTheRoad, [
    ...journey(travelling.road, at(1, '07:40'), at(1, '09:40')),
    ...journey(travelling.road.toReversed(), at(1, '13:10'), at(1, '15:20')),
    ...journey(travelling.road, now - 131 * minute, now - minute, true),
  ]);
  await gps.receive(quiet, still(silent.place, now - 9 * 60 * minute, now - 3 * 60 * minute));
  await gps.receive(shared, [...still(moved.place, at(4, '09:00'), at(4, '11:00')), ...still(moved.place, at(1, '09:00'), at(1, '11:00'))]);
}

export const positions: Chapter = (stage) => [reception(stage)];
