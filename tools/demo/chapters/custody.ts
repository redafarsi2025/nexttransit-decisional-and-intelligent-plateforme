// Qui a quoi, et où : une équipe par site, trois conducteurs fictifs, un équipement passé d'une main à l'autre, un
// aller-retour entre deux sites et un transfert dont l'arrivée se confirme en direct devant le prospect.
// La référence de la formalité est fictive et le dit : elle ne remplace aucune déclaration réelle.
import type { DemoVehicle } from '../sectors.ts';
import { idOf, type Chapter, type Stage, type Story } from '../story.ts';

const formality = 'Récépissé démo 0000 (fictif)';
const drivers = ['Conducteur démo 1 (fictif)', 'Conducteur démo 2 (fictif)', 'Conducteur démo 3 (fictif)'] as const;

/** L'équipement qui voyage : celui du contrôle réglementaire, fini avant le premier transfert. */
const travellerOf = ({ sector: { vehicles, cast } }: Stage): DemoVehicle => {
  const traveller = vehicles.find(({ code }) => code === cast.inspection);
  if (!traveller) throw new Error('Démonstration : aucun équipement à transférer');
  return traveller;
};

async function* journey(stage: Stage): Story {
  const { sector, calendar, ids, post } = stage;
  const traveller = travellerOf(stage);
  const elsewhere = sector.sites.find(({ code }) => code !== traveller.site);
  if (!elsewhere) throw new Error('Démonstration : un transfert demande deux sites');
  // Le jour de repos, le geste a lieu la veille : l'heure écrite recule avec lui.
  const moment = (day: number, time: string) => calendar.moment(calendar.isRest(day) ? day + 1 : day, time);
  const url = (code: string, action: string) => `/assets/${idOf(ids.assets, code)}/${action}`;
  const assign = (code: string, kind: 'PERSON' | 'TEAM', id: string | undefined, startsAt: string, endsAt: string | null = null) =>
    post<{ assignmentId: string }>('parc', url(code, 'assignments'), { holder: { kind, id }, startsAt, endsAt });

  yield [97, '08:40'];
  const teams = new Map<string, string>();
  for (const { code, name } of sector.sites) {
    const { nodeId } = await post<{ nodeId: string }>('admin', '/organization/teams', {
      parentId: idOf(ids.sites, code),
      code: `EQ-${code}`,
      name: `Équipe ${name}`,
    });
    teams.set(code, nodeId);
  }
  await post('admin', '/people-policy', { allowed: true, legalReference: formality });
  const people: string[] = [];
  for (const name of drivers) people.push((await post<{ personId: string }>('parc', '/people', { name, kind: 'DRIVER', employer: null })).personId);

  yield [95, '07:30'];
  const { slot, repeat, retired, silent, uncertain } = sector.cast;
  const first = await assign(slot, 'PERSON', people[0], moment(95, '07:00'));
  await assign(repeat, 'PERSON', people[2], moment(95, '07:00'));
  for (const { code, site } of sector.vehicles) {
    // Deux équipements ne sont confiés à personne : l'écran le dit au lieu de deviner.
    if ([slot, repeat, retired, silent, uncertain].includes(code)) continue;
    await assign(code, 'TEAM', teams.get(site), moment(95, '07:00'));
  }

  // Un passage de main en main : « qui l'avait à cette date ? » a deux réponses.
  yield [44, '18:10'];
  await post('parc', `/assignments/${first.assignmentId}/end`, { endsAt: moment(44, '18:00') });
  yield [42, '07:20'];
  await assign(slot, 'PERSON', people[1], moment(42, '07:00'));

  // Un aller-retour entre deux sites, chaque arrivée confirmée ; l'équipe d'accueil l'a eu entre-temps.
  const move = async (to: string, departed: string, reason: string) =>
    (await post<{ movementId: string }>('parc', url(traveller.code, 'movements'), { toSiteId: idOf(ids.sites, to), departedAt: departed, reason })).movementId;
  yield [36, '08:30'];
  const outward = await move(elsewhere.code, moment(36, '08:00'), 'Renfort pour une semaine');
  yield [36, '16:40'];
  await post('parc', `/movements/${outward}/arrival`, { arrivedAt: moment(36, '16:00') });
  await assign(traveller.code, 'TEAM', teams.get(elsewhere.code), moment(36, '16:10'));
  yield [29, '08:30'];
  const back = await move(traveller.site, moment(29, '08:00'), 'Fin du renfort');
  yield [29, '16:40'];
  await post('parc', `/movements/${back}/arrival`, { arrivedAt: moment(29, '16:00') });
  await assign(traveller.code, 'TEAM', teams.get(traveller.site), moment(29, '16:10'));

  // En route depuis hier : le site d'arrivée doit encore confirmer.
  yield [1, '07:50'];
  await move(elsewhere.code, moment(1, '07:30'), 'Renfort demandé par le site');
}

export const custody: Chapter = (stage) => [journey(stage)];
