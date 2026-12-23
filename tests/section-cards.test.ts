// Chaque section d'un écran du produit est une carte colorée (docs/interface-cartes.md), et chaque couleur reste lisible.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { tones } from '../apps/web/src/components/card.js';

const screens = join(import.meta.dirname, '../apps/web/src/components/fleet');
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

describe('cartes colorées des sections', () => {
  it.each(readdirSync(screens).filter((name) => name.endsWith('.tsx')))('%s : aucune section sans carte', (name) => {
    const source = readFileSync(join(screens, name), 'utf8');
    const bare = source.match(/<section(?! \{\.\.\.card\()[^>]*>|className="panel[^"]*"/g) ?? [];
    expect(bare).toEqual([]);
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
