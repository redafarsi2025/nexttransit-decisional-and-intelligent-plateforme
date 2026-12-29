// Chaque code que les dossiers et décisions peuvent rendre ou montrer a son texte dans les trois langues.
import {
  actionEventKinds,
  actionProofKinds,
  actionStatuses,
  caseElements,
  decisionCaseStatuses,
  decisionKinds,
  decisionOptionKinds,
  decisionStrengths,
  evidenceKinds,
  evidenceReliabilities,
  followUpStages,
  outcomeResults,
} from '@nexttransit/contracts';
import { decisionRefusals } from '@nexttransit/decision';
import { assignableRoles } from '@nexttransit/domain';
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
    strength: [...decisionStrengths],
    stage: [...followUpStages],
    actionStatus: [...actionStatuses],
    actionEvent: [...actionEventKinds],
    proof: [...actionProofKinds],
    result: [...outcomeResults],
    role: [...assignableRoles],
    element: [...caseElements],
    refusal: decisionRefusals.map((code) => code.replace(/^decision\./, '')),
  };

  it.each(['fr', 'ar', 'en'] as const)('%s : ni code sans texte, ni texte sans code', (locale) => {
    const section = messages[locale]['Decision'] as Tree;
    for (const [group, codes] of Object.entries(expected)) {
      expect(Object.keys(section[group] as Tree).sort(), group).toEqual([...codes].sort());
    }
  });

  it('le parcours de décision et la réversibilité ont un texte dans les trois langues', () => {
    for (const locale of ['fr', 'ar', 'en'] as const) {
      const decision = messages[locale]['Decision'] as Tree;
      const journey = decision.journey as Tree;
      for (const key of [
        'title', 'origin', 'source', 'evidence', 'evidenceCount', 'options', 'optionsCount',
        'decision', 'awaitingDecision', 'abstention', 'choiceRecorded', 'outcome', 'outcomePending',
        'outcomesCount', 'execution', 'noExecution', 'actionsNotPlanned', 'owner', 'formerMember',
        'dueOn', 'response', 'responsePending', 'responseRecorded',
      ]) expect(journey[key], `${locale}.journey.${key}`).toBeDefined();
      const source = journey.source as Tree;
      for (const key of ['alert', 'defect', 'contract', 'evidence', 'unavailable']) {
        expect(source[key], `${locale}.journey.source.${key}`).toBeDefined();
      }
      const detail = decision.case as Tree;
      expect(detail.reversibility).toBeDefined();
      expect(detail.reversibilityUnknown).toBeDefined();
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
