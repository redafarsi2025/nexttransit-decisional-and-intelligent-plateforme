// Les inspections mesurées : ce que l'entreprise mesure et ses limites, puis une tournée tous les quinze jours. Une mesure
// atteint sa limite et personne ne l'a encore signalée ; d'autres en approchent, sont à refaire, ou n'ont pas de limite.
import type { AssetInspectionsResponse, InspectionRecordedResponse } from '@nexttransit/contracts';
import type { DemoLimits, DemoMeasurementPoint } from '../sectors.ts';
import { idOf, type Chapter, type Stage, type Story } from '../story.ts';

/** Jour où l'entreprise saisit ses points, puis jours de chaque tournée : la valeur du même rang y est prise. */
const startedOn = 88;
const rounds = [81, 66, 51, 36, 21, 6];

const limitsOf = ({ lowLimit, lowWarning, highWarning, highLimit, readingError, validityDays }: DemoLimits) => ({
  lowLimit: lowLimit ?? null,
  lowWarning: lowWarning ?? null,
  highWarning: highWarning ?? null,
  highLimit: highLimit ?? null,
  readingError: readingError ?? null,
  validityDays: validityDays ?? null,
});

async function* tours(stage: Stage): Story {
  const { sector, calendar, ids, usage, post, get } = stage;
  yield [startedOn, '09:20'];
  const classes = await get<{ id: string; code: string }[]>('atelier', '/asset-classes');
  const known = new Map<DemoMeasurementPoint, string>();
  for (const point of sector.inspections) {
    const { classCode, systemCode, name, position, method, conditions, unitCode } = point;
    const { pointId } = await post<{ pointId: string }>('atelier', '/measurement-points', {
      classId: classes.find(({ code }) => code === classCode)?.id,
      systemCode,
      name,
      position,
      method,
      conditions,
      unitCode,
      ...limitsOf(point),
    });
    known.set(point, pointId);
  }
  const pointId = (point: DemoMeasurementPoint) => known.get(point) ?? '';

  yield [startedOn, '10:40'];
  for (const point of sector.inspections) {
    if (!point.own) continue;
    const assetId = idOf(ids.assets, point.own.asset);
    const { points } = await get<AssetInspectionsResponse>('atelier', `/assets/${assetId}/inspections`);
    const seenId = points.find(({ id }) => id === pointId(point))?.limits?.id ?? null;
    await post('atelier', `/measurement-points/${pointId(point)}/limits`, { assetId, seenId, ...limitsOf(point.own) });
  }

  for (const [round, planned] of rounds.entries()) {
    // Le jour de repos, la tournée se fait la veille : la mesure porte alors cette date-là.
    const day = calendar.isRest(planned) ? planned + 1 : planned;
    yield [day, '16:20'];
    const last = round === rounds.length - 1;
    const wrong: { id: string; value: string; reason: string }[] = [];
    for (const vehicle of sector.vehicles) {
      const { code, km } = vehicle;
      const taken = sector.inspections.flatMap((point) => {
        const value = point.values[code]?.[round] ?? null;
        return value === null ? [] : [{ point, value, misread: last && point.misread?.asset === code ? point.misread : null }];
      });
      if (taken.length === 0) continue;
      const kind = km ? 'KM' : 'HOURS';
      const recorded = await post<InspectionRecordedResponse>('technicien', `/assets/${idOf(ids.assets, code)}/inspections`, {
        inspectedAt: calendar.moment(day, '16:05'),
        note: null,
        measurements: taken.map(({ point, value, misread }) => ({ pointId: pointId(point), value: misread?.typed ?? value })),
        // La dernière tournée relève aussi le compteur de l'équipement que l'atelier a entretenu.
        readings: last && code === sector.cast.slot ? [{ kind, value: String(usage.meter(vehicle, kind, day)) }] : [],
      });
      for (const { point, value, misread } of taken) {
        const id = recorded.measurements.find((one) => one.pointId === pointId(point))?.id;
        if (misread && id) wrong.push({ id, value, reason: misread.reason });
      }
    }
    if (wrong.length === 0) continue;
    yield [day, '17:10'];
    for (const { id, value, reason } of wrong) await post('technicien', `/inspection-measurements/${id}/discard`, { reason, value });
  }
}

export const inspections: Chapter = (stage) => [tours(stage)];
