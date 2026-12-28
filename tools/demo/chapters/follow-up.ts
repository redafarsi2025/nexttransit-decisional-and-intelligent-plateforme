// Trois décisions déjà jugées à la date dite : un résultat confirmé, un non confirmé, un non mesurable, chacun avec sa
// leçon. L'une porte sur un contrat, sans aucun équipement. Et les plafonds de montant réglés par la direction.
import { historyDays } from '../calendar.ts';
import { idOf, type Chapter, type Stage, type Story } from '../story.ts';
import type { ActualCostChoicesResponse, ActualCostRequest } from '@nexttransit/contracts';
import { choose, cite, complete, open, spend, stopped, submit, weigh } from './decisions.ts';
import { demoDocument } from '../files.ts';
import { categories } from './expenses.ts';

interface Review {
  result: 'CONFIRMED' | 'NOT_CONFIRMED' | 'NOT_MEASURABLE';
  observation: string;
  /** Jours avant le chargement ; `null` : aucun chiffre à recalculer. */
  period: { from: number; to: number } | null;
  distortions: string | null;
  lesson: string | null;
  costs?: ActualCostRequest;
}

/** Ce que l'atelier a coûté depuis la décision : pièces, main-d'œuvre et arrêts finis, pris dans les enregistrements. */
async function actualCost({ get }: Stage, url: string): Promise<ActualCostRequest> {
  const { expenses, stops } = await get<ActualCostChoicesResponse>('direction', `${url}/costs`);
  const repairs: string[] = [categories.PARTS, categories.EXTERNAL_WORKSHOP];
  return {
    complete: true,
    lines: [
      ...expenses.filter(({ category }) => repairs.includes(category)).map(({ id }) => ({ kind: 'EXPENSE' as const, expenseId: id })),
      ...stops.filter(({ ongoing }) => !ongoing).map(({ downtimeId }) => ({ kind: 'STOP' as const, downtimeId })),
    ],
  };
}

const review = ({ calendar, post }: Stage, url: string, { period, ...said }: Review) =>
  post('direction', `${url}/outcomes`, {
    ...said,
    period: period && { from: calendar.day(period.from), to: calendar.day(period.to) },
    nextReviewOn: null,
  });

const defectOf = async ({ ids, get }: Stage, asset: string, description: string) => {
  const { items } = await get<{ items: { id: string; description: string }[] }>('parc', `/assets/${idOf(ids.assets, asset)}/defects`);
  return items.find((defect) => defect.description === description)?.id ?? '';
};

/** Exemple d'un client : le produit ne propose aucun montant. */
async function* limits({ post }: Stage): Story {
  yield [historyDays - 20, '10:50'];
  await post('direction', '/approval-limits', {
    limits: [
      { role: 'TENANT_ADMIN', amount: null },
      { role: 'EXECUTIVE', amount: null },
      { role: 'FLEET_MANAGER', amount: '200000' },
    ],
  });
}

/** Une fuite : tout le circuit repris, pas seulement la pièce fendue. Deux mois plus tard, l'effet attendu est là. */
async function* confirmed(stage: Stage): Story {
  const { calendar, sector } = stage;
  const asset = sector.cast.thirsty;
  // Ouvert pendant la réparation, instruit le lendemain.
  yield [100, '10:20'];
  const defectId = await defectOf(stage, asset, 'Fuite de liquide de refroidissement, température en hausse.');
  const url = await open(stage, { asset, defectId, question: 'Changer aussi les autres durites, ou attendre la prochaine fuite ?', days: 5 });
  const act = 'Changer toutes les durites du même âge';
  yield [99, '09:10'];
  await weigh(stage, url, 'La durite fendue avait l’âge des autres.', [
    { kind: 'ACT', summary: act, consequences: 'Une demi-journée d’atelier de plus, à notre heure.', estimatedCost: null, estimatedDelayHours: 4 },
    {
      kind: 'DO_NOTHING',
      summary: 'Attendre la prochaine fuite',
      consequences: 'Rien à faire maintenant, mais un arrêt possible en plein travail.',
      estimatedCost: null,
      estimatedDelayHours: null,
    },
  ]);
  await cite(stage, 'parc', url, ['FL-02'], 100);
  yield [99, '10:20'];
  await submit(stage, 'parc', url, 'MEDIUM', 'MEDIUM', 'La cause de la fuite est connue ; l’état des autres durites est supposé.');
  yield [98, '11:00'];
  await choose(stage, url, {
    option: act,
    reason: 'La cause est connue et les autres pièces ont le même âge.',
    expectedEffect: 'Aucun arrêt pour une fuite pendant deux mois.',
    baseline: 'INDICATOR',
    confounders: 'Un usage plus faible que d’habitude réduirait aussi les arrêts.',
    reviewIn: 60,
    action: { summary: act, owner: 'Chef d’atelier', days: 7 },
  });
  yield [94, '16:40'];
  const doneOn = calendar.day(calendar.isRest(94) ? 95 : 94);
  await complete(stage, 'atelier', url, { statement: 'Durites et colliers changés pendant le passage hebdomadaire.', doneOn });
  yield [36, '09:30'];
  await review(stage, url, {
    result: 'CONFIRMED',
    observation: 'Aucune fuite et aucun arrêt imprévu depuis le travail.',
    period: { from: 93, to: 38 },
    distortions: null,
    lesson: 'Changer ensemble les pièces du même âge évite un second arrêt.',
  });
}

