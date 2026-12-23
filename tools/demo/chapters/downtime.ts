// Le coût d'une journée d'arrêt, donné par les finances : les pannes et les contrôles de l'atelier se lisent alors en
// dinars, étape par étape. Une classe peut rester sans coût : l'écran dit « en attente de réglage », jamais zéro.
import { historyDays } from '../calendar.ts';
import type { Chapter, Stage, Story } from '../story.ts';

const rate = ({ post }: Stage, target: { classId: string } | { assetCode: string }, amount: number, validFrom: string) =>
  post('finances', '/downtime-rates', {
    classId: null,
    assetCode: null,
    ...target,
    cost: { amount: String(amount), currency: 'DZD' },
    validFrom,
  });

async function* classRates(stage: Stage): Story {
  const { sector, calendar, get } = stage;
  yield [historyDays, '10:00'];
  const classes = await get<{ id: string; code: string }[]>('parc', '/asset-classes');
  for (const { code, dailyStop } of sector.classes) {
    const classId = classes.find((one) => one.code === code)?.id;
    if (classId === undefined) throw new Error(`Démonstration : la classe ${code} n'existe pas encore`);
    if (dailyStop !== null) await rate(stage, { classId }, dailyStop, calendar.day(historyDays + 2));
  }
}

/** Après une première longue panne, les finances donnent à cet équipement son propre coût, pénalités comprises. */
async function* ownRate(stage: Stage): Story {
  const { sector, calendar } = stage;
  yield [90, '10:30'];
  await rate(stage, { assetCode: sector.cast.repeat }, sector.amounts.repeatStop, calendar.day(90));
}

export const downtime: Chapter = (stage) => [classRates(stage), ownRate(stage)];
