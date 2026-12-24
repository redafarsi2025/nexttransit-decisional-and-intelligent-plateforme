// Les dossiers de décision : un à trancher devant le prospect, un déjà décidé et suivi, une abstention motivée.
import type { IndicatorCode } from '@nexttransit/contracts';
import { historyDays } from '../calendar.ts';
import { idOf, type Chapter, type Person, type Stage, type Story } from '../story.ts';
import { fix, report } from './workshop.ts';

interface Option {
  kind: 'INSPECT' | 'ACT' | 'DO_NOTHING';
  summary: string;
  consequences: string;
  estimatedCost: number | null;
  estimatedDelayHours: number | null;
}

interface Case {
  asset: string;
  defectId: string;
  question: string;
  /** Jours laissés pour décider, à partir de l'ouverture. */
  days: number;
}

interface CaseDetail {
  version: number;
  options: { id: string; summary: string }[];
}

async function open({ ids, calendar, post }: Stage, { asset, defectId, question, days }: Case): Promise<string> {
  const { caseId } = await post<{ caseId: string }>('parc', `/assets/${idOf(ids.assets, asset)}/decision-cases`, {
    defectId,
    question,
    dueAt: calendar.moment(-days, '12:00'),
  });
  return `/decision-cases/${caseId}`;
}

export async function weigh(
  { post }: Stage,
  url: string,
  statement: string,
  options: readonly Option[],
  person: Person = 'parc',
): Promise<void> {
  await post(person, `${url}/evidence`, { kind: 'STATEMENT', statement });
  for (const option of options) {
    const { estimatedCost } = option;
    await post(person, `${url}/options`, { ...option, estimatedCost: estimatedCost === null ? null : String(estimatedCost) });
  }
}

/** Des indicateurs calculés sur le sujet du dossier, de l'ouverture du client fictif à l'avant-veille, puis figés. */
export async function cite({ post, calendar }: Stage, person: Person, url: string, codes: readonly IndicatorCode[]): Promise<void> {
  for (const code of codes) {
    const period = { from: calendar.day(historyDays), to: calendar.day(3) };
    await post(person, `${url}/evidence`, { kind: 'INDICATOR', code, ...period, currency: null, meter: null });
  }
}

export const submit = ({ post }: Stage, person: Person, url: string, reliability: 'LOW' | 'MEDIUM') =>
  post(person, `${url}/status`, { to: 'PREPARED', reason: null, reliability });

/** Trois fois la même panne : réparer encore, remplacer, ou ne rien faire. Le dossier attend la direction. */
async function* repeated(stage: Stage): Story {
  const { sector, ids, post, get } = stage;
  const { cast, texts, amounts } = sector;
  yield [2, '09:20'];
  const asset = `/assets/${idOf(ids.assets, cast.repeat)}`;
  const { items: defects } = await get<{ items: { id: string; description: string }[] }>('parc', `${asset}/defects`);
  const defectId = defects.find(({ description }) => description === texts.failureThird)?.id ?? '';
  const url = await open(stage, {
    asset: cast.repeat,
    defectId,
    question: `${cast.repeat} : réparer une troisième fois, ou remplacer ?`,
    days: 5,
  });
  const { items: downtimes } = await get<{ items: { id: string }[] }>('parc', `${asset}/downtimes`);
  for (const { id } of downtimes) await post('parc', `${url}/evidence`, { kind: 'DOWNTIME', downtimeId: id });
  yield [2, '10:40'];
  await weigh(stage, url, 'Devis reçu pour la pièce. Les deux réparations précédentes ont tenu moins de trois mois chacune.', [
    {
      kind: 'ACT',
      summary: 'Réparer une troisième fois',
      consequences: 'Remise en service après réception de la pièce. La cause de l’usure n’est pas connue : la panne peut revenir.',
      estimatedCost: amounts.part + amounts.labour,
      estimatedDelayHours: 72,
    },
    {
      kind: 'ACT',
      summary: texts.replaceSummary,
      consequences: texts.replaceConsequences,
      estimatedCost: amounts.replacement,
      estimatedDelayHours: 960,
    },
    {
      kind: 'INSPECT',
      summary: 'Demander une expertise avant de choisir',
      consequences: 'Une journée d’atelier de plus, et la cause des pannes enfin établie.',
      estimatedCost: Math.round(amounts.labour / 2),
      estimatedDelayHours: 24,
    },
    { kind: 'DO_NOTHING', summary: 'Laisser à l’arrêt', consequences: texts.idleConsequences, estimatedCost: null, estimatedDelayHours: null },
  ]);
  // Ce que l'équipement a coûté, et le temps qu'il a passé à l'arrêt sans que ce soit prévu.
  await cite(stage, 'parc', url, ['FL-08', 'FL-02']);
  yield [1, '08:50'];
  await submit(stage, 'parc', url, 'MEDIUM');
}

