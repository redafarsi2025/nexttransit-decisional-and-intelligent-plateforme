// L'atelier : pannes, arrêts prévus, ordres de travail et remises en service, puis ce qui reste ouvert aujourd'hui.
import { demoPhoto } from '../files.ts';
import { idOf, type Chapter, type Stage, type Story } from '../story.ts';

type Severity = 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW';

interface Report {
  asset: string;
  day: number;
  description: string;
  severity: Severity;
  /** Système que le conducteur nomme ; `null` : « Je ne sais pas ». */
  reported: string | null;
  immobilize: boolean;
}

/** Le conducteur signale, le chef d'atelier trie : le fait est alors confirmé par une seconde personne. */
export async function report(
  { ids, calendar, post }: Stage,
  { asset, day, description, severity, reported, immobilize }: Report,
  seenAt: string,
) {
  return post<{ defectId: string; downtimeId: string | null }>('conducteur', `/assets/${idOf(ids.assets, asset)}/defects`, {
    severity,
    systemCode: reported,
    description,
    observedAt: calendar.moment(calendar.isRest(day) ? day + 1 : day, seenAt),
    immobilize,
  });
}

interface Work {
  asset: string;
  day: number;
  /** Jours d'attente de la pièce ; 0 : réparé le jour même. */
  wait: number;
  work: string;
  part: string;
  cause: string;
  /** Système que l'atelier trouve en cause : il peut différer de celui que le conducteur a nommé. */
  repaired: string;
  /** S'arrête avant la fin : pièce attendue, ou signature attendue. */
  until?: 'WAITING_PARTS' | 'TO_VERIFY';
}

/** Une panne : signalée, triée une heure plus tard, puis réparée. */
async function* repair(stage: Stage, story: Report & Work): Story {
  yield [story.day, '07:40'];
  const { defectId } = await report(stage, story, '07:20');
  await stage.attach('conducteur', { target: 'DEFECT', targetId: defectId }, demoPhoto('PHOTO', story.asset));
  yield [story.day, '08:15'];
  await stage.post('atelier', `/defects/${defectId}/triage`, { severity: story.severity, reason: null });
  yield* fix(stage, defectId, story);
}

/** L'ordre de travail d'une anomalie triée, jusqu'à la remise en service signée par une autre personne que le technicien. */
export async function* fix(stage: Stage, defectId: string, story: Work): Story {
  const { calendar, ids, post, sector } = stage;
  const { day, wait } = story;
  const found = { cause: story.cause, systemCode: story.repaired };
  const worked = (daysAgo: number, from: string, to: string) => {
    const date = calendar.isRest(daysAgo) ? daysAgo + 1 : daysAgo;
    return { startedAt: calendar.moment(date, from), endedAt: calendar.moment(date, to) };
  };
  yield [day, '08:30'];
  const { workOrderId } = await post<{ workOrderId: string }>('atelier', `/assets/${idOf(ids.assets, story.asset)}/work-orders`, {
    kind: 'CORRECTIVE',
    description: story.work,
    defectIds: [defectId],
  });
  const order = `/work-orders/${workOrderId}`;
  const move = (person: 'atelier' | 'technicien', to: string) => post(person, `${order}/status`, { to, reason: null });
  yield [day, '08:35'];
  await move('atelier', 'APPROVED');
  yield [day, '09:00'];
  await move('technicien', 'IN_PROGRESS');
  if (wait > 0) {
    yield [day, '11:40'];
    await post('technicien', `${order}/labour`, worked(day, '09:00', '11:30'));
    await post('technicien', `${order}/findings`, { ...found, confidence: 'SUPPORTED' });
    yield [day, '11:50'];
    await move('technicien', 'WAITING_PARTS');
    if (story.until === 'WAITING_PARTS') return;
    yield [day - wait, '09:00'];
    await move('technicien', 'IN_PROGRESS');
  }
  yield [day - wait, '15:20'];
  await post('technicien', `${order}/labour`, worked(day - wait, wait > 0 ? '09:05' : '09:10', '15:10'));
  await post('technicien', `${order}/parts`, { designation: story.part, quantity: '1', supplier: sector.suppliers.parts });
  if (wait === 0) await post('technicien', `${order}/findings`, { ...found, confidence: 'CONFIRMED' });
  await stage.attach('technicien', { target: 'WORK_ORDER', targetId: workOrderId }, demoPhoto('PHOTO_AFTER', story.asset));
  yield [day - wait, '15:30'];
  await move('technicien', 'TO_VERIFY');
  if (story.until === 'TO_VERIFY') return;
  yield [day - wait, '16:30'];
  await post('atelier', `${order}/release`, { exceptionReason: null, note: 'Essai fait avant remise en service.' });
}

