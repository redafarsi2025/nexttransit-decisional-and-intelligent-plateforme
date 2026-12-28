// Les six règles CAE (annexe H du document maître) : le jugement seul, sans base ni horloge. Chaque règle reçoit des faits
// et les limites du client, jamais une valeur par défaut. Chacune a ses cas de référence dans tests/fixtures/cae-cases.ts.
import { sumExact } from './exact.js';
import type { Cover, CoverDocument } from './document-cover.js';
import type { ServiceState } from './service-due.js';

/** Rien à signaler ; signalé ; signalé avec un doute écrit ; rien n'est conclu. */
export type RuleResult = 'PASS' | 'FAIL' | 'REVIEW_REQUIRED' | 'INSUFFICIENT_DATA';

/** Change à chaque modification qui peut changer un résultat ; la même version est en base (decision.rule_version). */
export const caeRuleVersions = { 'CAE-01': 1, 'CAE-02': 1, 'CAE-03': 1, 'CAE-04': 1, 'CAE-05': 1, 'CAE-06': 1 } as const;

/** Un fait signalé, avec ou sans doute : le doute réduit la fiabilité, il ne cache pas le fait. */
const signalled = (doubtful: boolean): RuleResult => (doubtful ? 'REVIEW_REQUIRED' : 'FAIL');

// ————— CAE-01, entretien dû —————

export interface ServiceJudgement {
  readonly result: RuleResult;
  /** 2 une fois la tolérance dépassée : une alerte close au préavis revient alors. */
  readonly stage: 1 | 2;
}

/** Le préavis et la tolérance sont déjà dans l'état, calculé par `serviceDue`. */
export function judgeService({ state, likelyReached }: { readonly state: ServiceState; readonly likelyReached: boolean }): ServiceJudgement {
  if (state === 'UNKNOWN') return { result: 'INSUFFICIENT_DATA', stage: 1 };
  // Le dernier relevé dit « à venir », l'usage moyen dit « sans doute atteint » : à vérifier au compteur.
  if (state === 'UPCOMING') return { result: likelyReached ? 'REVIEW_REQUIRED' : 'PASS', stage: 1 };
  return { result: signalled(likelyReached), stage: state === 'OVERDUE' ? 2 : 1 };
}

// ————— CAE-02, coût anormal —————

export interface CostInput {
  /** Dépenses de l'équipement sur la période ; `null` : aucune, ce qui n'est pas un coût nul. */
  readonly amount: string | null;
  /** `null` : effectif insuffisant. */
  readonly median: ClassMedian | null;
  /** Équipements de la classe sans aucune dépense : la médiane ne les voit pas. */
  readonly without: number;
  readonly multiple: string;
}
export interface ClassMedian {
  readonly value: string;
  /** Le double de la médiane, en millionièmes : la moyenne de deux montants reste exacte. */
  readonly twice: bigint;
}

/** Millionièmes : `parseDecimal` refuse les grandes sommes, `sumExact` a déjà vérifié la forme. */
function micro(value: string): bigint {
  const [whole = '', fraction = ''] = sumExact([value]).split('.');
  return BigInt(whole + fraction.padEnd(6, '0'));
}

/** La médiane des dépenses de chaque équipement qui en a, celui qu'on juge compris. Se calcule une fois par classe. */
export function classMedian(group: readonly string[], minimumGroup: number): ClassMedian | null {
  if (group.length < minimumGroup) return null;
  const sorted = group.map(micro).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const middle = sorted.length >> 1;
  const twice = (sorted[middle] ?? 0n) + (sorted[sorted.length % 2 === 0 ? middle - 1 : middle] ?? 0n);
  const digits = (twice * 5n).toString().padStart(8, '0');
  return { value: sumExact([`${digits.slice(0, -7)}.${digits.slice(-7, -1)}`]), twice };
}

export function judgeCost({ amount, median, without, multiple }: CostInput): RuleResult {
  if (median === null || amount === null || median.twice === 0n) return 'INSUFFICIENT_DATA';
  // « Au-delà » : à la limite exacte, rien n'est signalé.
  const beyond = 2n * micro(amount) * 1_000_000n > micro(multiple) * median.twice;
  return beyond ? signalled(without > 0) : 'PASS';
}

// ————— CAE-03, même panne —————

