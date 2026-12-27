// Chaque jugement, chaque liste et chaque raison de refaire une mesure a son texte dans les trois langues, avec une icône et
// un mot ; les bornes et les unités ne s'écrivent pas dans une traduction.
import { inspectionVerdicts, measurementWatches, redoReasons } from '@nexttransit/contracts';
import { describe, expect, it } from 'vitest';
import { readMessages } from '../tools/checks/translations.ts';
import { root } from '../tools/database.ts';

type Tree = { [key: string]: string | Tree };

describe('textes des inspections mesurées', () => {
  const messages = readMessages(root, 'apps/web/messages');

  it.each(['fr', 'ar', 'en'] as const)('%s : ni code sans texte, ni texte sans code', (locale) => {
    const section = messages[locale]['Inspections'] as Tree;
    for (const [group, codes] of Object.entries({ verdict: inspectionVerdicts, watch: measurementWatches, redo: redoReasons })) {
      const texts = section[group] as Tree;
      expect(Object.keys(texts).sort(), group).toEqual([...codes].sort());
      // L'état se lit par une icône et un mot, jamais par la seule couleur (§31).
      for (const code of codes) expect(texts[code]).toMatch(/^[▲◆●○◇] \p{L}/u);
    }
  });
});
