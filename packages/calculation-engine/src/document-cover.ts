// État des documents d'un équipement, pour une sorte de document et un jour donné (§20, M-04). « Expiré », « bientôt »
// et « absent » sont trois réponses différentes. Rien n'est supposé : sans préavis du client, « bientôt » ne se juge pas ;
// une échéance que personne n'a écrite reste à retrouver, elle n'est ni valide ni expirée.

export interface CoverDocument {
  readonly id: string;
  /** Premier et dernier jour où il vaut, « AAAA-MM-JJ » ; `null` : inconnu. */
  readonly from: string | null;
  readonly to: string | null;
  /** Le client affirme qu'il n'expire pas. */
  readonly withoutExpiry: boolean;
}

export type CoverState = 'VALID' | 'EXPIRING' | 'EXPIRED' | 'ABSENT' | 'UNDATED' | 'UPCOMING';

export interface Cover {
  readonly state: CoverState;
  /** Le document qui décide de l'état ; `null` : absent. */
  readonly documentId: string | null;
  /** Dernier jour couvert, renouvellements déjà écrits compris ; `null` : inconnu, ou sans échéance. */
  readonly until: string | null;
  /** Jours d'aujourd'hui à `until` ; négatif : expiré depuis. */
  readonly days: number | null;
  /** Premier jour du prochain document déjà écrit, quand aucun ne vaut aujourd'hui. */
  readonly next: string | null;
}

const dayNumber = (day: string): number => Date.parse(`${day}T00:00:00Z`) / 86_400_000;

/** `documents` : ceux d'une seule sorte, sans les écartés, du plus ancien écrit au plus récent. */
export function documentCover({
  today,
  noticeDays,
  documents,
}: {
  today: string;
  /** Préavis du client, en jours ; `null` : pas réglé. */
  noticeDays: number | null;
  documents: readonly CoverDocument[];
}): Cover {
  const since = ({ from }: CoverDocument) => from === null || from <= today;
  const reaches = ({ to, withoutExpiry }: CoverDocument, day: string) => withoutExpiry || (to !== null && to >= day);
  /** Le plus loin des deux : sans échéance, puis la date la plus tardive. */
  const further = (a: CoverDocument, b: CoverDocument) => {
    if (a.withoutExpiry || b.withoutExpiry) return a.withoutExpiry ? a : b;
    return (b.to ?? '') > (a.to ?? '') ? b : a;
  };

  const covering = documents.filter((one) => since(one) && reaches(one, today));
  if (covering.length > 0) {
    let last = covering.reduce(further);
    // Un renouvellement déjà écrit prolonge la couverture s'il commence au plus tard le lendemain.
    for (;;) {
      const { to } = last;
      if (last.withoutExpiry || to === null) break;
      const renewals = documents.filter(
        (one) => one.from !== null && dayNumber(one.from) <= dayNumber(to) + 1 && (one.withoutExpiry || (one.to !== null && one.to > to)),
      );
      if (renewals.length === 0) break;
      last = renewals.reduce(further);
    }
    if (last.withoutExpiry || last.to === null) return { state: 'VALID', documentId: last.id, until: null, days: null, next: null };
    const days = dayNumber(last.to) - dayNumber(today);
    const soon = noticeDays !== null && days <= noticeDays;
    return { state: soon ? 'EXPIRING' : 'VALID', documentId: last.id, until: last.to, days, next: null };
  }

  const next = documents.flatMap(({ from }) => (from !== null && from > today ? [from] : [])).sort()[0] ?? null;
  // Rien ne vaut aujourd'hui. Le dernier écrit, déjà commencé, dit s'il manque une date ; sinon la couverture s'est
  // arrêtée à la fin la plus tardive, quel que soit l'ordre où les documents ont été écrits.
  const started = documents.filter(since);
  const latest = started.at(-1);
  if (latest === undefined) {
    const upcoming = documents.find(({ from }) => from !== null && from === next);
    if (upcoming === undefined) return { state: 'ABSENT', documentId: null, until: null, days: null, next: null };
    return { state: 'UPCOMING', documentId: upcoming.id, until: null, days: null, next };
  }
  if (latest.to === null) return { state: 'UNDATED', documentId: latest.id, until: null, days: null, next };
  const last = started.reduce(further, latest);
  const until = last.to ?? latest.to;
  return { state: 'EXPIRED', documentId: last.id, until, days: dayNumber(until) - dayNumber(today), next };
}
