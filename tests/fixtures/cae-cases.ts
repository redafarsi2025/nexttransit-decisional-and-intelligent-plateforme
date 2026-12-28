// Cas de référence des six règles CAE (§33.2 du document maître) : au moins cinq par règle, versionnés, avec leur
// justification. Données fictives. Un cas ne se corrige pas pour faire passer un calcul : une règle qui change de résultat
// change de version, et ses cas avec elle.
import type { CostInput, CoverDocument, MeterInput, RepeatInput, RuleResult, ServiceDueInput, StopInput } from '@nexttransit/calculation-engine';

export type CaseKind = 'PASS' | 'FAIL' | 'REVIEW_REQUIRED' | 'INSUFFICIENT_DATA' | 'LIMIT';
interface Case<Input> {
  kind: CaseKind;
  input: Input;
  expected: RuleResult;
  why: string;
}
interface CaseSet<Input> {
  version: number;
  cases: readonly Case<Input>[];
}
export interface DocumentInput {
  today: string;
  noticeDays: number | null;
  documents: readonly CoverDocument[];
}

/** Les dépenses de la classe, dont la règle tire la médiane. */
export type CostCase = Omit<CostInput, 'median'> & { group: readonly string[]; minimumGroup: number };

const today = '2026-12-01';
/** Vidange tous les 10 000 km, préavis 1 000 km, tolérance 500 km ; faite le 1er juin à 100 000 km. */
const oil = { kind: 'KM', interval: '10000', notice: '1000', tolerance: '500' } as const;
const service = (last: string | null, on = today): ServiceDueInput => ({
  today,
  criteria: [oil],
  baseline: { doneOn: '2026-06-01', meters: { KM: { on: '2026-06-01', value: '100000' } } },
  meters: last === null ? {} : { KM: { last: { on, value: last }, since: null } },
});

const document = (id: string, from: string | null, to: string | null): CoverDocument => ({ id, from, to, withoutExpiry: false });
const insurance = (documents: readonly CoverDocument[]): DocumentInput => ({ today, noticeDays: 30, documents });

const cost = (amount: string | null, more: Partial<CostCase> = {}): CostCase => ({
  amount,
  group: ['100000', '120000', '140000', ...(amount === null ? [] : [amount])],
  without: 0,
  multiple: '2',
  minimumGroup: 3,
  ...more,
});
const stop = (more: Partial<StopInput>): StopInput => ({ days: 3, planned: false, hasOrder: true, stoppedDays: 10, withoutOrderDays: 2, ...more });
const repeat = (more: Partial<RepeatInput>): RepeatInput => ({ found: 0, declared: 0, unnamed: 0, count: 3, ...more });

