// Chaque code que les dossiers et décisions peuvent rendre ou montrer a son texte dans les trois langues.
import {
  caseElements,
  decisionCaseStatuses,
  decisionKinds,
  decisionOptionKinds,
  evidenceKinds,
  evidenceReliabilities,
} from '@nexttransit/contracts';
import { decisionRefusals } from '@nexttransit/decision';
import { describe, expect, it } from 'vitest';
import { readMessages } from '../tools/checks/translations.ts';
import { root } from '../tools/database.ts';

type Tree = { [key: string]: string | Tree };

describe('textes des dossiers et décisions', () => {
  const messages = readMessages(root, 'apps/web/messages');
  const expected = {
    status: [...decisionCaseStatuses],
    kind: [...decisionKinds],
    evidenceKind: [...evidenceKinds],
    optionKind: [...decisionOptionKinds],
    reliability: [...evidenceReliabilities],
    element: [...caseElements],
    refusal: decisionRefusals.map((code) => code.replace(/^decision\./, '')),
  };

  it.each(['fr', 'ar', 'en'] as const)('%s : ni code sans texte, ni texte sans code', (locale) => {
    const section = messages[locale]['Decision'] as Tree;
    for (const [group, codes] of Object.entries(expected)) {
      expect(Object.keys(section[group] as Tree).sort(), group).toEqual([...codes].sort());
    }
  });

  it('les refus rendus par le module commencent tous par « decision. »', () => {
    for (const code of decisionRefusals) expect(code).toMatch(/^decision\.[a-z0-9_]+$/);
  });

  it("le repère de revue garde sa marque d'hypothèse dans chaque langue", () => {
    const marks = { fr: 'HYPOTHÈSE', ar: 'فرضية', en: 'HYPOTHESIS' };
    for (const locale of ['fr', 'ar', 'en'] as const) {
      expect(((messages[locale]['Decision'] as Tree)['case'] as Tree)['reviewHint']).toContain(marks[locale]);
    }
  });
});
