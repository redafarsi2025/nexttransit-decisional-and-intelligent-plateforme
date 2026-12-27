// Les papiers de chaque équipement : assurance partout, contrôle technique et vignette pour ce qui roule sur la route, et
// contrôle aussi pour la classe dont l'histoire raconte le contrôle réglementaire.
// L'écran montre un expiré, un bientôt et un absent, chacun avec son mot, un renouvellement et une date à retrouver.
import type { DemoVehicle } from '../sectors.ts';
import { idOf, type Chapter, type Stage, type Story } from '../story.ts';

/** Préavis d'exemple de l'entreprise fictive, en jours : le produit n'en propose aucun. */
const noticeDays = 30;
const year = 365;

type Nature = 'INSURANCE' | 'TECHNICAL_INSPECTION' | 'VEHICLE_TAX';
const names: Record<Nature, string> = { INSURANCE: 'Assurance', TECHNICAL_INSPECTION: 'Contrôle technique', VEHICLE_TAX: 'Vignette' };
const natures = Object.keys(names) as Nature[];
const issuers: Record<Nature, string> = {
  INSURANCE: 'Assurance démo (fictif)',
  TECHNICAL_INSPECTION: 'Centre de contrôle démo (fictif)',
  VEHICLE_TAX: 'Guichet démo (fictif)',
};

const inspectedOf = ({ sector: { cast, vehicles } }: Stage): DemoVehicle => {
  const vehicle = vehicles.find(({ code }) => code === cast.inspection);
  if (!vehicle) throw new Error(`Démonstration : équipement ${cast.inspection} absent`);
  return vehicle;
};
const concerns = (stage: Stage, nature: Nature, vehicle: DemoVehicle) =>
  nature === 'INSURANCE' || vehicle.km !== undefined || (nature === 'TECHNICAL_INSPECTION' && vehicle.classCode === inspectedOf(stage).classCode);

/** Jours qui restent au document en cours ; `null` : aucun document, `undefined` : enregistré sans sa date de fin. */
function daysLeft({ sector: { cast, vehicles } }: Stage, nature: Nature, vehicle: DemoVehicle): number | null | undefined {
  if (nature === 'INSURANCE' && vehicle.code === cast.uncertain) return null;
  if (nature === 'INSURANCE' && vehicle.code === cast.silent) return undefined;
  if (nature === 'VEHICLE_TAX' && vehicle.code === cast.thirsty) return 12;
  if (nature === 'TECHNICAL_INSPECTION' && vehicle.code === cast.falseAlarm) return -9;
  // Le contrôle de l'histoire a lieu il y a cinquante-trois jours : l'ancien venait de finir.
  if (nature === 'TECHNICAL_INSPECTION' && vehicle.code === cast.inspection) return -54;
  // La prime d'assurance se paie il y a cinq mois ; le reste du parc s'étale sur l'année, loin de tout préavis.
  return nature === 'INSURANCE' ? year - 150 + vehicles.indexOf(vehicle) : 90 + 17 * vehicles.indexOf(vehicle);
}

async function* papers(stage: Stage): Story {
  const { sector, calendar, ids, post, get } = stage;
  yield [120, '10:00'];
  const types = new Map<Nature, string>();
  for (const nature of natures) types.set(nature, (await post<{ typeId: string }>('parc', '/document-types', { nature, name: names[nature], noticeDays })).typeId);
  const { classes } = await get<{ classes: { id: string; code: string }[] }>('parc', '/document-types');
  for (const { id: classId, code } of classes) {
    const vehicle = sector.vehicles.find(({ classCode }) => classCode === code);
    for (const nature of natures) {
      if (vehicle && concerns(stage, nature, vehicle)) await post('parc', '/document-requirements', { classId, typeId: types.get(nature), required: true });
    }
  }
  const add = (vehicle: DemoVehicle, nature: Nature, left: number | undefined, series: number) =>
    post<{ documentId: string }>('parc', `/assets/${idOf(ids.assets, vehicle.code)}/documents`, {
      typeId: types.get(nature),
      reference: `DEMO-${nature.slice(0, 3)}-${vehicle.code.slice(5)}-${String(series)}`,
      issuer: issuers[nature],
      validFrom: left === undefined ? null : calendar.day(year - left),
      expiresOn: left === undefined ? null : calendar.day(1 - left),
      withoutExpiry: false,
    });

  yield [119, '14:00'];
  for (const vehicle of sector.vehicles) {
    if (vehicle.code === sector.cast.retired) continue;
    for (const nature of natures) {
      if (!concerns(stage, nature, vehicle)) continue;
      const left = daysLeft(stage, nature, vehicle);
      if (left !== null) await add(vehicle, nature, left, 1);
    }
  }

  // Un renouvellement est un nouveau document. Le premier essai portait une mauvaise date : il est écarté, pas effacé.
  yield [52, '09:30'];
  const inspected = inspectedOf(stage);
  const { documentId } = await add(inspected, 'TECHNICAL_INSPECTION', year - 83, 2);
  await post('parc', `/documents/${documentId}/withdrawal`, { reason: 'Date recopiée de travers.' });
  await add(inspected, 'TECHNICAL_INSPECTION', year - 53, 3);
}

export const documents: Chapter = (stage) => [papers(stage)];