export const caeCases: {
  'CAE-01': CaseSet<ServiceDueInput>;
  'CAE-02': CaseSet<CostCase>;
  'CAE-03': CaseSet<RepeatInput>;
  'CAE-04': CaseSet<StopInput>;
  'CAE-05': CaseSet<DocumentInput>;
  'CAE-06': CaseSet<MeterInput>;
} = {
  'CAE-01': {
    version: 1,
    cases: [
      { kind: 'PASS', input: service('105000'), expected: 'PASS', why: 'Il reste 5 000 km, plus que le préavis de 1 000 km.' },
      { kind: 'FAIL', input: service('110600'), expected: 'FAIL', why: '600 km après l’échéance, au-delà de la tolérance de 500 km.' },
      {
        kind: 'REVIEW_REQUIRED',
        input: service('108000', '2026-10-01'),
        expected: 'REVIEW_REQUIRED',
        why: 'Il restait 2 000 km il y a deux mois ; à l’usage moyen, l’échéance est sans doute passée, mais aucun relevé ne le prouve.',
      },
      { kind: 'INSUFFICIENT_DATA', input: { ...service('110600'), baseline: null }, expected: 'INSUFFICIENT_DATA', why: 'Le dernier entretien n’est pas connu.' },
      { kind: 'INSUFFICIENT_DATA', input: service(null), expected: 'INSUFFICIENT_DATA', why: 'Aucun relevé depuis le dernier entretien : le compteur n’est pas resté à 100 000.' },
      { kind: 'LIMIT', input: service('109000'), expected: 'FAIL', why: 'Il reste exactement le préavis : l’entretien est bientôt dû.' },
    ],
  },
  'CAE-02': {
    version: 1,
    cases: [
      { kind: 'PASS', input: cost('150000'), expected: 'PASS', why: 'Médiane de 130 000 ; 150 000 est loin du double.' },
      { kind: 'FAIL', input: cost('300000'), expected: 'FAIL', why: 'Médiane de 130 000 ; 300 000 dépasse le double, 260 000.' },
      { kind: 'REVIEW_REQUIRED', input: cost('300000', { without: 2 }), expected: 'REVIEW_REQUIRED', why: 'Deux équipements de la classe n’ont aucune dépense : la médiane est peut-être fausse.' },
      { kind: 'INSUFFICIENT_DATA', input: cost('300000', { minimumGroup: 5 }), expected: 'INSUFFICIENT_DATA', why: 'Quatre équipements pour un effectif minimal de cinq.' },
      { kind: 'INSUFFICIENT_DATA', input: cost('300000', { group: ['0', '0', '0', '300000'] }), expected: 'INSUFFICIENT_DATA', why: 'Médiane nulle : aucun multiple n’a de sens.' },
      { kind: 'INSUFFICIENT_DATA', input: cost(null), expected: 'INSUFFICIENT_DATA', why: 'Aucune dépense enregistrée : ce n’est pas un coût nul.' },
      { kind: 'LIMIT', input: cost('260000.00', { group: ['100000', '120000', '140000', '260000'] }), expected: 'PASS', why: 'Exactement le double de la médiane : la règle dit « au-delà ».' },
    ],
  },
  'CAE-03': {
    version: 1,
    cases: [
      { kind: 'PASS', input: repeat({ found: 1 }), expected: 'PASS', why: 'Une réparation des freins dans la fenêtre, pour trois.' },
      { kind: 'FAIL', input: repeat({ found: 4 }), expected: 'FAIL', why: 'Quatre réparations du même système, pour trois.' },
      { kind: 'REVIEW_REQUIRED', input: repeat({ found: 2, declared: 1 }), expected: 'REVIEW_REQUIRED', why: 'La troisième ne tient que par le système dit au signalement, sans constat de l’atelier.' },
      { kind: 'INSUFFICIENT_DATA', input: repeat({ found: 2, unnamed: 1 }), expected: 'INSUFFICIENT_DATA', why: 'Une réparation sans système nommé pourrait être la troisième.' },
      { kind: 'LIMIT', input: repeat({ found: 3 }), expected: 'FAIL', why: 'Exactement le nombre du client : il est atteint.' },
    ],
  },
  'CAE-04': {
    version: 1,
    cases: [
      { kind: 'PASS', input: stop({ days: 3 }), expected: 'PASS', why: 'Trois jours d’arrêt pour dix, avec un ordre.' },
      { kind: 'FAIL', input: stop({ days: 3, hasOrder: false }), expected: 'FAIL', why: 'En panne depuis trois jours sans ordre de travail, pour deux.' },
      { kind: 'REVIEW_REQUIRED', input: stop({ days: 12, planned: true }), expected: 'REVIEW_REQUIRED', why: 'Arrêt planifié, douze jours après sa fin prévue : HYPOTHÈSE O-03.' },
      { kind: 'INSUFFICIENT_DATA', input: stop({ days: 40, stoppedDays: null, withoutOrderDays: null }), expected: 'INSUFFICIENT_DATA', why: 'Le client n’a donné aucune durée.' },
      { kind: 'LIMIT', input: stop({ days: 10 }), expected: 'FAIL', why: 'Exactement dix jours : la durée est atteinte.' },
      { kind: 'PASS', input: stop({ days: 9, stoppedDays: 10, hasOrder: false, withoutOrderDays: null }), expected: 'PASS', why: 'Le client ne juge pas l’absence d’ordre.' },
    ],
  },
  'CAE-05': {
    version: 1,
    cases: [
      { kind: 'PASS', input: insurance([document('a', '2026-06-01', '2027-05-31')]), expected: 'PASS', why: 'Valable encore six mois, pour un préavis de trente jours.' },
      { kind: 'FAIL', input: insurance([document('a', '2025-12-01', '2026-11-30')]), expected: 'FAIL', why: 'Expiré hier, sans renouvellement écrit.' },
      {
        kind: 'REVIEW_REQUIRED',
        input: insurance([document('a', '2025-12-10', '2026-12-09'), document('b', '2026-11-28', null)]),
        expected: 'REVIEW_REQUIRED',
        why: 'Un document plus récent est écrit sans sa date de fin : c’est peut-être le renouvellement.',
      },
      { kind: 'INSUFFICIENT_DATA', input: insurance([document('a', '2026-01-01', null)]), expected: 'INSUFFICIENT_DATA', why: 'La date de fin n’est pas connue.' },
      { kind: 'LIMIT', input: insurance([document('a', '2026-01-01', '2026-12-31')]), expected: 'FAIL', why: 'Exactement trente jours avant la fin : le préavis commence.' },
      { kind: 'LIMIT', input: { ...insurance([document('a', '2025-12-01', today)]), noticeDays: null }, expected: 'PASS', why: 'Le dernier jour est encore couvert, et le client n’a donné aucun préavis.' },
    ],
  },
  'CAE-06': {
    version: 1,
    cases: [
      { kind: 'PASS', input: { quarantined: [{ at: '2026-11-01T08:00:00.000Z', reason: 'JUMP' }], lastValidAt: '2026-11-02T08:00:00.000Z' }, expected: 'PASS', why: 'Un relevé valide plus récent a déjà répondu.' },
      { kind: 'FAIL', input: { quarantined: [{ at: '2026-11-03T08:00:00.000Z', reason: 'JUMP' }], lastValidAt: '2026-11-02T08:00:00.000Z' }, expected: 'FAIL', why: 'Le dernier relevé dépasse le maximum quotidien de la classe.' },
      { kind: 'REVIEW_REQUIRED', input: { quarantined: [{ at: '2026-11-03T08:00:00.000Z', reason: 'DECREASE' }], lastValidAt: '2026-11-02T08:00:00.000Z' }, expected: 'REVIEW_REQUIRED', why: 'Le compteur repart de plus bas : il a peut-être été remplacé.' },
      { kind: 'INSUFFICIENT_DATA', input: { quarantined: [], lastValidAt: null }, expected: 'INSUFFICIENT_DATA', why: 'Aucun relevé : rien ne dit que le compteur est juste.' },
      { kind: 'LIMIT', input: { quarantined: [{ at: '2026-11-02T08:00:00.000Z', reason: 'JUMP' }], lastValidAt: '2026-11-02T08:00:00.000Z' }, expected: 'FAIL', why: 'Au même instant, le relevé valide n’est pas plus récent.' },
    ],
  },
};