/** Un litige client, sans aucun équipement : personne n'avait compté les contestations, l'effet ne se mesure pas. */
async function* unmeasured(stage: Stage): Story {
  const { calendar, sector, post, get } = stage;
  yield [116, '10:30'];
  const { items } = await get<{ items: { id: string; code: string }[] }>('finances', '/contracts');
  const contractId = items.find(({ code }) => code === sector.contracts[0]?.code)?.id ?? '';
  const { caseId } = await post<{ caseId: string }>('finances', `/contracts/${contractId}/decision-cases`, {
    question: 'Faire signer au client un relevé de travail chaque semaine ?',
    dueAt: calendar.moment(-7, '12:00'),
  });
  const url = `/decision-cases/${caseId}`;
  const act = 'Envoyer un relevé chaque semaine et le faire signer';
  const unknown = { estimatedCost: null, estimatedDelayHours: null };
  await weigh(
    stage,
    url,
    'Le client conteste des quantités après coup, sans pièce signée de part et d’autre.',
    [
      { kind: 'ACT', summary: act, consequences: 'Une heure de bureau par semaine, et une pièce à montrer.', ...unknown },
      { kind: 'DO_NOTHING', summary: 'Garder la facture du mois seule', consequences: 'Rien ne change, les contestations non plus.', ...unknown },
    ],
    'finances',
  );
  yield [116, '11:20'];
  await submit(stage, 'finances', url, 'MEDIUM', 'WEAK', 'Le nombre de factures contestées n’a jamais été compté.');
  yield [114, '14:00'];
  await choose(stage, url, {
    option: act,
    reason: 'Une pièce signée coûte peu et protège les deux parties.',
    expectedEffect: 'Moins de quantités contestées après facturation.',
    baseline: { statement: 'Des factures contestées, que personne n’a comptées.' },
    reviewIn: 60,
    action: { summary: 'Envoyer le premier relevé et obtenir sa signature', owner: 'Directeur financier', days: 10 },
  });
  yield [106, '15:10'];
  const doneOn = calendar.day(calendar.isRest(106) ? 107 : 106);
  // La pièce signée elle-même prouve l'action ; sans antivirus, il reste une déclaration.
  const attachmentId = await stage.attach('finances', { target: 'CASE', targetId: caseId }, demoDocument('SIGNED_DOCUMENT', 'Relevé de travail signé', ['Première semaine', 'Signé par le client']));
  await complete(stage, 'finances', url, attachmentId === null ? { statement: 'Premier relevé signé par le client.', doneOn } : { attachmentId, doneOn });
  yield [52, '10:40'];
  await review(stage, url, {
    result: 'NOT_MEASURABLE',
    observation: 'Le client conteste encore, mais rien ne dit si c’est moins qu’avant.',
    period: null,
    distortions: null,
    lesson: 'Compter les factures contestées avant de décider, sinon l’effet ne se mesure pas.',
  });
}

/** La même panne pour la deuxième fois : réparée sans chercher la cause, elle revient avant la revue. */
async function* refuted(stage: Stage): Story {
  const { sector } = stage;
  const { cast, texts, amounts } = sector;
  yield [71, '09:40'];
  const defectId = await defectOf(stage, cast.repeat, texts.failureAgain);
  const url = await open(stage, {
    asset: cast.repeat,
    defectId,
    question: `${cast.repeat} : réparer de nouveau, ou chercher d’abord la cause ?`,
    days: 2,
  });
  const act = 'Réparer de nouveau, avec une pièce neuve';
  await weigh(stage, url, 'Même panne que la première fois, moins de deux mois plus tôt.', [
    {
      kind: 'ACT',
      course: 'REPAIR',
      summary: act,
      consequences: 'Remise en service dès la pièce reçue. La cause reste inconnue.',
      estimatedCost: null,
      costs: [spend('Pièce', amounts.part), spend('Main-d’œuvre', amounts.labour), stopped(5)],
      estimatedDelayHours: 120,
    },
    {
      kind: 'INSPECT',
      summary: 'Faire expertiser avant de réparer',
      consequences: 'Une journée d’atelier de plus, et la cause établie.',
      estimatedCost: null,
      costs: [spend('Expertise', Math.round(amounts.labour / 2)), stopped(6)],
      estimatedDelayHours: 144,
    },
    { kind: 'DO_NOTHING', summary: 'Laisser à l’arrêt', consequences: texts.idleConsequences, estimatedCost: null, estimatedDelayHours: null },
  ]);
  await cite(stage, 'parc', url, ['FL-02'], 72);
  yield [71, '11:55'];
  await submit(stage, 'parc', url, 'MEDIUM', 'WEAK', 'La panne est constatée, sa cause ne l’est pas.');
  yield [70, '09:15'];
  await choose(stage, url, {
    option: act,
    reason: 'Le contrat en cours ne permet pas une journée d’arrêt de plus.',
    expectedEffect: 'Aucun arrêt pour cette panne pendant deux mois.',
    baseline: 'INDICATOR',
    confounders: 'La première panne pèse encore dans le chiffre de départ.',
    reviewIn: 66,
    action: { summary: act, owner: 'Chef d’atelier', days: 8 },
  });
  yield [64, '08:50'];
  await complete(stage, 'atelier', url, 'WORK_ORDER');
  yield [2, '08:30'];
  await review(stage, url, {
    result: 'NOT_CONFIRMED',
    observation: 'La même panne est revenue : la pièce neuve n’a pas suffi. Ce qu’elle coûte maintenant se compte dans le dossier suivant.',
    costs: await actualCost(stage, url),
    period: { from: 64, to: 3 },
    distortions: 'La période finit le jour de la panne : l’arrêt en cours n’y compte que pour ce jour.',
    lesson: 'À la deuxième panne identique, chercher la cause avant de commander la pièce.',
  });
}

export const followUp: Chapter = (stage) => [limits(stage), confirmed(stage), unmeasured(stage), refuted(stage)];
