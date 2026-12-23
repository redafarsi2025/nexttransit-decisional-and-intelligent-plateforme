// Le registre des indicateurs : la direction fixe une cible de disponibilité et nomme qui répond de chaque chiffre. Les
// indicateurs cités par un dossier sont dans le chapitre du dossier (`cite`).
import type { IndicatorsResponse } from '@nexttransit/contracts';
import { historyDays } from '../calendar.ts';
import type { Chapter, Stage, Story } from '../story.ts';

/** Exemple d'une cible choisie par un client : le produit n'en propose aucune. */
const availabilityTarget = '95';

async function* owners({ post, get }: Stage): Story {
  yield [historyDays - 20, '09:40'];
  const { members } = await get<IndicatorsResponse>('direction', '/indicators');
  const memberId = (start: string) => {
    const found = members.find(({ name }) => name.startsWith(start));
    if (!found) throw new Error(`Démonstration : ${start} absent`);
    return found.membershipId;
  };
  const [fleet, finance] = [memberId('Responsable de parc'), memberId('Directeur financier')];
  for (const [code, target, responsibleId] of [
    ['FL-01', availabilityTarget, fleet],
    ['FL-02', null, fleet],
    ['DP-01', null, finance],
    ['FL-09', null, finance],
  ] as const) {
    await post('direction', `/indicators/${code}/settings`, { target, responsibleId });
  }
}

export const indicators: Chapter = (stage) => [owners(stage)];
