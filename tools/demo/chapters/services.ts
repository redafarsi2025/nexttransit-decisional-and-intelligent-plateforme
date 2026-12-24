// Les entretiens préventifs : les plans que l'entreprise a donnés, ses derniers entretiens, un ordre préventif mené au
// bout et un autre qui attend l'accord de l'atelier. Chaque équipement est placé à une part connue de son intervalle : l'écran
// montre donc le même jour un entretien en retard, dû, bientôt dû, à venir et à compléter, quel que soit le jour du chargement.
import type { AssetServiceDuesResponse } from '@nexttransit/contracts';
import { historyDays } from '../calendar.ts';
import type { DemoServicePlan, DemoVehicle } from '../sectors.ts';
import { idOf, type Chapter, type Stage, type Story } from '../story.ts';
import { silentSince } from '../usage.ts';

/** Jour où l'entreprise saisit ses plans, avant le créneau d'atelier ; puis celui où elle complète les plus récents. */
const [startedOn, completedOn] = [47, 9];
/** Créneau d'atelier de `workshop.ts` : l'entretien y est fait juste avant l'échéance. */
const slotDay = 40;
/** Part de l'intervalle déjà consommée, équipement par équipement, pour montrer chaque état. */
const shares = [1.02, 0.94, 1.15, 0.5, 0.7, 0.35, 0.8];

const followed = ({ sector }: Stage, { code, classCode }: DemoVehicle) =>
  code === sector.cast.retired ? [] : sector.services.filter((plan) => plan.classCode === classCode);

/** Le soir où le compteur valait `share` de l'intervalle de moins que ce jour-là ; le plus ancien connu, à défaut. */
function doneAgo({ usage }: Stage, vehicle: DemoVehicle, { criteria }: DemoServicePlan, share: number, from: number): number {
  const meter = criteria.find(({ kind }) => kind !== 'DAYS');
  if (!meter || meter.kind === 'DAYS') throw new Error('Démonstration : un plan de classe suit un compteur');
  const target = usage.meter(vehicle, meter.kind, from) - share * Number(meter.interval);
  let day = from;
  while (day < historyDays - 1 && usage.meter(vehicle, meter.kind, day) > target) day += 1;
  return day;
}

/** Combien de jours avant le chargement ce dernier entretien a eu lieu ; `null` : l'entreprise ne le sait pas. */
function lastServices(stage: Stage): { vehicle: DemoVehicle; plan: DemoServicePlan; ago: number }[] {
  const { sector } = stage;
  const { cast } = sector;
  return sector.vehicles.flatMap((vehicle, position) =>
    followed(stage, vehicle).flatMap((plan, order) => {
      // Dernier entretien inconnu : l'écran dit « à compléter », il ne suppose rien.
      if (vehicle.code === cast.uncertain) return [];
      if (vehicle.code === cast.slot && order === 0) return [{ vehicle, plan, ago: doneAgo(stage, vehicle, plan, 0.97, slotDay) }];
      // Sans nouvelle depuis deux mois : le dernier relevé dit « à venir », l'usage moyen dit « sans doute atteint ».
      if (vehicle.code === cast.silent) return [{ vehicle, plan, ago: doneAgo(stage, vehicle, plan, 0.8, silentSince) }];
      return [{ vehicle, plan, ago: doneAgo(stage, vehicle, plan, shares[(position + 3 * order) % shares.length] ?? 0.5, 0) }];
    }),
  );
}

const planId = (stage: Stage, { classCode, name }: DemoServicePlan) => idOf(stage.ids.services, `${classCode} ${name}`);

async function declare(stage: Stage, { vehicle, plan, ago }: { vehicle: DemoVehicle; plan: DemoServicePlan; ago: number }) {
  const { calendar, ids, post, usage } = stage;
  await post('atelier', `/assets/${idOf(ids.assets, vehicle.code)}/service-baselines`, {
    planId: planId(stage, plan),
    doneOn: calendar.day(ago),
    meters: plan.criteria.flatMap(({ kind }) => (kind === 'DAYS' ? [] : [{ kind, value: String(usage.meter(vehicle, kind, ago)) }])),
  });
}

async function* opening(stage: Stage): Story {
  const { sector, calendar, ids, post, get } = stage;
  yield [startedOn, '09:00'];
  const classes = await get<{ id: string; code: string }[]>('atelier', '/asset-classes');
  for (const plan of sector.services) {
    const { classCode, name, work, systemCode, criteria } = plan;
    const classId = classes.find(({ code }) => code === classCode)?.id;
    const answer = await post<{ planId: string }>('atelier', '/service-plans', { classId, assetId: null, replacesId: null, name, work, systemCode, criteria });
    ids.services.set(`${classCode} ${name}`, answer.planId);
  }
  // Après la fuite réparée en atelier, un contrôle de plus pour ce seul équipement.
  const watched = idOf(ids.assets, sector.cast.thirsty);
  const own = await post<{ planId: string }>('atelier', '/service-plans', {
    classId: null,
    assetId: watched,
    replacesId: null,
    name: 'Contrôle du circuit de refroidissement',
    work: 'Niveau, durites et colliers, traces de fuite.',
    systemCode: 'COOLING',
    criteria: [{ kind: 'DAYS', interval: '90', notice: '10', tolerance: '10' }],
  });
  await post('atelier', '/service-settings', { usageDays: sector.usageDays });

  yield [startedOn, '10:30'];
  await post('atelier', `/assets/${watched}/service-baselines`, { planId: own.planId, doneOn: calendar.day(98), meters: [] });
  const known = lastServices(stage);
  for (const one of known) if (one.ago > startedOn) await declare(stage, one);

  yield [completedOn, '16:10'];
  for (const one of known) if (one.ago <= startedOn) await declare(stage, one);
}

/** Hier, le responsable de parc groupe en un seul arrêt ce qui est dû sur le premier équipement concerné. */
async function* grouped({ sector, ids, post, get }: Stage): Story {
  yield [1, '10:00'];
  for (const { code } of sector.vehicles) {
    const asset = `/assets/${idOf(ids.assets, code)}`;
    const { items } = await get<AssetServiceDuesResponse>('parc', `${asset}/service-dues`);
    const due = items.filter(({ state, workOrder }) => workOrder === null && (state === 'OVERDUE' || state === 'DUE'));
    if (due.length === 0) continue;
    const services = items.filter(({ state }) => state === 'OVERDUE' || state === 'DUE' || state === 'SOON');
    await post('parc', `${asset}/work-orders`, {
      kind: 'PREVENTIVE',
      description: services.map(({ plan }) => `${plan.name} : ${plan.work}`).join('\n'),
      defectIds: [],
      servicePlanIds: services.map(({ plan }) => plan.id),
    });
    return;
  }
  throw new Error('Démonstration : aucun entretien dû');
}

export const services: Chapter = (stage) => [opening(stage), grouped(stage)];
