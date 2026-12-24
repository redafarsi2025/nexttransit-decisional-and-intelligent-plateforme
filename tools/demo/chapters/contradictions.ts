// Deux faits enregistrés qui se contredisent. Le cas à montrer d'abord à un prospect : un véhicule réparé, encore déclaré
// à l'arrêt car personne n'a signé sa remise en service, et qui a pourtant pris du gasoil et roulé. La règle alerte le
// responsable de parc ; signer l'ordre, puis relancer un passage, fait cesser le fait.
import type { AlertRulesResponse } from '@nexttransit/contracts';
import { historyDays } from '../calendar.ts';
import { idOf, type Chapter, type Stage, type Story } from '../story.ts';
import { fuelPrice } from './expenses.ts';

/**
 * Les valeurs qu'un client donnerait, propres à la démonstration. Une seule règle alerte ; les autres restent en
 * observation, comme au début chez un vrai client.
 */
const settings = {
  'CX-STP-01': { marginKm: '20', marginHours: '1' },
  'CX-FUL-01': { usedKm: '2000', usedHours: '120' },
  'CX-WKO-01': { minimumAmount: '30000', nearbyDays: '7' },
} as const;

/** Une heure après que la direction a confirmé les délais. */
async function* rules({ post, get }: Stage): Story {
  yield [historyDays - 20, '11:20'];
  const { members } = await get<AlertRulesResponse>('direction', '/alert-rules');
  const memberId = (start: string) => members.find(({ name }) => name.startsWith(start))?.membershipId ?? null;
  for (const [code, parameters] of Object.entries(settings)) {
    const alerting = code === 'CX-STP-01';
    await post('direction', `/alert-rules/${code}/settings`, {
      mode: alerting ? 'ACTIVE' : 'OBSERVATION',
      severity: alerting ? 'HIGH' : 'MEDIUM',
      waitDays: 0,
      responsibleId: memberId('Responsable de parc'),
      escalationId: memberId('Directeur général'),
      parameters,
    });
  }
}

/** Le plein du véhicule qui attend sa signature. Il a roulé un peu moins d'une demi-journée. */
async function* refuelled({ sector, calendar, usage, ids, post, get }: Stage): Story {
  const day = calendar.isRest(1) ? 2 : 1;
  yield [day, '16:40'];
  const vehicle = sector.vehicles.find(({ code }) => code === sector.cast.toSign);
  if (!vehicle) throw new Error(`Démonstration : équipement ${sector.cast.toSign} absent`);
  const known = await get<{ id: string; nature: string }[]>('parc', '/expense-categories');
  const tank = sector.classes.find(({ code }) => code === vehicle.classCode)?.tank ?? 0;
  const litres = Math.round(tank * 0.4);
  const meter = (kind: 'KM' | 'HOURS') => {
    const course = kind === 'KM' ? vehicle.km : vehicle.hours;
    return course ? String(usage.meter(vehicle, kind, day) + Math.round(course.perDay * 0.4)) : null;
  };
  const answer = await post<{ outcome: string }>('parc', '/expenses', {
    spentOn: calendar.day(day),
    categoryId: known.find(({ nature }) => nature === 'FUEL')?.id,
    amount: String(litres * fuelPrice),
    currency: null,
    assetCode: vehicle.code,
    nodeId: idOf(ids.sites, vehicle.site),
    contractCode: vehicle.contract ?? null,
    litres: String(litres),
    fullTank: null,
    quantity: null,
    kmValue: meter('KM'),
    hoursValue: meter('HOURS'),
    supplier: sector.suppliers.fuel,
    invoiceNumber: `BON-${vehicle.code}-ARRET`,
    periodic: null,
    acceptedIssues: [],
  });
  if (answer.outcome !== 'RECORDED') throw new Error(`Démonstration : plein à l'arrêt : ${JSON.stringify(answer)}`);
}

export const contradictions: Chapter = (stage) => [rules(stage), refuelled(stage)];
