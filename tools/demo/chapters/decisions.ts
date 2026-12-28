// Les dossiers de décision : un à trancher devant le prospect, un déjà décidé et suivi, une abstention motivée. Les
// décisions déjà jugées sont dans `follow-up.ts`.
import type { ActionProofsResponse, DecisionCaseResponse, OptionCourseCode, DecisionStrengthCode, IndicatorCode } from '@nexttransit/contracts';
import { historyDays } from '../calendar.ts';
import { demoDocument } from '../files.ts';
import { idOf, type Chapter, type Person, type Stage, type Story } from '../story.ts';
import { fix, report } from './workshop.ts';

interface Option {
  kind: 'INSPECT' | 'ACT' | 'DO_NOTHING';
  summary: string;
  consequences: string;
  /** Réparer, reporter ou remplacer : les choix à comparer. */
  course?: OptionCourseCode;
  /** Un coût d'un bloc, ou inconnu ; `null` aussi quand l'option a ses lignes. */
  estimatedCost: number | null;
  /** Lignes de coût ; les journées d'arrêt se chiffrent au coût donné par les finances. */
  costs?: Cost[];
  estimatedDelayHours: number | null;
}
type Cost = { kind: 'EXPENSE' | 'RECOVERY'; label: string; amount: string | null } | { kind: 'STOP'; days: string | null };
export const spend = (label: string, amount: number): Cost => ({ kind: 'EXPENSE', label, amount: String(amount) });
export const stopped = (days: number | null): Cost => ({ kind: 'STOP', days: days === null ? null : String(days) });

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
  owners: { membershipId: string; name: string }[];
  evidence: { id: string; kind: string }[];
}

export async function open({ ids, calendar, post }: Stage, { asset, defectId, question, days }: Case): Promise<string> {
  const { caseId } = await post<{ caseId: string }>('parc', `/assets/${idOf(ids.assets, asset)}/decision-cases`, {
    defectId,
    question,
    dueAt: calendar.moment(-days, '12:00'),
  });
  return `/decision-cases/${caseId}`;
}

/** L'identifiant du dossier, à la fin de son adresse. */
export const caseOf = (url: string) => url.split('/').at(-1) ?? '';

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

/** Des indicateurs calculés sur le sujet du dossier, de l'ouverture du client fictif jusqu'à ce jour-là, puis figés. */
export async function cite(
  { post, calendar }: Stage,
  person: Person,
  url: string,
  codes: readonly IndicatorCode[],
  until = 3,
): Promise<void> {
  for (const code of codes) {
    const period = { from: calendar.day(historyDays), to: calendar.day(until) };
    await post(person, `${url}/evidence`, { kind: 'INDICATOR', code, ...period, currency: null, meter: null });
  }
}

export const submit = (
  { post }: Stage,
  person: Person,
  url: string,
  reliability: 'LOW' | 'MEDIUM',
  strength: DecisionStrengthCode,
  strengthReason: string,
) => post(person, `${url}/status`, { to: 'PREPARED', reason: null, reliability, strength, strengthReason });

interface Action {
  summary: string;
  /** Début du nom de fonction de la personne qui en répond. */
  owner: string;
  /** Jours laissés pour la faire. */
  days: number;
}

const actionBody = ({ calendar }: Stage, owners: CaseDetail['owners'], { summary, owner, days }: Action) => {
  const ownerId = owners.find(({ name }) => name.startsWith(owner))?.membershipId;
  if (ownerId === undefined) throw new Error(`Démonstration : ${owner} ne peut pas répondre d'une action`);
  return { summary, ownerId, dueOn: calendar.day(-days) };
};

