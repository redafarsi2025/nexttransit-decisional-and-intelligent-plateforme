// Pages courtes (docs/interface-pages-courtes.md) : le découpage des listes, la recherche, et des onglets qui s'ouvrent sur un contenu.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { matches, pageOf, rowsPerPage } from '../apps/web/src/lib/short-list.js';

const web = join(import.meta.dirname, '../apps/web');

describe('pages des listes', () => {
  it('montre chaque ligne une fois et une seule, de la première à la dernière page', () => {
    for (const perPage of Object.values(rowsPerPage)) {
      for (let length = 0; length <= 60; length += 1) {
        const { pages } = pageOf(length, perPage, 0);
        const seen = Array.from({ length: pages }, (_, page) => pageOf(length, perPage, page)).flatMap(({ from, to }) =>
          Array.from({ length: to - from }, (_, index) => from + index),
        );
        expect(seen).toEqual(Array.from({ length }, (_, index) => index));
      }
    }
  });

  it('garde entière une liste à peine plus longue qu’une page', () => {
    expect(pageOf(15, 10, 0)).toEqual({ page: 0, pages: 1, from: 0, to: 15 });
    expect(pageOf(16, 10, 0)).toEqual({ page: 0, pages: 2, from: 0, to: 10 });
  });

  it('revient à la dernière page quand la liste raccourcit', () => {
    expect(pageOf(23, 10, 9)).toEqual({ page: 2, pages: 3, from: 20, to: 23 });
    expect(pageOf(0, 10, 3)).toEqual({ page: 0, pages: 1, from: 0, to: 0 });
  });
});

describe('recherche dans une liste', () => {
  const row = ['DEMO-TR-03', 'Tracteur routier', null, 'Dépôt Béjaïa'];
  it('ignore les accents, les majuscules et l’ordre des mots', () => {
    expect(matches(row, 'depot tr-03')).toBe(true);
    expect(matches(row, 'BEJAIA')).toBe(true);
    expect(matches(row, 'tr-04')).toBe(false);
  });
  it('ignore les signes de vocalisation arabes', () => {
    expect(matches(['المعدّة رقم ٣'], 'المعدة')).toBe(true);
  });
  it('ne trouve pas un mot fait de deux colonnes voisines', () => {
    expect(matches(['AB', 'CD'], 'bc')).toBe(false);
  });
});

describe('onglets', () => {
  const folder = join(web, 'src/components/fleet');
  const names = readdirSync(folder).filter((name) => name.endsWith('.tsx') && name !== 'views.tsx');
  const read = (name: string) => readFileSync(join(folder, name), 'utf8');
  const sources = names.map(read);
  const all = sources.join('\n');
  const ids = (source: string, form: RegExp) => [...source.matchAll(form)].map(([, id]) => id ?? '').sort();
  /** La fiche d'un actif annonce des onglets que l'écran de sa maintenance remplit. */
  const filledBy: Record<string, string> = { 'asset-detail.tsx': 'asset-maintenance.tsx' };

  it('dans chaque écran, un onglet annoncé a un contenu, et un contenu son onglet', () => {
    const screens = names.filter((name) => read(name).includes('<Views'));
    expect(screens.length).toBeGreaterThan(10);
    for (const name of screens) {
      const source = read(name) + (filledBy[name] === undefined ? '' : read(filledBy[name]));
      // Les onglets d'un dossier de décision changent d'ordre selon son état : ils viennent d'une liste.
      const ordered = name === 'decision-cases.tsx' ? ['follow', 'evidence', 'options', 'decision', 'history'] : [];
      const announced = new Set([...ordered, ...ids(source, /\{ id: '(\w+)', label: views\('tab\.\1'\) \}/g)]);
      expect([name, ...new Set(ids(source, /<View id="(\w+)"/g))]).toEqual([name, ...[...announced].sort()]);
    }
  });

  it('un écran ne pose qu’un seul jeu d’onglets par page', () => {
    for (const source of sources) {
      for (const component of source.split(/\n(?=(?:export )?function )/)) expect(component.split('<Views').length).toBeLessThanOrEqual(2);
    }
  });

  it.each(['fr', 'ar', 'en'])('%s : aucun libellé d’onglet inutile', (locale) => {
    const { Views } = JSON.parse(readFileSync(join(web, `messages/${locale}.json`), 'utf8')) as { Views: { tab: Record<string, string> } };
    const used = (id: string) => all.includes(`views('tab.${id}')`) || new RegExp(`'${id}'`).test(all);
    expect(Object.keys(Views.tab).filter((id) => !used(id))).toEqual([]);
  });
});
