// Chaque code que le module d'import peut rendre a son texte dans les trois langues des écrans.
import { batchStatuses, importKinds, recordStatuses } from '@nexttransit/database';
import { fileRefusals, issueCodes, kinds, mappingRefusals, stepRefusals } from '@nexttransit/ingestion';
import { describe, expect, it } from 'vitest';
import { readMessages } from '../tools/checks/translations.ts';
import { root } from '../tools/database.ts';

type Tree = { [key: string]: string | Tree };

describe("textes de l'import", () => {
  const messages = readMessages(root, 'apps/web/messages');
  const expected = {
    kind: [...importKinds],
    field: [...new Set(Object.values(kinds).flatMap(({ fields }) => Object.keys(fields)))],
    batchStatus: [...batchStatuses],
    recordStatus: [...recordStatuses],
    severity: ['RED', 'AMBER'],
    issue: [...issueCodes],
    refusal: [...fileRefusals, ...mappingRefusals, ...stepRefusals].map((code) => code.replace(/^import\./, '')),
  };

  it.each(['fr', 'ar', 'en'] as const)('%s : ni code sans texte, ni texte sans code', (locale) => {
    const section = messages[locale]['Import'] as Tree;
    for (const [group, codes] of Object.entries(expected)) {
      expect(Object.keys(section[group] as Tree).sort(), group).toEqual([...codes].sort());
    }
    expect(Object.keys(section).sort()).toEqual(Object.keys(expected).sort());
  });

  it('les refus rendus par le module commencent tous par « import. »', () => {
    for (const code of [...fileRefusals, ...mappingRefusals, ...stepRefusals]) expect(code).toMatch(/^import\.[a-z0-9_]+$/);
  });
});
