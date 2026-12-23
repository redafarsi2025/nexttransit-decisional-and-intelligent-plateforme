// Chaque code que les fiches de tiers et de contrats peuvent rendre ou montrer a son texte dans les trois langues.
import { commercialRefusals } from '@nexttransit/commercial';
import { contractKinds, legalNatures, partySides } from '@nexttransit/contracts';
import { describe, expect, it } from 'vitest';
import { readMessages } from '../tools/checks/translations.ts';
import { root } from '../tools/database.ts';

type Tree = { [key: string]: string | Tree };

describe('textes des clients, fournisseurs, contrats et chantiers', () => {
  const messages = readMessages(root, 'apps/web/messages');
  const expected = {
    kind: [...contractKinds],
    side: [...partySides],
    legalNature: [...legalNatures, 'UNSAID'],
    refusal: commercialRefusals.map((code) => code.replace(/^commercial\./, '')),
  };

  it.each(['fr', 'ar', 'en'] as const)('%s : ni code sans texte, ni texte sans code', (locale) => {
    const section = messages[locale]['Contracts'] as Tree;
    for (const [group, codes] of Object.entries(expected)) {
      expect(Object.keys(section[group] as Tree).sort(), group).toEqual([...codes].sort());
    }
  });

  it('les refus rendus par le module commencent tous par « commercial. »', () => {
    for (const code of commercialRefusals) expect(code).toMatch(/^commercial\.[a-z0-9_]+$/);
  });
});
