// Une longue liste se lit par petites pages, sans défiler. Rien n'est caché : le nombre total reste écrit.

/** Lignes par page : lignes simples, ou lignes hautes. Un choix de mise en page, comme une taille de texte. */
export const rowsPerPage = { simple: 10, tall: 5 } as const;
export type RowsPerPage = (typeof rowsPerPage)[keyof typeof rowsPerPage];

/** Où l'on en est dans la liste. Une liste un peu plus longue qu'une page reste entière : une page de deux lignes n'aide pas. */
export function pageOf(length: number, perPage: RowsPerPage, asked: number): { page: number; pages: number; from: number; to: number } {
  const pages = length <= perPage * 1.5 ? 1 : Math.ceil(length / perPage);
  const page = Math.min(Math.max(asked, 0), pages - 1);
  const from = page * perPage;
  return { page, pages, from, to: pages === 1 ? length : Math.min(from + perPage, length) };
}

/** Sans majuscules, accents ni signes de vocalisation arabes. */
function plain(text: string): string {
  return text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();
}

/** Chaque mot cherché se trouve quelque part dans la ligne. */
export function matches(row: readonly (string | null)[], asked: string): boolean {
  const text = plain(row.filter((one) => one !== null).join(' '));
  return plain(asked).split(/\s+/).every((word) => text.includes(word));
}
