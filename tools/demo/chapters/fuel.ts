// Le gasoil sans boîtier : le responsable de parc dit le réservoir et la consommation attendue de chaque équipement. Les
// pleins des dépenses suffisent alors à montrer celui qui brûle un quart de plus, un peu à chaque plein, et un plein plus
// grand que le réservoir. Un équipement reste sans réglage : l'écran donne sa consommation, sans rien comparer.
import type { DemoVehicle } from '../sectors.ts';
import { idOf, type Chapter, type Stage, type Story } from '../story.ts';
import { fuelPrice, linesOf } from './expenses.ts';

/** Le jour des réglages, avant que la dérive commence. */
const settledOn = 100;
/**
 * Les valeurs qu'un client donnerait, propres à la démonstration : 10 % d'écart admis à chaque plein, et un demi-réservoir
 * à expliquer avant de regarder.
 */
const marginPercent = '10';
const limitShare = 0.5;
/** Un plein d'un dixième de plus que le réservoir. */
const largeShare = 1.1;

const tankOf = ({ classes }: Stage['sector'], { classCode }: DemoVehicle) => classes.find(({ code }) => code === classCode)?.tank ?? 0;

async function* settings({ sector, calendar, ids, post }: Stage): Story {
  yield [settledOn, '14:00'];
  for (const vehicle of sector.vehicles) {
    if (vehicle.code === sector.cast.uncertain || vehicle.code === sector.cast.retired) continue;
    const tank = tankOf(sector, vehicle);
    await post('parc', `/fuel/${idOf(ids.assets, vehicle.code)}/settings`, {
      validFrom: calendar.day(settledOn),
      tankLitres: String(tank),
      reference: { meter: vehicle.km ? 'KM' : 'HOURS', value: String(vehicle.consumption) },
      marginPercent,
      limitLitres: String(tank * limitShare),
    });
  }
}

/** Un bon de gasoil que le réservoir ne peut pas contenir. Il est enregistré quand même : c'est un fait à vérifier. */
async function* larger(stage: Stage): Story {
  const { sector, calendar, usage, ids, post, get } = stage;
  const vehicle = sector.vehicles.find(({ code }) => code === sector.cast.slot);
  if (!vehicle) throw new Error(`Démonstration : équipement ${sector.cast.slot} absent`);
  // Un jour travaillé sans autre plein : deux pleins le même jour raconteraient autre chose.
  const filled = new Set(linesOf(stage).flatMap((line) => (line.nature === 'FUEL' && line.vehicle === vehicle ? [line.day] : [])));
  let day = 12;
  while (day > 4 && (!usage.worked(vehicle, day) || filled.has(day))) day -= 1;
  yield [day, '17:20'];
  const known = await get<{ id: string; nature: string }[]>('parc', '/expense-categories');
  const litres = Math.round(tankOf(sector, vehicle) * largeShare);
  const meter = (kind: 'KM' | 'HOURS') => ((kind === 'KM' ? vehicle.km : vehicle.hours) ? String(usage.meter(vehicle, kind, day)) : null);
  const answer = await post<{ outcome: string }>('parc', '/expenses', {
    spentOn: calendar.day(day),
    categoryId: known.find(({ nature }) => nature === 'FUEL')?.id,
    amount: String(litres * fuelPrice),
    currency: null,
    assetCode: vehicle.code,
    nodeId: idOf(ids.sites, vehicle.site),
    contractCode: vehicle.contract ?? null,
    litres: String(litres),
    fullTank: true,
    quantity: null,
    kmValue: meter('KM'),
    hoursValue: meter('HOURS'),
    supplier: sector.suppliers.fuel,
    invoiceNumber: `BON-${vehicle.code}-GRAND`,
    periodic: null,
    acceptedIssues: ['FUEL_OVER_TANK'],
  });
  if (answer.outcome !== 'RECORDED') throw new Error(`Démonstration : plein plus grand que le réservoir : ${JSON.stringify(answer)}`);
}

export const fuel: Chapter = (stage) => [settings(stage), larger(stage)];
