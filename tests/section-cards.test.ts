// Chaque section d'un écran du produit est une carte colorée (docs/interface-cartes.md), et chaque couleur reste lisible.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { tones } from '../apps/web/src/components/card.js';

const components = join(import.meta.dirname, '../apps/web/src/components');
const screens = [
  ...readdirSync(join(components, 'fleet'))
    .filter((name) => name.endsWith('.tsx'))
    .map((name) => `fleet/${name}`),
  'account-panel.tsx',
  'account-languages.tsx',
];
const css = readFileSync(join(import.meta.dirname, '../apps/web/src/app/globals.css'), 'utf8');

type Rgb = [number, number, number];
const rgb = (hex: string): Rgb => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16)) as Rgb;
/** Comme `color-mix(in srgb, couleur part%, #fff)`. */
const wash = (color: Rgb, part: number): Rgb => color.map((one) => one * part + 255 * (1 - part)) as Rgb;
const luminance = (color: Rgb) => {
  const [r, g, b] = color.map((one) => {
    const c = one / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as Rgb;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (one: Rgb, other: Rgb) => {
  const [low, high] = [luminance(one), luminance(other)].sort((a, b) => a - b) as [number, number];
  return (high + 0.05) / (low + 0.05);
};

/** Les sections sans carte, et les cartes dont le premier enfant n'est pas un titre de bandeau. */
function cardFaults(source: string): string[] {
  const file = ts.createSourceFile('ecran.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const faults: string[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isJsxElement(node)) {
      const { tagName, attributes } = node.openingElement;
      const tag = tagName.getText(file);
      const isCard = attributes.properties.some((one) => ts.isJsxSpreadAttribute(one) && one.expression.getText(file).startsWith('card('));
      const line = file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1;
      if (tag === 'section' && !isCard) faults.push(`ligne ${String(line)} : section sans carte`);
      if (isCard) {
        const first = node.children.find((child) => !(ts.isJsxText(child) && child.containsOnlyTriviaWhiteSpaces));
        const heading = first && ts.isJsxElement(first) ? first.openingElement.tagName.getText(file) : '';
        const expected = tag === 'details' ? 'summary' : tag === 'fieldset' ? 'legend' : 'h2';
        if (heading !== expected) faults.push(`ligne ${String(line)} : la carte ne commence pas par ${expected}`);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return faults;
}

describe('cartes colorées des sections', () => {
  it.each(screens)('%s : toute section est une carte, et toute carte commence par son titre', (name) => {
    expect(cardFaults(readFileSync(join(components, name), 'utf8'))).toEqual([]);
  });

  it('voit une section nue, un titre déplacé et un titre du mauvais niveau', () => {
    expect(cardFaults('<section><h2>a</h2></section>')).toHaveLength(1);
    expect(cardFaults("<section {...card('time')}><p>b</p><h2>a</h2></section>")).toHaveLength(1);
    expect(cardFaults("<details {...card('time')}><h3>a</h3></details>")).toHaveLength(1);
    expect(cardFaults("<form {...card('time')}>\n  <h2>a</h2></form>")).toEqual([]);
  });

  it('garde des cartes blanches avec un titre sobre et une icône de domaine', () => {
    expect(css).toMatch(/\.card \{[^}]*background: var\(--surface\);/);
    expect(css).toMatch(/\.card > h2:first-child, \.card > summary, \.card > legend \{[^}]*background: transparent; color: var\(--ink\);/);
    expect(css).toMatch(/\.card > h2:first-child::before, \.card > summary::before, \.card > legend::before \{[^}]*background: var\(--tone\);/);
  });

  it.each(tones)('%s : une couleur, une icône et un texte lisible (WCAG AA)', (tone) => {
    const rule = new RegExp(String.raw`\.tone-${tone} \{ --tone: ([^;]+); --icon: url\("data:image/svg`).exec(css)?.[1];
    expect(rule).toBeDefined();
    const hex = rule === 'var(--danger)' ? /--danger: (#\w{6});/.exec(css)?.[1] : rule;
    const color = rgb(hex ?? '');
    const white: Rgb = [255, 255, 255];
    // Blanc sur le bandeau, puis titres de colonnes et sous-titres de la couleur sur ses fonds clairs.
    expect(contrast(white, color)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(color, wash(color, 0.12))).toBeGreaterThanOrEqual(4.5);
  });

  it('garde les textes secondaires lisibles sur chaque fond de carte', () => {
    const muted = rgb(/--muted: (#\w{6});/.exec(css)?.[1] ?? '');
    for (const [, hex] of css.matchAll(/\.tone-\w+ \{ --tone: (#\w{6});/g)) {
      expect(contrast(muted, wash(rgb(hex ?? ''), 0.05))).toBeGreaterThanOrEqual(4.5);
    }
  });
});
