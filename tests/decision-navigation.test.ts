import { describe, expect, it } from 'vitest';
import { navigationGroups, visibleNavigation } from '../apps/web/src/lib/decision-navigation.js';

describe('navigation centrée sur les décisions', () => {
  it('présente les sept espaces dans l’ordre approuvé', () => {
    expect(navigationGroups.map(({ id }) => id)).toEqual([
      'pilotage', 'signals', 'decisions', 'actions', 'results', 'registry', 'data',
    ]);
  });

  it('garde Pilotage et le catalogue des indicateurs accessibles, mais retire tout espace vide', () => {
    expect(visibleNavigation([]).map(({ id }) => id)).toEqual(['pilotage', 'results']);
    expect(visibleNavigation(['alert.read']).map(({ id }) => id)).toEqual(['pilotage', 'signals', 'results']);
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

  it('laisse visibles les écrans de lecture sans exposer les actions de gestion', () => {
    const readOnly = visibleNavigation(['asset.read', 'decision_case.read', 'alert.read', 'expense.read', 'downtime_cost.read']);
    const links = readOnly.flatMap(({ items }) => items.map(({ href }) => href));
    expect(links).toContain('/alerts/rules');
    expect(links).toContain('/decision-cases/limits');
    expect(links).toContain('/expenses/settings');
    expect(links).toContain('/preventive');
    expect(links).toContain('/preventive/plans');
    expect(links).toContain('/custody');
    expect(links).toContain('/inspections/points');
    expect(links).toContain('/documents/settings');
    expect(links).toContain('/downtime/rates');
    expect(links).toContain('/indicators');
  });

  it('garde les pages de lecture des indicateurs accessibles sans le droit de les configurer', () => {
    const links = visibleNavigation([]).flatMap(({ items }) => items.map(({ href }) => href));
    expect(links).toContain('/indicators');
  });
});