/** Un dossier complet : anomalie, options, choix de la direction, travail fait, revue prévue. */
async function* decided(stage: Stage): Story {
  const { sector, calendar, post, get } = stage;
  const { cast, systems, texts, amounts } = sector;
  const asset = cast.wear;
  yield [31, '10:10'];
  const { defectId } = await report(
    stage,
    { asset, day: 31, description: texts.wearDefect, severity: 'MEDIUM', reported: systems.wear.reported, immobilize: false },
    '09:40',
  );
  yield [31, '14:00'];
  await post('atelier', `/defects/${defectId}/triage`, { severity: 'HIGH', reason: 'Limite atteinte avant le prochain passage prévu.' });
  yield [29, '09:30'];
  const url = await open(stage, { asset, defectId, question: texts.wearQuestion, days: 4 });
  await weigh(stage, url, 'Mesure faite à l’atelier et confirmée par le chef d’atelier.', [
    { kind: 'ACT', summary: texts.wearAct, consequences: 'Une demi-journée d’arrêt, choisie par nous.', estimatedCost: amounts.wear, estimatedDelayHours: 5 },
    {
      kind: 'DO_NOTHING',
      summary: 'Attendre le prochain passage à l’atelier',
      consequences: 'Rien à payer ce mois-ci, mais un risque d’arrêt en plein travail.',
      estimatedCost: null,
      estimatedDelayHours: null,
    },
  ]);
  yield [29, '11:00'];
  await submit(stage, 'parc', url, 'MEDIUM');
  yield [27, '10:00'];
  const { version, options } = await get<CaseDetail>('direction', url);
  await post('direction', `${url}/decision`, {
    kind: 'CHOICE',
    optionId: options.find(({ summary }) => summary === texts.wearAct)?.id,
    caseVersion: version,
    reason: 'Un arrêt choisi coûte moins qu’un arrêt subi pendant un contrat.',
    expectedEffect: 'Aucun arrêt pour cette cause d’ici la revue.',
    reviewOn: calendar.day(-18),
    exceptionReason: null,
  });
  yield* fix(stage, defectId, {
    asset,
    day: 25,
    wait: 0,
    work: texts.wearAct,
    part: 'Pièces du devis retenu',
    cause: 'Usure normale au kilométrage ou aux heures atteints.',
    repaired: systems.wear.repaired,
  });
}

/** Une seule personne a entendu le bruit : la preuve reste basse, la direction s'abstient et dit pourquoi. */
async function* abstained(stage: Stage): Story {
  const { sector, calendar, post, get } = stage;
  const asset = sector.cast.uncertain;
  yield [13, '16:20'];
  const { defectId } = await report(
    stage,
    {
      asset,
      day: 13,
      description: sector.texts.uncertainDefect,
      severity: 'MEDIUM',
      reported: sector.systems.uncertain,
      immobilize: false,
    },
    '15:45',
  );
  yield [12, '08:40'];
  await post('atelier', `/defects/${defectId}/triage`, { severity: 'LOW', reason: 'Non reproduit pendant l’essai.' });
  yield [11, '09:00'];
  const url = await open(stage, { asset, defectId, question: 'Immobiliser une journée pour chercher ce défaut ?', days: 18 });
  await weigh(stage, url, 'Signalé une seule fois, par une seule personne.', [
    {
      kind: 'INSPECT',
      summary: 'Démonter pour contrôler',
      consequences: 'Une journée d’arrêt, sans certitude de trouver.',
      estimatedCost: Math.round(sector.amounts.labour / 2),
      estimatedDelayHours: 8,
    },
    { kind: 'DO_NOTHING', summary: 'Continuer et surveiller', consequences: 'Aucun arrêt ; le défaut peut s’aggraver.', estimatedCost: null, estimatedDelayHours: null },
  ]);
  yield [11, '09:40'];
  await submit(stage, 'parc', url, 'LOW');
  yield [9, '10:30'];
  const { version } = await get<CaseDetail>('direction', url);
  await post('direction', `${url}/decision`, {
    kind: 'ABSTENTION',
    caseVersion: version,
    reason: 'Pas assez de preuves pour arrêter l’équipement. À reprendre dès un second signalement.',
    reviewOn: calendar.day(-12),
    exceptionReason: null,
  });
}

export const decisions: Chapter = (stage) => [repeated(stage), decided(stage), abstained(stage)];
