// Chaque code que rendent les écrans du carburant a son texte dans les trois langues, et aucun texte n'attend un code
// disparu. Aucun texte n'accuse : un écart est un fait à vérifier.
import { unusedFullTankReasons } from '@nexttransit/contracts';
import { describe, expect, it } from 'vitest';
import { readMessages } from '../tools/checks/translations.ts';
import { root } from '../tools/database.ts';

type Tree = { [key: string]: string | Tree };
const messages = readMessages(root, 'apps/web/messages');
const textsOf = (tree: Tree): string[] => Object.values(tree).flatMap((one) => (typeof one === 'string' ? [one] : textsOf(one)));

describe.each(['fr', 'ar', 'en'] as const)('textes du carburant, %s', (locale) => {
  const fuel = messages[locale]['Fuel'] as Tree;
  it('dit pourquoi un plein complet ne sert pas', () => {
    expect(Object.keys((fuel['unused'] as Tree)['reason'] as Tree).sort()).toEqual([...unusedFullTankReasons].sort());
  });
  it('n’accuse personne', () => {
    for (const text of textsOf(fuel)) expect(text).not.toMatch(/\bvols?\b|siphon|frau|theft|steal|stolen|سرقة|احتيال|coupable|guilty|chauffeur|conducteur|driver|سائق/i);
  });
});
