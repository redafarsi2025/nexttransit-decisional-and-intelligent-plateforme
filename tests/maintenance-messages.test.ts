// Chaque code que les anomalies, immobilisations et ordres de travail peuvent rendre ou montrer a son texte dans les
// trois langues.
import {
  causalConfidences,
  closureElements,
  defectSeverities,
  defectStatuses,
  downtimeCauses,
  workOrderKinds,
  workOrderMoves,
  workOrderStatuses,
} from '@nexttransit/contracts';
import { maintenanceRefusals } from '@nexttransit/maintenance';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readMessages } from '../tools/checks/translations.ts';
import { root } from '../tools/database.ts';

type Tree = { [key: string]: string | Tree };

describe('textes des anomalies et immobilisations', () => {
  const messages = readMessages(root, 'apps/web/messages');
  const expected = {
    severity: [...defectSeverities],
    status: [...defectStatuses],
    cause: [...downtimeCauses],
    woStatus: [...workOrderStatuses],
    woKind: [...workOrderKinds],
    move: [...workOrderMoves],
    confidence: [...causalConfidences],
    element: [...closureElements],
    refusal: maintenanceRefusals.map((code) => code.replace(/^maintenance\./, '')),
  };

  it.each(['fr', 'ar', 'en'] as const)('%s : ni code sans texte, ni texte sans code', (locale) => {
    const section = messages[locale]['Maintenance'] as Tree;
    for (const [group, codes] of Object.entries(expected)) {
      expect(Object.keys(section[group] as Tree).sort(), group).toEqual([...codes].sort());
    }
  });

  it('une gravité se lit par une icône et un mot, dans chaque langue (§31)', () => {
    for (const locale of ['fr', 'ar', 'en'] as const) {
      const severity = (messages[locale]['Maintenance'] as Tree)['severity'] as Tree;
      for (const code of defectSeverities) expect(severity[code]).toMatch(/^[●▲◆○] \p{L}/u);
    }
  });

  it('les refus rendus par le module commencent tous par « maintenance. »', () => {
    for (const code of maintenanceRefusals) expect(code).toMatch(/^maintenance\.[a-z0-9_]+$/);
  });

  it("le cadre du site envoie au navigateur chaque catalogue qu'un écran du parc lit", () => {
    // Sans lui, l'écran affiche « Texte indisponible » partout : le premier essai de la 2.3 l'a montré.
    const folder = join(root, 'apps/web/src/components/fleet');
    const used = new Set<string>();
    for (const file of readdirSync(folder)) {
      const source = readFileSync(join(folder, file), 'utf8');
      for (const [, name] of source.matchAll(/use(?:Translations|Dynamic)\('([A-Za-z]+)/g)) used.add(name ?? '');
    }
    const shell = readFileSync(join(root, 'apps/web/src/components/app-shell.tsx'), 'utf8');
    const sent = /messages=\{\{([^}]*)/.exec(shell)?.[1] ?? '';
    expect(used.has('Maintenance')).toBe(true);
    for (const name of used) expect(sent, name).toMatch(new RegExp(`\\b${name}\\b`));
  });
});
