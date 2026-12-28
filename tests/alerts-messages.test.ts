// Chaque code des alertes, des règles et des faits a son texte dans les trois langues, et aucun texte n'attend un code
// disparu. Les causes et les actions proposées par « Décider » existent pour chaque règle que l'écran connaît.
import {
  alertDomains,
  alertEventKinds,
  alertLinkReasons,
  alertOutcomes,
  alertRecords,
  alertSeverities,
  alertStatuses,
  alertVerdicts,
  ruleCodes,
  ruleDoubts,
  ruleFacts,
  ruleParameterCodes,
} from '@nexttransit/contracts';
import { describe, expect, it } from 'vitest';
import { readMessages } from '../tools/checks/translations.ts';
import { root } from '../tools/database.ts';

type Tree = { [key: string]: string | Tree };

const expected: Record<string, readonly string[]> = {
  domain: alertDomains,
  severity: alertSeverities,
  status: alertStatuses,
  verdict: alertVerdicts,
  outcome: alertOutcomes,
  event: alertEventKinds,
  link: alertLinkReasons,
  record: alertRecords,
  rule: ruleCodes,
  doubt: ruleDoubts,
  facts: ruleFacts.options.map(({ shape }) => shape.kind.value),
};
/** Les causes par règle, comme dans apps/web/src/components/fleet/alert-detail.tsx ; « other » n'en connaît aucune. */
const prefilled: Record<string, readonly string[]> = {
  'KP-TGT-01': ['a', 'b', 'c', 'd'],
  'CN-END-01': ['a', 'b', 'c'],
  'CX-STP-01': ['a', 'b', 'c', 'd'],
  'CX-FUL-01': ['a', 'b', 'c', 'd'],
  'CX-WKO-01': ['a', 'b', 'c'],
  'CX-DEC-01': ['a', 'b', 'c'],
  'P0-INS-02': ['a', 'b', 'c'],
  'P0-INS-03': ['a', 'b', 'c'],
  'P0-INS-04': ['a', 'b', 'c'],
  'P0-FUL-01': ['a', 'b', 'c', 'd'],
  'P0-FUL-02': ['a', 'b', 'c'],
  'CAE-01': ['a', 'b', 'c', 'd'],
  'CAE-02': ['a', 'b', 'c', 'd'],
  'CAE-03': ['a', 'b', 'c', 'd'],
  'CAE-04': ['a', 'b', 'c', 'd'],
  'CAE-05': ['a', 'b', 'c', 'd'],
  'CAE-06': ['a', 'b', 'c'],
};
const option = { summary: expect.any(String) as string, consequences: expect.any(String) as string };

describe('textes des alertes', () => {
  const messages = readMessages(root, 'apps/web/messages');

  it.each(['fr', 'ar', 'en'] as const)('%s : ni code sans texte, ni texte sans code', (locale) => {
    const section = messages[locale]['Alerts'] as Tree;
    for (const [part, codes] of Object.entries(expected)) {
      expect(Object.keys(section[part] as Tree).sort(), part).toEqual([...codes].sort());
    }
    for (const one of Object.values(section['rule'] as Tree)) expect(Object.keys(one)).toEqual(['name', 'meaning']);
    const { parameter } = section['rules'] as { parameter: Tree };
    expect(Object.keys(parameter).sort()).toEqual([...ruleParameterCodes].sort());
    for (const one of Object.values(parameter)) expect(Object.keys(one)).toEqual(['label', 'hint']);
  });

  it.each(['fr', 'ar', 'en'] as const)('%s : « Décider » propose une question, des causes et des actions complètes', (locale) => {
    const { prefill } = messages[locale]['Alerts'] as { prefill: Tree };
    expect(Object.keys(prefill).sort()).toEqual([...Object.keys(prefilled), 'other'].sort());
    for (const [rule, causes] of Object.entries(prefilled)) {
      expect(prefill[rule]).toEqual({
        question: expect.stringContaining('{subject}') as string,
        cause: Object.fromEntries(causes.map((one) => [one, expect.any(String)])),
        INSPECT: option,
        ACT: option,
        DO_NOTHING: option,
      });
    }
    expect(prefill['other']).toEqual({ question: expect.stringContaining('{subject}') as string, INSPECT: option, DO_NOTHING: option });
  });

  it("un texte de règle n'accuse personne et ne promet aucune prédiction", () => {
    const text = JSON.stringify([(messages.fr['Alerts'] as Tree)['rule'], (messages.fr['Alerts'] as Tree)['prefill']]).toLowerCase();
    expect(text).not.toMatch(/fraude|\bvol\b|coupable|prédi|prévoi/);
  });
});
