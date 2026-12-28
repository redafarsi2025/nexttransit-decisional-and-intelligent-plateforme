// §33.2 : chaque règle CAE du catalogue a ses cas de référence, et le calcul rend ce qu'ils attendent. Une règle ajoutée
// sans eux, ou passée à une autre version sans les revoir, fait échouer ce contrôle.
import {
  caeRuleVersions,
  classMedian,
  documentCover,
  judgeCost,
  judgeDocument,
  judgeMeter,
  judgeRepeat,
  judgeService,
  judgeStop,
  serviceDue,
  type RuleResult,
} from '@nexttransit/calculation-engine';
import { ruleCodes } from '@nexttransit/contracts';
import { describe, expect, it } from 'vitest';
import { caeCases, type CaseKind, type CostCase, type DocumentInput } from './fixtures/cae-cases.ts';

type CaeCode = keyof typeof caeCases;
const codes = Object.keys(caeCases) as CaeCode[];
const kinds: CaseKind[] = ['PASS', 'FAIL', 'REVIEW_REQUIRED', 'INSUFFICIENT_DATA', 'LIMIT'];

const judges: { [Code in CaeCode]: (input: (typeof caeCases)[Code]['cases'][number]['input']) => RuleResult } = {
  'CAE-01': (input) => judgeService(serviceDue(input)).result,
  'CAE-02': ({ group, minimumGroup, ...input }: CostCase) => judgeCost({ ...input, median: classMedian(group, minimumGroup) }),
  'CAE-03': judgeRepeat,
  'CAE-04': (input) => judgeStop(input).result,
  'CAE-05': (input: DocumentInput) => judgeDocument(documentCover(input), input.documents).result,
  'CAE-06': (input) => judgeMeter(input).result,
};

describe('cas de référence des règles CAE', () => {
  it('chaque règle CAE du catalogue a les cinq sortes de cas, à sa version', () => {
    expect(codes).toEqual(ruleCodes.filter((code) => code.startsWith('CAE-')));
    for (const code of codes) {
      const { version, cases } = caeCases[code];
      expect(version, code).toBe(caeRuleVersions[code]);
      expect(new Set(cases.map(({ kind }) => kind)), code).toEqual(new Set(kinds));
      // Le résultat d'un cas qui n'est pas une limite est celui de sa sorte.
      for (const { kind, expected, why } of cases) if (kind !== 'LIMIT') expect(expected, why).toBe(kind);
    }
  });

  for (const code of codes) {
    it.each([...caeCases[code].cases])(`${code} $kind : $why`, ({ input, expected }) => {
      expect((judges[code] as (given: unknown) => RuleResult)(input)).toBe(expected);
    });
  }

  it('CAE-02 rend la médiane exacte, même entre deux montants', () => {
    const of = (group: string[]) => classMedian(group, 3)?.value;
    expect(of(['3', '1', '2.5'])).toBe('2.5');
    expect(of(['1', '2', '2.000001', '9'])).toBe('2');
    expect(of(['1', '2', '2.5', '99999999999999.99'])).toBe('2.25');
  });

  it('CAE-01 et CAE-05 : passer au-delà de la tolérance, ou expirer, est une étape de plus', () => {
    const stages = (['SOON', 'DUE', 'OVERDUE'] as const).map((state) => judgeService({ state, likelyReached: false }).stage);
    expect(stages).toEqual([1, 1, 2]);
    expect((['EXPIRING', 'EXPIRED'] as const).map((state) => judgeDocument({ state, documentId: null }, []).stage)).toEqual([1, 2]);
  });
});
