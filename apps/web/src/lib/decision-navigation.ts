// Navigation du produit, groupée par intention. Les écrans et leurs URLs restent inchangés.
export type Section =
  | 'home' | 'field' | 'alerts' | 'assets' | 'map' | 'custody' | 'documents'
  | 'services' | 'workOrders' | 'inspections' | 'availability' | 'indicators'
  | 'downtime' | 'expenses' | 'fuel' | 'contracts' | 'decisions' | 'settings'
  | 'imports' | 'account';

export interface MenuItem {
  id: string;
  label: string;
  href: string;
  section: Section;
  /** Au moins un droit doit être détenu quelque part dans le client actif. */
  requires?: readonly string[];
}

export interface MenuGroup {
  id: 'pilotage' | 'signals' | 'decisions' | 'actions' | 'results' | 'registry' | 'data';
  label: string;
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
      { id: 'alerts', label: 'alerts', href: '/alerts', section: 'alerts', requires: ['alert.read', 'alert.treat'] },
      { id: 'exceptions', label: 'exceptions', href: '/exceptions', section: 'alerts', requires: ['alert.read', 'alert.treat'] },
      { id: 'triage', label: 'triage', href: '/work-orders?view=triage', section: 'workOrders', requires: ['defect.triage', 'work_order.propose'] },
      { id: 'alertRules', label: 'alertRules', href: '/alerts/rules', section: 'alerts', requires: ['alert.read', 'alert_rule.manage'] },
    ],
  },
  {
    id: 'decisions',
    label: 'decisionsGroup',
    items: [
      { id: 'cases', label: 'decisions', href: '/decision-cases', section: 'decisions', requires: ['decision_case.read', 'decision_case.prepare', 'decision_case.decide'] },
      { id: 'limits', label: 'limits', href: '/decision-cases/limits', section: 'decisions', requires: ['decision_case.read', 'approval_limit.manage'] },
    ],
  },
  {
    id: 'actions',
    label: 'actionsGroup',
    items: [
      { id: 'workOrders', label: 'workOrders', href: '/work-orders', section: 'workOrders', requires: ['work_order.propose', 'work_order.manage', 'work_order.execute', 'work_order.release'] },
      { id: 'services', label: 'services', href: '/preventive', section: 'services', requires: ['asset.read', 'work_order.propose', 'service_plan.manage'] },
      { id: 'inspections', label: 'inspections', href: '/inspections', section: 'inspections', requires: ['asset.read', 'inspection.record', 'inspection_limit.manage'] },
      { id: 'field', label: 'field', href: '/field', section: 'field', requires: ['defect.report', 'meter.record', 'inspection.record', 'downtime.declare', 'work_order.execute'] },
      { id: 'followUp', label: 'followUp', href: '/decision-cases/follow-up', section: 'decisions', requires: ['decision_action.execute', 'decision_case.decide'] },
    ],
  },
  {
    id: 'results',
    label: 'resultsGroup',
    items: [
      { id: 'indicators', label: 'indicators', href: '/indicators', section: 'indicators' },
      { id: 'availability', label: 'availability', href: '/availability', section: 'availability', requires: ['asset.read'] },
      { id: 'downtime', label: 'downtime', href: '/downtime', section: 'downtime', requires: ['downtime_cost.read', 'downtime_cost.manage', 'downtime.declare'] },
      { id: 'expenses', label: 'expenses', href: '/expenses', section: 'expenses', requires: ['expense.read', 'expense.manage'] },
      { id: 'fuel', label: 'fuel', href: '/fuel', section: 'fuel', requires: ['fuel.read'] },
    ],
  },
  {
    id: 'registry',
    label: 'registryGroup',
    items: [
      { id: 'assets', label: 'assets', href: '/assets', section: 'assets', requires: ['asset.read', 'asset.manage'] },
      { id: 'map', label: 'map', href: '/map', section: 'map', requires: ['asset.read', 'organization.read', 'position.read'] },
      { id: 'contracts', label: 'contracts', href: '/contracts', section: 'contracts', requires: ['contract.read', 'contract.manage'] },
      { id: 'thirdParties', label: 'thirdParties', href: '/third-parties', section: 'contracts', requires: ['contract.read', 'contract.manage'] },
      { id: 'custody', label: 'custody', href: '/custody', section: 'custody', requires: ['asset.read', 'assignment.read', 'assignment.manage'] },
      { id: 'documents', label: 'documents', href: '/documents', section: 'documents', requires: ['asset.read', 'asset.manage'] },
    ],
  },
  {
    id: 'data',
    label: 'dataGroup',
    items: [
      { id: 'imports', label: 'imports', href: '/imports', section: 'imports', requires: ['import.read', 'import.manage'] },
      { id: 'settings', label: 'settings', href: '/assets/settings', section: 'settings', requires: ['organization.manage', 'asset.manage', 'settings.manage'] },
      { id: 'plans', label: 'plans', href: '/preventive/plans', section: 'services', requires: ['asset.read', 'service_plan.manage'] },
      { id: 'expenseSettings', label: 'expenseSettings', href: '/expenses/settings', section: 'expenses', requires: ['expense.read', 'expense.manage'] },
      { id: 'downtimeRates', label: 'downtimeRates', href: '/downtime/rates', section: 'downtime', requires: ['downtime_cost.read', 'downtime_cost.manage'] },
      { id: 'inspectionPoints', label: 'inspectionPoints', href: '/inspections/points', section: 'inspections', requires: ['asset.read', 'inspection_limit.manage'] },
      { id: 'documentSettings', label: 'documentSettings', href: '/documents/settings', section: 'documents', requires: ['asset.read', 'asset.manage'] },
      { id: 'labels', label: 'labels', href: '/assets/labels', section: 'assets', requires: ['asset.read', 'asset.manage'] },
    ],
  },
];

/** Les entrées sont filtrées sur les permissions effectives ; un groupe sans page autorisée disparaît. */
export function visibleNavigation(permissions: readonly string[]) {
  const held = new Set(permissions);
  return navigationGroups.flatMap((group) => {
    const items = group.items.filter(({ requires }) => !requires || requires.some((permission) => held.has(permission)));
    if (items.length === 0) return [];
    return [{ ...group, items, href: items[0]!.href }];
  });
}
