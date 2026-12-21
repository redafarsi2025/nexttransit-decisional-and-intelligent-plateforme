// Une traduction qui échappe au contrôle des clés : le texte français s'affiche et l'incident est journalisé (§31.3).
// Une clé technique n'apparaît jamais à l'écran.

export type Catalog = { [key: string]: string | Catalog };

/**
 * Complète `messages` par le texte français de chaque clé absente, vide ou d'une autre forme, et signale chacune
 * à `onMissing`. Une clé inconnue du français est retirée : le français est la référence des clés.
 */
export function completeWithFrench(
  /** Lu d'un fichier JSON : sa forme n'est pas garantie. */
  messages: { [key: string]: unknown },
  french: Catalog,
  onMissing: (key: string) => void,
  prefix = '',
): Catalog {
  const complete: Catalog = {};
  for (const [key, reference] of Object.entries(french)) {
    const path = `${prefix}${key}`;
    const value = messages[key];
    if (typeof reference === 'string') {
      const usable = typeof value === 'string' && value.trim() !== '';
      if (!usable) onMissing(path);
      complete[key] = usable ? value : reference;
    } else if (typeof value === 'object' && value !== null) {
      complete[key] = completeWithFrench(value as { [key: string]: unknown }, reference, onMissing, `${path}.`);
    } else {
      onMissing(path);
      complete[key] = reference;
    }
  }
  return complete;
}

/** Ligne de journal d'une traduction manquante : la langue et la clé, jamais un texte saisi par une personne. */
export const missingTranslationLog = (locale: string, key: string) =>
  JSON.stringify({ event: 'translation_missing', locale, key });