/** Un créneau d'atelier réservé, tenu dans les temps, avec son ordre préventif. */
async function* slot(stage: Stage): Story {
  const { sector, calendar, usage, ids, post } = stage;
  const vehicle = sector.vehicles.find(({ code }) => code === sector.cast.slot);
  const plan = sector.services.find(({ classCode }) => classCode === vehicle?.classCode);
  if (!vehicle || !plan) throw new Error(`Démonstration : aucun plan d'entretien pour ${sector.cast.slot}`);
  const day = calendar.isRest(40) ? 41 : 40;
  yield [day, '08:05'];
  const asset = `/assets/${idOf(ids.assets, sector.cast.slot)}`;
  const { downtimeId } = await post<{ downtimeId: string }>('parc', `${asset}/downtimes`, {
    cause: 'WORKSHOP_SLOT',
    startedAt: calendar.moment(day, '08:00'),
    plannedEndAt: calendar.moment(day, '17:00'),
    note: sector.texts.slotWork,
  });
  yield [day, '08:20'];
  const { workOrderId } = await post<{ workOrderId: string }>('parc', `${asset}/work-orders`, {
    kind: 'PREVENTIVE',
    description: sector.texts.slotWork,
    defectIds: [],
    servicePlanIds: [idOf(ids.services, `${plan.classCode} ${plan.name}`)],
  });
  const order = `/work-orders/${workOrderId}`;
  yield [day, '08:30'];
  await post('atelier', `${order}/status`, { to: 'APPROVED', reason: null });
  yield [day, '08:40'];
  await post('technicien', `${order}/status`, { to: 'IN_PROGRESS', reason: null });
  // Le compteur du jour de l'entretien : la prochaine échéance part de lui.
  yield [day, '09:00'];
  for (const kind of ['KM', 'HOURS'] as const) {
    if (kind === 'KM' ? !vehicle.km : !vehicle.hours) continue;
    await post('technicien', `${asset}/readings`, { kind, value: String(usage.meter(vehicle, kind, day)), readAt: calendar.moment(day, '08:50') });
  }
  yield [day, '14:30'];
  await post('technicien', `${order}/labour`, { startedAt: calendar.moment(day, '08:40'), endedAt: calendar.moment(day, '14:20') });
  await post('technicien', `${order}/parts`, { designation: 'Jeu de filtres', quantity: '1', supplier: sector.suppliers.parts });
  await post('technicien', `${order}/findings`, { cause: 'Entretien normal, aucune usure anormale.', confidence: 'CONFIRMED' });
  yield [day, '14:40'];
  await post('technicien', `${order}/status`, { to: 'TO_VERIFY', reason: null });
  yield [day, '15:30'];
  await post('atelier', `${order}/release`, { exceptionReason: null, note: null });
  yield [day, '15:45'];
  await post('atelier', `/downtimes/${downtimeId}/end`, { endedAt: calendar.moment(day, '15:40'), note: 'Rendu avant l’heure prévue.' });
}

