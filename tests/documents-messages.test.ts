// Chaque code que rendent les écrans des documents et des affectations a son texte dans les trois langues, et aucun
// texte n'attend un code disparu. Expiré, bientôt et absent se lisent différemment.
import { documentNatures, documentStates, holderKinds, personKinds } from '@nexttransit/contracts';
import { describe, expect, it } from 'vitest';
import { readMessages } from '../tools/checks/translations.ts';
import { root } from '../tools/database.ts';

type Tree = { [key: string]: string | Tree };
const messages = readMessages(root, 'apps/web/messages');
const keysOf = (tree: Tree, ...path: string[]) => Object.keys(path.reduce((at, one) => at[one] as Tree, tree)).sort();

describe.each(['fr', 'ar', 'en'] as const)('textes des documents et des affectations, %s', (locale) => {
  const documents = messages[locale]['Documents'] as Tree;
  const custody = messages[locale]['Custody'] as Tree;
  it('nomme chaque code', () => {
    expect(keysOf(documents, 'nature')).toEqual([...documentNatures].sort());
    expect(keysOf(documents, 'state')).toEqual([...documentStates].sort());
    expect(keysOf(documents, 'stateHint')).toEqual([...documentStates].sort());
    expect(keysOf(custody, 'holderKind')).toEqual([...holderKinds].sort());
    expect(keysOf(custody, 'people', 'kind')).toEqual([...personKinds].sort());
  });
  it('donne un mot différent à chaque état', () => {
    expect(new Set(Object.values(documents['state'] as Tree)).size).toBe(documentStates.length);
  });
});