export interface RepeatInput {
  /** Réparations closes dans la fenêtre, système nommé par le constat de l'atelier. */
  readonly found: number;
  /** Celles dont le système vient seulement du signalement, sans constat. */
  readonly declared: number;
  /** Celles du même équipement sans aucun système nommé. */
  readonly unnamed: number;
  readonly count: number;
}

export function judgeRepeat({ found, declared, unnamed, count }: RepeatInput): RuleResult {
  if (found + declared >= count) return signalled(found < count);
  // Avec celles dont personne n'a nommé le système, le nombre serait peut-être atteint.
  return found + declared + unnamed >= count ? 'INSUFFICIENT_DATA' : 'PASS';
}

// ————— CAE-04, bloqué trop longtemps —————

export interface StopInput {
  /** Jours entiers de 24 heures depuis le début de l'arrêt, ou depuis sa fin prévue s'il est planifié ; négatif : pas encore. */
  readonly days: number;
  readonly planned: boolean;
  readonly hasOrder: boolean;
  /** `null` : le client ne juge pas ce côté. */
  readonly stoppedDays: number | null;
  readonly withoutOrderDays: number | null;
}
export interface StopJudgement {
  readonly result: RuleResult;
  readonly tooLong: boolean;
  readonly withoutOrder: boolean;
}

export function judgeStop({ days, planned, hasOrder, stoppedDays, withoutOrderDays }: StopInput): StopJudgement {
  if (stoppedDays === null && withoutOrderDays === null) return { result: 'INSUFFICIENT_DATA', tooLong: false, withoutOrder: false };
  const reached = (limit: number | null) => limit !== null && days >= limit;
  const tooLong = reached(stoppedDays);
  // Un arrêt planifié n'est pas une panne : son créneau d'atelier peut se passer d'ordre.
  const withoutOrder = !planned && !hasOrder && reached(withoutOrderDays);
  // Au-delà de sa fin prévue, un arrêt planifié compte comme non planifié : HYPOTHÈSE O-03.
  return { result: tooLong || withoutOrder ? signalled(planned) : 'PASS', tooLong, withoutOrder };
}

// ————— CAE-05, document qui expire —————

export interface DocumentJudgement {
  readonly result: RuleResult;
  readonly stage: 1 | 2;
}

/** `documents` : ceux qui ont donné `cover`, dans le même ordre, du plus ancien écrit au plus récent. */
export function judgeDocument({ state, documentId }: Pick<Cover, 'state' | 'documentId'>, documents: readonly CoverDocument[]): DocumentJudgement {
  // Un document écrit après celui qui décide, sans sa date de fin, le renouvelle peut-être.
  const undated = documents.slice(documents.findIndex(({ id }) => id === documentId) + 1).some(({ to, withoutExpiry }) => to === null && !withoutExpiry);
  switch (state) {
    case 'VALID':
      return { result: 'PASS', stage: 1 };
    case 'EXPIRING':
    case 'EXPIRED':
      return { result: signalled(undated), stage: state === 'EXPIRED' ? 2 : 1 };
    // Absent, sans date ou pas encore commencé : aucune échéance à comparer.
    case 'ABSENT':
    case 'UNDATED':
    case 'UPCOMING':
      return { result: 'INSUFFICIENT_DATA', stage: 1 };
  }
}

// ————— CAE-06, compteur plausible —————

export interface MeterInput {
  /** Relevés en quarantaine de ce compteur : instants ISO en UTC, et leur raison. */
  readonly quarantined: readonly { readonly at: string; readonly reason: 'DECREASE' | 'JUMP' }[];
  /** Dernier relevé valide ; `null` : aucun. */
  readonly lastValidAt: string | null;
}
export interface MeterJudgement {
  readonly result: RuleResult;
  /** Relevés que rien de plus récent n'a encore remplacés. */
  readonly pending: number;
}

export function judgeMeter({ quarantined, lastValidAt }: MeterInput): MeterJudgement {
  // Un relevé valide plus récent a déjà répondu à la question ; au même instant, il ne dit rien.
  const pending = quarantined.filter(({ at }) => lastValidAt === null || at >= lastValidAt);
  if (pending.length === 0) return { result: lastValidAt === null ? 'INSUFFICIENT_DATA' : 'PASS', pending: 0 };
  // Un compteur qui repart de plus bas a peut-être été remplacé : le relevé serait alors juste.
  return { result: signalled(pending.every(({ reason }) => reason === 'DECREASE')), pending: pending.length };
}
