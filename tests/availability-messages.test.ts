// Chaque état que la disponibilité peut montrer a son texte dans les trois langues, et l'hypothèse garde sa marque.
import { availabilityStates } from '@nexttransit/contracts';
import { describe, expect, it } from 'vitest';
import { readMessages } from '../tools/checks/translations.ts';
import { root } from '../tools/database.ts';

type Tree = { [key: string]: string | Tree };

describe('textes de la disponibilité', () => {
  const messages = readMessages(root, 'apps/web/messages');
  const marks = { fr: 'HYPOTHÈSE', ar: 'فرضية', en: 'HYPOTHESIS' };

  it.each(['fr', 'ar', 'en'] as const)('%s : un texte par état, et la marque HYPOTHÈSE (O-03)', (locale) => {
    const section = messages[locale]['Availability'] as Tree;
    expect(Object.keys(section['states'] as Tree).sort()).toEqual([...availabilityStates, 'UNKNOWN', 'RETIRED', 'MOVED'].sort());
    expect(section['hypothesis']).toBe(marks[locale]);
    expect(section['hypothesisHint']).toMatch(new RegExp(`^${marks[locale]}.*O-03`));
  });
});
