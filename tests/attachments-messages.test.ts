// Chaque code que rendent les écrans des fichiers joints a son texte dans les trois langues, et aucun texte n'attend un
// code disparu. Chaque genre de fichier porte un mot différent.
import { attachmentNatures } from '@nexttransit/contracts';
import { evidenceRefusals } from '@nexttransit/evidence';
import { describe, expect, it } from 'vitest';
import { readMessages } from '../tools/checks/translations.ts';
import { root } from '../tools/database.ts';

type Tree = { [key: string]: string | Tree };
const messages = readMessages(root, 'apps/web/messages');

describe.each(['fr', 'ar', 'en'] as const)('textes des fichiers joints, %s', (locale) => {
  const { nature, refusal } = messages[locale]['Attachments'] as { nature: Tree; refusal: Tree };
  it('nomme chaque genre par un mot différent', () => {
    expect(Object.keys(nature).sort()).toEqual([...attachmentNatures].sort());
    expect(new Set(Object.values(nature)).size).toBe(attachmentNatures.length);
  });
  it('explique chaque refus', () => {
    expect(Object.keys(refusal).map((name) => `evidence.${name}`).sort()).toEqual([...evidenceRefusals].sort());
  });
});
