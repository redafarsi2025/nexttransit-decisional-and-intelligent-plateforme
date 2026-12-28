// Chaque code du registre des indicateurs a son texte dans les trois langues, et aucun texte n'attend un code disparu.
// La formule de chaque version enregistrée en base est vérifiée par tests/isolation/indicators.test.ts.
import {
  countedReasons,
  excludedReasons,
  indicatorCodes,
  indicatorDirections,
  indicatorDomains,
  indicatorGaps,
  indicatorMeters,
  indicatorMissing,
  indicatorNatures,
  indicatorRecords,
  indicatorStewards,
} from '@nexttransit/contracts';
import { kpiRefusals } from '@nexttransit/kpi';
import { describe, expect, it } from 'vitest';
import { readMessages } from '../tools/checks/translations.ts';
import { root } from '../tools/database.ts';

type Tree = { [key: string]: string | Tree };

const expected: Record<string, readonly string[]> = {
  name: indicatorCodes,
  meaning: indicatorCodes,
  domain: indicatorDomains,
  steward: indicatorStewards,
  direction: indicatorDirections,
  nature: indicatorNatures,
  aggregation: ['SUM', 'RATIO'],
  missing: indicatorMissing,
  gap: indicatorGaps,
  record: indicatorRecords,
  reason: [...new Set([...countedReasons, ...excludedReasons])],
  perUse: indicatorMeters,
  use: indicatorMeters,
  litresPerUse: indicatorMeters,
  refusal: kpiRefusals.map((rule) => rule.replace('kpi.', '')),
};

describe('textes des indicateurs', () => {
  const messages = readMessages(root, 'apps/web/messages');
  const marks = { fr: ['ESTIMATION', 'HYPOTHÈSE'], ar: ['تقدير', 'فرضية'], en: ['ESTIMATE', 'HYPOTHESIS'] };

  it.each(['fr', 'ar', 'en'] as const)('%s : ni code sans texte, ni texte sans code, et les marques', (locale) => {
    const section = messages[locale]['Indicators'] as Tree;
    for (const [part, codes] of Object.entries(expected)) {
      expect(Object.keys(section[part] as Tree).sort(), part).toEqual([...codes].sort());
    }
    const [estimate, hypothesis] = marks[locale];
    expect((section['nature'] as Tree)['ESTIMATED']).toBe(estimate);
    const assumptions = section['assumption'] as Record<string, string>;
    expect(Object.keys(assumptions)).toEqual(['O-03', 'SD-18']);
    for (const [code, text] of Object.entries(assumptions)) expect(text).toMatch(new RegExp(`^${String(hypothesis)}.*${code}`));
  });

  it.each(['fr', 'ar', 'en'] as const)('%s : deux indicateurs n’ont jamais le même nom', (locale) => {
    const { name } = messages[locale]['Indicators'] as { name: Record<string, string> };
    expect(new Set(Object.values(name)).size).toBe(indicatorCodes.length);
  });
});