/** Un contrôle légal prévu sur un jour, terminé deux jours plus tard. */
async function* inspection({ sector, calendar, ids, post }: Stage): Story {
  const [day, back] = [55, 53].map((date) => (calendar.isRest(date) ? date + 1 : date)) as [number, number];
  yield [day, '08:10'];
  const { downtimeId } = await post<{ downtimeId: string }>('parc', `/assets/${idOf(ids.assets, sector.cast.inspection)}/downtimes`, {
    cause: 'LEGAL_INSPECTION',
    startedAt: calendar.moment(day, '08:00'),
    plannedEndAt: calendar.moment(day, '17:00'),
    note: 'Contrôle réglementaire annuel.',
  });
  yield [back, '11:30'];
  await post('atelier', `/downtimes/${downtimeId}/end`, {
    endedAt: calendar.moment(back, '11:20'),
    note: 'Contre-visite demandée : retour plus tard que prévu.',
  });
}

/** Une anomalie sans suite, avec son motif. */
async function* falseAlarm(stage: Stage): Story {
  const { sector, post } = stage;
  yield [18, '17:10'];
  const story = { asset: sector.cast.falseAlarm, day: 18, description: sector.texts.falseAlarm, severity: 'LOW', reported: sector.systems.falseAlarm, immobilize: false } as const;
  const { defectId } = await report(stage, story, '16:50');
  yield [17, '09:15'];
  await post('atelier', `/defects/${defectId}/reject`, { reason: sector.texts.falseAlarmReason });
}

/** Signalée en arabe hier soir, sans système : personne ne l'a encore triée, le chef d'atelier le complète en direct. */
async function* toTriage(stage: Stage): Story {
  const { sector } = stage;
  yield [1, '17:20'];
  const story = { asset: sector.cast.toTriage, day: 1, description: sector.texts.arabicDefect, severity: 'HIGH', reported: null, immobilize: false } as const;
  await report(stage, story, '17:00');
}

export const workshop: Chapter = (stage) => {
  const { cast, systems, texts } = stage.sector;
  const repeated = { asset: cast.repeat, ...systems.failure, severity: 'CRITICAL', immobilize: true, work: texts.repair, part: texts.part, cause: texts.cause } as const;
  const starter = {
    asset: cast.retired,
    reported: 'ELECTRICAL',
    repaired: 'ELECTRICAL',
    severity: 'HIGH',
    immobilize: true,
    description: 'Ne démarre plus le matin.',
    work: 'Contrôler la batterie et le démarreur',
    part: 'Démarreur échange standard',
    cause: 'Démarreur usé, équipement en fin de vie.',
  } as const;
  const leak = {
    asset: cast.thirsty,
    reported: 'COOLING',
    repaired: 'COOLING',
    severity: 'HIGH',
    immobilize: true,
    description: 'Fuite de liquide de refroidissement, température en hausse.',
    work: 'Contrôler le circuit de refroidissement',
    part: 'Durite et colliers',
    cause: 'Durite fendue près du radiateur.',
  } as const;
  const toSign = {
    asset: cast.toSign,
    ...systems.toSign,
    severity: 'HIGH',
    immobilize: true,
    description: texts.toSignDefect,
    work: texts.toSignRepair,
    part: texts.toSignPart,
    cause: texts.toSignCause,
  } as const;
  return [
    repair(stage, { ...repeated, day: 128, wait: 4, description: texts.failure }),
    repair(stage, { ...leak, day: 100, wait: 0 }),
    repair(stage, { ...repeated, day: 71, wait: 5, description: texts.failureAgain }),
    repair(stage, { ...starter, day: 63, wait: 3 }),
    inspection(stage),
    slot(stage),
    falseAlarm(stage),
    // Ce qui se montre en direct : une pièce attendue, une signature attendue, une anomalie à trier.
    repair(stage, { ...repeated, day: 3, wait: 9, description: texts.failureThird, until: 'WAITING_PARTS' }),
    repair(stage, { ...toSign, day: 3, wait: 2, until: 'TO_VERIFY' }),
    toTriage(stage),
  ];
};
