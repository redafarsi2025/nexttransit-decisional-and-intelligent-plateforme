// Chaque code que le registre des actifs peut rendre ou montrer a son texte dans les trois langues des écrans.
import { assetRefusals } from '@nexttransit/assets';
import {
  assetLifecycles,
  identifierKinds,
  meterKinds,
  quarantineReasons,
  readingQualities,
} from '@nexttransit/database';
import { describe, expect, it } from 'vitest';
import { readMessages } from '../tools/checks/translations.ts';
import { root } from '../tools/database.ts';

type Tree = { [key: string]: string | Tree };

describe('textes du registre des actifs', () => {
  const messages = readMessages(root, 'apps/web/messages');
  const expected = {
    lifecycle: [...assetLifecycles],
    meterKind: [...meterKinds],
    // Unités posées par la base selon le type de compteur (assets.asset_meter.unit_code).
    unit: ['KM', 'H', 'CYCLE'],
    identifierKind: [...identifierKinds],
    quality: [...readingQualities],
    quarantineReason: [...quarantineReasons],
    // Un relevé manquant se nomme `reading.KM` : sous next-intl, c'est la clé `KM` du groupe `reading`.
    missing: ['make', 'model', 'modelYear', 'commissionedOn', ...identifierKinds, 'reading'],
    refusal: assetRefusals.map((code) => code.replace(/^assets\./, '')),
  };

  it.each(['fr', 'ar', 'en'] as const)('%s : ni code sans texte, ni texte sans code', (locale) => {
    const section = messages[locale]['Assets'] as Tree;
    for (const [group, codes] of Object.entries(expected)) {
      expect(Object.keys(section[group] as Tree).sort(), group).toEqual([...codes].sort());
    }
    expect(Object.keys(section).sort()).toEqual(Object.keys(expected).sort());
    const readings = (section['missing'] as Tree)['reading'] as Tree;
    expect(Object.keys(readings).sort()).toEqual([...meterKinds].sort());
  });

  it('les refus rendus par le module commencent tous par « assets. »', () => {
    for (const code of assetRefusals) expect(code).toMatch(/^assets\.[a-z0-9_]+$/);
  });
});
