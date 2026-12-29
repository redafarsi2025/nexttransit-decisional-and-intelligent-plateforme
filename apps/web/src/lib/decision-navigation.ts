import type messages from '../../messages/fr.json';

// Navigation du produit, groupée par intention. Les écrans et leurs URLs restent inchangés.
export type Section =
  | 'home' | 'field' | 'signals' | 'alerts' | 'assets' | 'map' | 'custody' | 'documents'
  | 'services' | 'workOrders' | 'triage' | 'followUp' | 'inspections' | 'availability' | 'indicators'
  | 'downtime' | 'expenses' | 'fuel' | 'contracts' | 'decisions' | 'settings'
  | 'imports' | 'account';

type NavigationLabel = keyof typeof messages.Fleet.nav;
type NavigationGroupLabel =
  | 'pilotage' | 'signals' | 'decisionsGroup' | 'actionsGroup'
  | 'resultsGroup' | 'registryGroup' | 'dataGroup';

export interface MenuItem {
  id: string;
  label: NavigationLabel;
  href: string;
  section: Section;
  /** Au moins un de ces droits doit être détenu dans le client actif. */
  requires?: readonly string[];
  /** Tous ces droits sont nécessaires, en complément de `requires`. */
  requiresAll?: readonly string[];
  /** Au moins un groupe doit être entièrement détenu (OU entre groupes, ET dans chaque groupe). */
  requiresAnyOf?: readonly (readonly string[])[];
}

export interface MenuGroup {
  id: 'pilotage' | 'signals' | 'decisions' | 'actions' | 'results' | 'registry' | 'data';
  label: NavigationGroupLabel;
  items: readonly MenuItem[];
}

export const navigationGroups: readonly MenuGroup[] = [
  {
    id: 'pilotage',
    label: 'pilotage',
    items: [{ id: 'home', label: 'home', href: '/home', section: 'home' }],
  },
  {
    id: 'signals',
    label: 'signals',
    items: [
      { id: 'signals', label: 'signals', href: '/signals', section: 'signals', requiresAnyOf: [['alert.read'], ['asset.read', 'defect.triage'], ['asset.read', 'work_order.propose']] },
      { id: 'alerts', label: 'alerts', href: '/alerts', section: 'alerts', requires: ['alert.read'] },
      { id: 'exceptions', label: 'exceptions', href: '/exceptions', section: 'alerts', requires: ['alert.read'] },
      { id: 'triage', label: 'triage', href: '/work-orders?view=triage', section: 'triage', requires: ['defect.triage', 'work_order.propose'], requiresAll: ['asset.read'] },
    ],
  },
  {
    id: 'decisions',
    label: 'decisionsGroup',
    items: [
      { id: 'cases', label: 'decisions', href: '/decision-cases', section: 'decisions', requires: ['decision_case.read'] },
      { id: 'limits', label: 'limits', href: '/decision-cases/limits', section: 'decisions', requires: ['decision_case.read'] },
    ],
  },
  {
    id: 'actions',
    label: 'actionsGroup',
    items: [
      { id: 'workOrders', label: 'workOrders', href: '/work-orders', section: 'workOrders', requires: ['asset.read'] },
      { id: 'services', label: 'services', href: '/preventive', section: 'services', requires: ['asset.read'] },
      { id: 'inspections', label: 'inspections', href: '/inspections', section: 'inspections', requires: ['asset.read'] },
      { id: 'field', label: 'field', href: '/field', section: 'field', requires: ['defect.report', 'meter.record', 'inspection.record', 'downtime.declare', 'work_order.execute'], requiresAll: ['asset.read'] },
      { id: 'followUp', label: 'followUp', href: '/decision-cases/follow-up', section: 'followUp', requires: ['decision_case.read'] },
    ],
  },
  {
    id: 'results',
    label: 'resultsGroup',
    items: [
      // Le registre expose les définitions à tout membre ; chaque valeur reste filtrée par ses droits de données.
      { id: 'indicators', label: 'indicators', href: '/indicators', section: 'indicators' },
      { id: 'availability', label: 'availability', href: '/availability', section: 'availability', requires: ['asset.read'] },
      { id: 'downtime', label: 'downtime', href: '/downtime', section: 'downtime', requires: ['downtime_cost.read'] },
      { id: 'expenses', label: 'expenses', href: '/expenses', section: 'expenses', requires: ['expense.read'] },
      { id: 'fuel', label: 'fuel', href: '/fuel', section: 'fuel', requires: ['fuel.read'] },
    ],
  },
  {
    id: 'registry',
    label: 'registryGroup',
    items: [
      { id: 'assets', label: 'assets', href: '/assets', section: 'assets', requires: ['asset.read'] },
      { id: 'map', label: 'map', href: '/map', section: 'map', requires: ['asset.read'] },
      { id: 'contracts', label: 'contracts', href: '/contracts', section: 'contracts', requires: ['contract.read'] },
      { id: 'thirdParties', label: 'thirdParties', href: '/third-parties', section: 'contracts', requires: ['contract.read'] },
      { id: 'custody', label: 'custody', href: '/custody', section: 'custody', requires: ['asset.read'] },
      { id: 'documents', label: 'documents', href: '/documents', section: 'documents', requires: ['asset.read'] },
    ],
  },
  {
    id: 'data',
    label: 'dataGroup',
    items: [
      { id: 'alertRules', label: 'alertRules', href: '/alerts/rules', section: 'settings', requires: ['alert.read'] },
      { id: 'imports', label: 'imports', href: '/imports', section: 'imports', requires: ['import.read'] },
      { id: 'settings', label: 'settings', href: '/assets/settings', section: 'settings', requires: ['asset.read'] },
      { id: 'plans', label: 'plans', href: '/preventive/plans', section: 'settings', requires: ['asset.read'] },
      { id: 'expenseSettings', label: 'expenseSettings', href: '/expenses/settings', section: 'settings', requires: ['expense.read'] },
      { id: 'downtimeRates', label: 'downtimeRates', href: '/downtime/rates', section: 'settings', requires: ['downtime_cost.read'] },
      { id: 'inspectionPoints', label: 'inspectionPoints', href: '/inspections/points', section: 'settings', requires: ['asset.read'] },
      { id: 'documentSettings', label: 'documentSettings', href: '/documents/settings', section: 'settings', requires: ['asset.read'] },
      { id: 'labels', label: 'labels', href: '/assets/labels', section: 'settings', requires: ['asset.read'] },
    ],
  },
];

/** Les entrées sont filtrées sur les permissions effectives ; un groupe sans page autorisée disparaît. */
export function visibleNavigation(permissions: readonly string[]) {
  const held = new Set(permissions);
  return navigationGroups.flatMap((group) => {
    const items = group.items.filter(({ requires, requiresAll, requiresAnyOf }) =>
      (!requires || requires.some((permission) => held.has(permission)))
      && (!requiresAll || requiresAll.every((permission) => held.has(permission)))
      && (!requiresAnyOf || requiresAnyOf.some((group) => group.every((permission) => held.has(permission)))),
    );
    const first = items.at(0);
    if (!first) return [];
    return [{ ...group, items, href: first.href }];
  });
}
