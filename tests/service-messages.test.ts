// Chaque état, chaque manque et chaque genre d'un entretien a son texte dans les trois langues ; une date tirée de
// l'usage garde sa marque « estimation ».
import { serviceCriterionKinds, serviceGaps, serviceStates } from '@nexttransit/contracts';
import { describe, expect, it } from 'vitest';
import { readMessages } from '../tools/checks/translations.ts';
import { root } from '../tools/database.ts';

type Tree = { [key: string]: string | Tree };

describe('textes des entretiens préventifs', () => {
  const messages = readMessages(root, 'apps/web/messages');
  const marks = { fr: 'ESTIMATION', ar: 'تقدير', en: 'ESTIMATE' };

  it.each(['fr', 'ar', 'en'] as const)('%s : ni code sans texte, ni texte sans code, et la marque « estimation »', (locale) => {
    const section = messages[locale]['Services'] as Tree;
    for (const [group, codes] of Object.entries({ state: serviceStates, gap: serviceGaps, kind: serviceCriterionKinds })) {
      expect(Object.keys(section[group] as Tree).sort(), group).toEqual([...codes].sort());
    }
    expect(section['estimate']).toBe(marks[locale]);
    // L'état se lit par une icône et un mot, jamais par la seule couleur (§31).
    for (const code of serviceStates) expect((section['state'] as Tree)[code]).toMatch(/^[▲◆●○◇] \p{L}/u);
  });
});
