import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export const locales = ['fr', 'ar', 'en'] as const;
type Locale = (typeof locales)[number];
export type Messages = { [key: string]: string | Messages };

/** Les deux applications qui écrivent à une personne : les écrans et les e-mails. */
export const messageFolders = ['apps/web/messages', 'apps/workers/messages'];

export function readMessages(root: string, folder: string): Record<Locale, Messages> {
  const read = (locale: Locale) =>
    JSON.parse(readFileSync(join(root, folder, `${locale}.json`), 'utf8')) as Messages;
  return { fr: read('fr'), ar: read('ar'), en: read('en') };
}

const flatten = (messages: Messages, prefix = ''): [string, unknown][] =>
  Object.entries(messages).flatMap(([key, value]) =>
    typeof value === 'object' ? flatten(value, `${prefix}${key}.`) : [[prefix + key, value]],
  );

/**
 * Ce que les trois langues doivent avoir en commun dans un message ICU : les paramètres avec leur type,
 * les branches d'un `select` et les balises. `{n, plural, other {# actifs}}` donne `n:plural` ;
 * les branches d'un pluriel changent selon la langue.
 */
export function icuParameters(message: string): string[] {
  // Texte entre apostrophes : « '{' » affiche une accolade et n'ouvre pas de paramètre.
  const text = message.replaceAll("''", '').replace(/'[{}<>][^']*'/g, '');
  const found = new Set<string>();
  let position = 0;

  const readText = (nested: boolean): void => {
    const open: string[] = []; // une balise se ferme dans la branche où elle s'ouvre
    const end = () => {
      if (open.length > 0) throw new Error(`balise <${open.at(-1) ?? ''}> non fermée`);
    };
    while (position < text.length) {
      const character = text[position++];
      if (character === '{') readArgument();
      else if (character === '<') readTag(open);
      else if (character === '}') {
        if (!nested) throw new Error('accolade fermante en trop');
        end();
        return;
      }
    }
    if (nested) throw new Error('accolade non fermée');
    end();
  };

  const readTag = (open: string[]): void => {
    const tag = /^(\/?)([a-z][\w-]*)\s*(\/?)>/i.exec(text.slice(position));
    if (!tag) return; // un simple « < »
    position += tag[0].length;
    const name = tag[2] ?? '';
    found.add(`<${name}>`);
    if (tag[1]) {
      if (open.pop() !== name) throw new Error(`balise </${name}> inattendue`);
    } else if (!tag[3]) open.push(name);
  };

  const readArgument = (): void => {
    const header = /^\s*(\w+)\s*(?:,\s*(\w+)\s*)?/.exec(text.slice(position));
    if (!header) throw new Error('paramètre sans nom');
    position += header[0].length;
    const type = header[2];
    const name = header[1] ?? '';
    const branches: string[] = []; // de plural, select ou selectordinal
    let label = '';
    while (position < text.length) {
      const character = text[position++];
      if (character === '}') {
        const hasBranches = type === 'plural' || type === 'selectordinal' || type === 'select';
        if (hasBranches && !branches.includes('other')) throw new Error(`${name} : branche « other » absente`);
        const detail = type === 'select' ? `(${branches.sort().join('|')})` : '';
        found.add(type ? `${name}:${type}${detail}` : name);
        return;
      }
      if (character === '{') {
        branches.push(label.trim().split(/\s+/).at(-1) ?? '');
        label = '';
        readText(true);
      } else label += character ?? '';
    }
    throw new Error('accolade non fermée');
  };

  readText(false);
  return [...found].sort();
}

export function translationFaults(messages: Record<Locale, Messages>): string[] {
  const faults: string[] = [];
  const entries = locales.map((locale) => [locale, new Map(flatten(messages[locale]))] as const);
  const keys = new Set(entries.flatMap(([, values]) => [...values.keys()]));
  if (keys.size === 0) faults.push('Aucune traduction trouvée');
  // next-intl lit un point comme un niveau : une clé « reading.KM » ne se trouve jamais, son texte n'est jamais montré.
  const dotted = (tree: Messages, prefix = ''): string[] =>
    Object.entries(tree).flatMap(([key, value]) => [
      ...(key.includes('.') ? [`${prefix}${key}`] : []),
      ...(typeof value === 'object' ? dotted(value, `${prefix}${key}.`) : []),
    ]);
  for (const locale of locales) {
    for (const key of dotted(messages[locale])) faults.push(`${key} : point dans le nom d'une clé en ${locale}`);
  }

  for (const key of keys) {
    const parameters = new Map<string, string>();
    for (const [locale, values] of entries) {
      const value = values.get(key);
      if (value === undefined) faults.push(`${key} : absente en ${locale}`);
      else if (typeof value !== 'string' || value.trim() === '') faults.push(`${key} : vide en ${locale}`);
      else {
        try {
          parameters.set(locale, icuParameters(value).join(', '));
        } catch (error) {
          faults.push(`${key} : message illisible en ${locale} (${(error as Error).message})`);
        }
      }
    }
    if (new Set(parameters.values()).size > 1) {
      const detail = [...parameters].map(([locale, list]) => `${locale} {${list}}`).join(' ; ');
      faults.push(`${key} : paramètres différents : ${detail}`);
    }
  }
  return faults;
}
