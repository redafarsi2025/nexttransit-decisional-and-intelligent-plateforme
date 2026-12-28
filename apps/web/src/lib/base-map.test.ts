import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { baseMapStyle } from './base-map';

const origin = 'http://nous.invalid';
const background = { version: 'v1', dataFrom: null, minZoom: 0, maxZoom: 14, bounds: [-9, 18, 12, 38] as [number, number, number, number] };
/** Tous les textes du dessin, à toute profondeur. */
const texts = (value: unknown): string[] =>
  typeof value === 'string' ? [value] : typeof value === 'object' && value !== null ? Object.values(value).flatMap(texts) : [];

describe.each(['fr', 'ar', 'en'])('le dessin du fond, en %s', (locale) => {
  const style = baseMapStyle(background, locale, origin);

  it('ne demande rien à un autre serveur : ni lettres, ni images, ni tuiles', () => {
    expect(style).not.toHaveProperty('glyphs');
    expect(style).not.toHaveProperty('sprite');
    expect(JSON.stringify(style.layers)).not.toContain('icon-image');
    const addresses = texts(style).filter((text) => /^\w+:\/\//.test(text));
    expect(addresses.filter((one) => !one.startsWith('file://') && !one.startsWith(`${origin}/api/`))).toEqual([]);
    for (const one of addresses.filter((address) => address.startsWith('file://'))) expect(existsSync(fileURLToPath(one)), one).toBe(true);
  });

  it('écrit chaque nom avec une police de la marque', () => {
    const fonts = Object.keys(style['font-faces'] ?? {});
    const used = style.layers.flatMap((layer) => (layer.type === 'symbol' ? texts(layer.layout?.['text-font']) : []));
    // « case », « step »… : les mots d'une expression, pas des polices.
    expect([...new Set(used.filter((one) => /^[A-Z]/.test(one)))].sort()).toEqual([...fonts].sort());
  });

  it('nomme les lieux dans la langue de la page', () => {
    expect(JSON.stringify(style.layers)).toContain(`"name:${locale}"`);
  });
});
