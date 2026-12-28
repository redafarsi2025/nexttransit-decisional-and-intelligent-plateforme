// Le parc : entité, sites, classes, registre importé d'un tableur, puis relevés de compteurs déposés chaque mois.
import { historyDays } from '../calendar.ts';
import { demoMake, type DemoVehicle } from '../sectors.ts';
import { frenchDate, idOf, importFile, type Chapter, type Stage, type Story } from '../story.ts';
import { retiredOn } from '../usage.ts';

const registered = ({ sector }: Stage, { classCode }: DemoVehicle) =>
  sector.classes.find(({ code }) => code === classCode)?.meters.some(({ kind }) => kind === 'KM') === true;

async function* opening(stage: Stage): Story {
  const { sector, calendar, ids, post, get } = stage;
  yield [historyDays + 2, '08:30'];
  ids.entity = await post('admin', '/organization/legal-entities', sector.entity);
  for (const { code, name } of sector.sites) {
    const { nodeId } = await post<{ nodeId: string }>('admin', '/organization/sites', { parentId: ids.entity.nodeId, code, name });
    ids.sites.set(code, nodeId);
  }
  for (const { code, name, meters } of sector.classes) {
    const requiredIdentifiers = [meters.some(({ kind }) => kind === 'KM') ? 'REGISTRATION' : 'SERIAL_NUMBER'];
    await post('admin', '/asset-classes', { code, name, meters, requiredIdentifiers });
  }
  ({ sourceId: ids.source } = await post('parc', '/import/sources', { name: 'Tableur démo (fictif)', sourceLevel: 'N0' }));

  yield [historyDays + 2, '10:15'];
  const readAt = `${frenchDate(calendar.day(historyDays + 3))} 18:00`;
  for (const { code: site } of sector.sites) {
    const rows = sector.vehicles
      .filter((vehicle) => vehicle.site === site)
      .map((vehicle) => {
        const plate = String(101 + sector.vehicles.indexOf(vehicle));
        const isRegistered = registered(stage, vehicle);
        return [
          vehicle.code,
          vehicle.classCode,
          isRegistered ? `DEMO ${plate}` : null,
          isRegistered ? null : `DEMO-SERIE-${plate}`,
          demoMake,
          vehicle.model,
          vehicle.year,
          `15/03/${String(vehicle.year)}`,
          vehicle.km?.start ?? null,
          vehicle.hours?.start ?? null,
          readAt,
        ];
      });
    await importFile(stage, 'parc', {
      kind: 'ASSET_REGISTER',
      site,
      name: `parc-${site.toLowerCase()}-demo.csv`,
      columns: [
        ['Code', 'internal_code'],
        ['Classe', 'class_code'],
        ['Immatriculation', 'registration'],
        ['N° de série', 'serial_number'],
        ['Marque', 'make'],
        ['Modèle', 'model'],
        ['Année', 'model_year'],
        ['Mise en service', 'commissioned_on'],
        ['Km', 'km_value'],
        ['Heures', 'hours_value'],
        ['Date du relevé', 'reading_at'],
      ],
      rows,
    });
  }

  yield [historyDays + 1, '08:00'];
  const { items } = await get<{ items: { id: string; internalCode: string }[] }>('parc', '/assets');
  for (const { id, internalCode } of items) {
    ids.assets.set(internalCode, id);
    await post('parc', `/assets/${id}/activate`);
  }
}

/** Un équipement neuf, saisi à la main, que le produit refuse d'activer tant que son identifiant manque. */
async function* newcomer({ sector, ids, post, get }: Stage): Story {
  yield [2, '11:20'];
  const model = sector.vehicles[0];
  if (!model) return;
  const classes = await get<{ id: string; code: string }[]>('parc', '/asset-classes');
  await post('parc', '/assets', {
    siteNodeId: idOf(ids.sites, model.site),
    classId: classes.find(({ code }) => code === model.classCode)?.id,
    internalCode: `${model.code.slice(0, -2)}NEUF`,
    identifiers: { REGISTRATION: null, CHASSIS: null, SERIAL_NUMBER: null },
    make: demoMake,
    model: model.model,
    modelYear: model.year + 4,
    commissionedOn: null,
    readings: [],
  });
}

/** Un dépôt de relevés par tranche de trente jours, une ligne par équipement et par semaine. */
async function* readings(stage: Stage): Story {
  const { sector, calendar, usage } = stage;
  for (let first = historyDays - 2; first > 2; first -= 30) {
    const last = Math.max(first - 29, 3);
    yield [last - 2, '09:10'];
    const rows: (string | number | null)[][] = [];
    for (let day = first; day >= last; day -= 1) {
      // La veille du jour de repos, et le tout dernier jour.
      if (!calendar.isRest(day - 1) && day !== 3) continue;
      for (const vehicle of sector.vehicles) {
        if (!usage.reported(vehicle, day)) continue;
        rows.push([
          vehicle.code,
          `${frenchDate(calendar.day(day))} 18:00`,
          vehicle.km ? usage.meter(vehicle, 'KM', day) : null,
          vehicle.hours ? usage.meter(vehicle, 'HOURS', day) : null,
        ]);
      }
    }
    await importFile(stage, 'parc', {
      kind: 'METER_READING',
      site: null,
      name: `releves-${calendar.day(last).slice(0, 7)}-demo.csv`,
      columns: [
        ['Équipement', 'asset_code'],
        ['Relevé le', 'read_at'],
        ['Km', 'km_value'],
        ['Heures', 'hours_value'],
      ],
      rows,
    });
  }
}

/** Une faute de frappe au relevé : le compteur recule, la valeur est mise de côté et n'entre dans aucun calcul. */
async function* mistake({ sector, calendar, usage, ids, post }: Stage): Story {
  yield [18, '18:40'];
  const vehicle = sector.vehicles.find(({ code }) => code === sector.cast.falseAlarm);
  if (!vehicle) return;
  const kind = vehicle.km ? 'KM' : 'HOURS';
  await post('conducteur', `/assets/${idOf(ids.assets, vehicle.code)}/readings`, {
    kind,
    value: String(Math.round(usage.meter(vehicle, kind, 18) / 10)),
    readAt: calendar.moment(18, '18:30'),
  });
}

/** Saisie dix jours après la vraie sortie, une fois le dernier relevé déposé : l'écran montre les deux dates. */
async function* retirement({ sector, calendar, ids, post }: Stage): Story {
  yield [retiredOn - 10, '15:00'];
  await post('parc', `/assets/${idOf(ids.assets, sector.cast.retired)}/retire`, { exitedOn: calendar.day(retiredOn) });
}

export const park: Chapter = (stage) => [opening(stage), newcomer(stage), readings(stage), mistake(stage), retirement(stage)];
