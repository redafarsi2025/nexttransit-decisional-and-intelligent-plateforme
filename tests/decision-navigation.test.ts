import { describe, expect, it } from 'vitest';
import { navigationGroups, visibleNavigation } from '../apps/web/src/lib/decision-navigation.js';

describe('navigation centrée sur les décisions', () => {
  it('présente les sept espaces dans l’ordre approuvé', () => {
    expect(navigationGroups.map(({ id }) => id)).toEqual([
      'pilotage', 'signals', 'decisions', 'actions', 'results', 'registry', 'data',
    ]);
  });

  it('garde Pilotage accessible, mais retire tout espace vide', () => {
    expect(visibleNavigation([]).map(({ id }) => id)).toEqual(['pilotage']);
    expect(visibleNavigation(['alert.read']).map(({ id }) => id)).toEqual(['pilotage', 'signals']);
  });

  it('ne montre que les pages couvertes par les permissions effectives', () => {
    const signals = visibleNavigation(['alert.read']).find(({ id }) => id === 'signals');
    expect(signals?.items.map(({ href }) => href)).toEqual(['/alerts', '/exceptions']);

    const actions = visibleNavigation(['work_order.execute']).find(({ id }) => id === 'actions');
    expect(actions?.items.map(({ href }) => href)).toEqual(['/work-orders', '/field']);
  });

  it('n’invente aucun lien et conserve les adresses historiques', () => {
    const links = navigationGroups.flatMap(({ items }) => items.map(({ href }) => href));
    expect(links).toContain('/assets');
    expect(links).toContain('/decision-cases');
    expect(links).toContain('/work-orders');
    expect(links).toContain('/preventive');
    expect(links).toContain('/imports');
    expect(new Set(links).size).toBe(links.length);
  });

  it('dissimule les réglages et les plafonds aux personnes sans droits de gestion', () => {
    const links = visibleNavigation(['asset.read']).flatMap(({ items }) => items.map(({ href }) => href));
    expect(links).not.toContain('/alerts/rules');
    expect(links).not.toContain('/decision-cases/limits');
    expect(links).not.toContain('/expenses/settings');
  });
});