/** La direction choisit : ce qu'elle attend, par rapport à quoi, qui agit d'abord, et quand le résultat se juge. */
export async function choose(
  stage: Stage,
  url: string,
  choice: {
    option: string;
    reason: string;
    expectedEffect: string;
    /** `INDICATOR` : le chiffre déjà cité par le dossier. */
    baseline: 'INDICATOR' | { statement: string };
    confounders?: string;
    /** Jours entre la décision et sa revue. */
    reviewIn: number;
    action: Action;
  },
): Promise<void> {
  const { calendar, post, get } = stage;
  const { version, options, owners, evidence } = await get<CaseDetail>('direction', url);
  await post('direction', `${url}/decision`, {
    kind: 'CHOICE',
    optionId: options.find(({ summary }) => summary === choice.option)?.id,
    caseVersion: version,
    reason: choice.reason,
    expectedEffect: choice.expectedEffect,
    baseline:
      choice.baseline === 'INDICATOR'
        ? { kind: 'INDICATOR', itemId: evidence.find(({ kind }) => kind === 'INDICATOR')?.id }
        : { kind: 'STATEMENT', ...choice.baseline },
    confounders: choice.confounders ?? null,
    action: actionBody(stage, owners, choice.action),
    reviewOn: calendar.day(-choice.reviewIn),
    exceptionReason: null,
  });
}

/** Une action de plus, prévue après la décision. */
export async function plan(stage: Stage, url: string, action: Action): Promise<void> {
  const { owners } = await stage.get<CaseDetail>('direction', url);
  await stage.post('direction', `${url}/actions`, actionBody(stage, owners, action));
}

/** La personne qui en répond la dit faite, avec l'ordre de travail signé, un fichier, ou à défaut une déclaration. */
export async function complete(
  { post, get }: Stage,
  person: Person,
  url: string,
  proof: 'WORK_ORDER' | { statement: string; doneOn: string } | { attachmentId: string; doneOn: string },
): Promise<void> {
  const { followUp } = await get<DecisionCaseResponse>(person, url);
  const action = followUp?.actions.find(({ status }) => status === 'OPEN');
  const path = `/decision-actions/${action?.id ?? ''}`;
  const signed = proof === 'WORK_ORDER' ? (await get<ActionProofsResponse>(person, `${path}/proofs`)).workOrders[0]?.id : null;
  await post(person, `${path}/changes`, {
    to: 'DONE',
    version: action?.version,
    proof: proof === 'WORK_ORDER' ? { kind: proof, workOrderId: signed } : { kind: 'statement' in proof ? 'STATEMENT' : 'FILE', ...proof },
    note: null,
  });
}

/** Trois fois la même panne : réparer encore, reporter, remplacer ou ne rien faire, chacun à son prix. Le dossier attend la direction. */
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
  await stage.attach('parc', { target: 'CASE', targetId: caseOf(url) }, demoDocument('QUOTE', 'Devis DEMO-0231', [`Pièce : ${String(amounts.part)} DA`, `Main-d’œuvre : ${String(amounts.labour)} DA`]));
  yield [2, '10:40'];
  await weigh(stage, url, 'Devis reçu pour la pièce. Les deux réparations précédentes ont tenu moins de trois mois chacune.', [
    {
      kind: 'ACT',
      course: 'REPAIR',
      summary: 'Réparer une troisième fois',
      consequences: 'Remise en service après réception de la pièce. La cause de l’usure n’est pas connue : la panne peut revenir.',
      estimatedCost: null,
      costs: [spend('Pièce', amounts.part), spend('Main-d’œuvre', amounts.labour), stopped(3)],
      estimatedDelayHours: 72,
    },
    {
      kind: 'ACT',
      course: 'POSTPONE',
      summary: 'Réparer dans dix jours, après un second devis',
      consequences: 'La même réparation, plus tard. L’équipement attend à l’arrêt, et le second devis n’est pas forcément moins cher.',
      estimatedCost: null,
      costs: [spend('Pièce, au prix du premier devis', amounts.part), spend('Main-d’œuvre', amounts.labour), stopped(13)],
      estimatedDelayHours: 312,
    },
    {
      kind: 'ACT',
      course: 'REPLACE',
      summary: texts.replaceSummary,
      consequences: texts.replaceConsequences,
      estimatedCost: null,
      costs: [spend('Équipement neuf', amounts.replacement), { kind: 'RECOVERY', label: 'Reprise de l’ancien', amount: String(amounts.tradeIn) }, stopped(40)],
      estimatedDelayHours: 960,
    },
    {
      kind: 'INSPECT',
      summary: 'Demander une expertise avant de choisir',
      consequences: 'Une journée d’atelier de plus, et la cause des pannes enfin établie.',
      estimatedCost: null,
      costs: [spend('Expertise', Math.round(amounts.labour / 2)), stopped(1)],
      estimatedDelayHours: 24,
    },
    {
      kind: 'DO_NOTHING',
      summary: 'Laisser à l’arrêt un mois de plus',
      consequences: texts.idleConsequences,
      estimatedCost: null,
      costs: [stopped(30)],
      estimatedDelayHours: null,
    },
  ]);
  // Ce que l'équipement a coûté, et le temps qu'il a passé à l'arrêt sans que ce soit prévu.
  await cite(stage, 'parc', url, ['FL-08', 'FL-02']);
  yield [1, '08:50'];
  await submit(stage, 'parc', url, 'MEDIUM', 'WEAK', 'La cause des trois pannes n’est pas établie, et la même décision a déjà échoué.');
}

