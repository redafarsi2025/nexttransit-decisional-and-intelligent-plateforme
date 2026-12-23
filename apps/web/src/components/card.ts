// Carte colorée d'une section (docs/interface-cartes.md). La couleur dit de quoi parle la section, la même sur
// toutes les pages ; elle ne dit jamais un état : une alerte garde son icône et son mot (§31.2).
export const tones = ['asset', 'time', 'money', 'workshop', 'decision', 'contract', 'evidence', 'organization', 'danger'] as const;
export type Tone = (typeof tones)[number];

/** À poser sur l'élément de la section ; son titre est le premier enfant direct : `h2`, `summary` ou `legend`. */
export function card(tone: Tone): { className: string } {
  return { className: `panel card tone-${tone}` };
}
