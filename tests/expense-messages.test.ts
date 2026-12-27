// Chaque nature de dépense et chaque avertissement gardé avec une dépense a son texte dans les trois langues.
import { expenseNatures as contractNatures, registryIssueCodes } from '@nexttransit/contracts';
import { expenseNatures } from '@nexttransit/database';
import { describe, expect, it } from 'vitest';
import { readMessages } from '../tools/checks/translations.ts';
import { root } from '../tools/database.ts';

type Tree = { [key: string]: string | Tree };

/** Les avertissements qu'une dépense peut garder (modules/assets/src/expense-review.ts). */
const kept = [
  ...registryIssueCodes.filter((code) => code.startsWith('EXPENSE_') || code === 'LITRE_PRICE_UNUSUAL' || code === 'FUEL_OVER_TANK'),
  'UNKNOWN_CONTRACT',
  'METER_DECREASE',
  'METER_JUMP',
];

describe('textes des dépenses', () => {
  const messages = readMessages(root, 'apps/web/messages');

  it('le contrat et la base ont les mêmes natures', () => {
    expect([...contractNatures]).toEqual([...expenseNatures]);
  });

  it.each(['fr', 'ar', 'en'] as const)('%s : ni code sans texte, ni texte sans code', (locale) => {
    const { nature, list } = messages[locale]['Expenses'] as { nature: Tree; list: { issue: Tree } };
    expect(Object.keys(nature).sort()).toEqual([...expenseNatures].sort());
    // OTHER : le texte d'un code que cet écran ne connaît pas encore.
    expect(Object.keys(list.issue).sort()).toEqual([...kept, 'OTHER'].sort());
  });

  it.each(['fr', 'ar', 'en'] as const)('%s : deux postes proposés n’ont jamais le même nom', (locale) => {
    const { nature } = messages[locale]['Expenses'] as { nature: Record<string, string> };
    expect(new Set(Object.values(nature)).size).toBe(expenseNatures.length);
  });
});