/** Un dossier complet : anomalie, options, choix de la direction, travail fait, revue prévue. */
async function* decided(stage: Stage): Story {
  const { sector, post } = stage;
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
    {
      kind: 'ACT',
      course: 'REPAIR',
      summary: texts.wearAct,
      consequences: 'Une demi-journée d’arrêt, choisie par nous.',
      estimatedCost: null,
      costs: [spend('Pièces et pose', amounts.wear), stopped(0.5)],
      estimatedDelayHours: 5,
    },
    {
      kind: 'DO_NOTHING',
      summary: 'Attendre le prochain passage à l’atelier',
      consequences: 'Rien à payer ce mois-ci, mais un risque d’arrêt en plein travail.',
      estimatedCost: null,
      estimatedDelayHours: null,
    },
  ]);
  yield [29, '11:00'];
  await submit(stage, 'parc', url, 'MEDIUM', 'MEDIUM', 'L’usure est mesurée ; la date de la panne, elle, reste une estimation.');
  yield [27, '10:00'];
  await choose(stage, url, {
    option: texts.wearAct,
    reason: 'Un arrêt choisi coûte moins qu’un arrêt subi pendant un contrat.',
    expectedEffect: 'Aucun arrêt pour cette cause d’ici la revue.',
    baseline: { statement: 'Limite d’usure atteinte, aucun arrêt pour cette cause jusqu’ici.' },
    reviewIn: 45,
    action: { summary: texts.wearAct, owner: 'Chef d’atelier', days: 4 },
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
  yield [24, '08:40'];
  await complete(stage, 'atelier', url, 'WORK_ORDER');
  // Prévue puis oubliée : le registre du suivi la montre en retard, et une alerte le dit.
  yield [24, '10:15'];
  await plan(stage, url, { summary: 'Mesurer l’usure après deux semaines de travail', owner: 'Responsable de parc', days: 14 });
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
  await submit(stage, 'parc', url, 'LOW', 'WEAK', 'Un seul signalement, que l’essai n’a pas reproduit.');
  yield [9, '10:30'];
  const { version } = await get<CaseDetail>('direction', url);
  await post('direction', `${url}/decision`, {
    kind: 'ABSTENTION',
    caseVersion: version,
    reason: 'Pas assez de preuves pour arrêter l’équipement. À reprendre dès un second signalement.',
    reviewOn: calendar.day(-21),
    exceptionReason: null,
  });
}

export const decisions: Chapter = (stage) => [repeated(stage), decided(stage), abstained(stage)];
