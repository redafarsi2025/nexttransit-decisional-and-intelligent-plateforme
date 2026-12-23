// Chaque étape d'un arrêt a son nom et son explication dans les trois langues, et un coût estimé garde sa marque.
import { downtimeSteps } from '@nexttransit/contracts';
import { describe, expect, it } from 'vitest';
import { readMessages } from '../tools/checks/translations.ts';
import { root } from '../tools/database.ts';

type Tree = { [key: string]: string | Tree };

describe("textes des jours d'arrêt", () => {
  const messages = readMessages(root, 'apps/web/messages');
  const marks = { fr: ['ESTIMATION', 'HYPOTHÈSE'], ar: ['تقدير', 'فرضية'], en: ['ESTIMATE', 'HYPOTHESIS'] };

  it.each(['fr', 'ar', 'en'] as const)('%s : un nom et une explication par étape, et les marques « estimation » et « hypothèse »', (locale) => {
    const section = messages[locale]['Downtime'] as Tree;
    for (const part of ['stepName', 'stepHint']) expect(Object.keys(section[part] as Tree)).toEqual([...downtimeSteps]);
    const [estimate, hypothesis] = marks[locale];
    expect(section['estimate']).toBe(estimate);
    expect(section['hypothesisHint']).toMatch(new RegExp(`^${String(hypothesis)}.*O-03`));
  });
});
