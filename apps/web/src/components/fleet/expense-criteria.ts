// Les critères d'une liste de dépenses, dans l'adresse de la page : un coût s'ouvre sur les dépenses qu'il compte,
// et ce lien peut se garder ou s'envoyer.
export const criteria = ['from', 'to', 'currency', 'category', 'node', 'asset', 'contract', 'noContract', 'setAside', 'supplier'] as const;
export type Criteria = Partial<Record<(typeof criteria)[number], string>>;

export function listHref(query: Criteria): string {
  const text = new URLSearchParams(query).toString();
  return text === '' ? '/expenses/list' : `/expenses/list?${text}`;
}
