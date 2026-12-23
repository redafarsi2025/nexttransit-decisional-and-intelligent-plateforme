// Ce que l'application fournit au module : qui agit, et la décision du module identity.
import type { IndicatorPermission } from '@nexttransit/contracts';
import { RuleViolation, type MembershipId, type OrgNodeId } from '@nexttransit/domain';

export interface Reader {
  /** `node` à `null` : la permission vaut pour tout le client. */
  can: (permission: IndicatorPermission | 'indicator.manage', node: OrgNodeId | null) => Promise<boolean>;
  /** Permissions que la personne a quelque part. */
  somewhere: () => Promise<ReadonlySet<string>>;
}
export interface Caller extends Reader {
  membershipId: MembershipId;
}

/** Refus du module, par un code stable traduit à l'écran (section `Indicators.refusal` des messages). */
export const kpiRefusals = [
  'kpi.too_many_lines',
  'kpi.target_refused',
  'kpi.percent_invalid',
  'kpi.responsible_left',
  'kpi.subject_refused',
] as const;
export type KpiRefusal = (typeof kpiRefusals)[number];

export function refuse(code: KpiRefusal): never {
  throw new RuleViolation(code);
}

/** Les règles sont tenues par la base ; ses refus deviennent les codes du module. */
const refusals: Record<string, KpiRefusal> = {
  kpi_setting_target: 'kpi.target_refused',
  kpi_setting_target_check: 'kpi.target_refused',
  kpi_setting_percent: 'kpi.percent_invalid',
  kpi_setting_responsible: 'kpi.responsible_left',
  kpi_setting_responsible_fkey: 'kpi.responsible_left',
};

/** Une autre erreur passe telle quelle. Après un refus, la transaction entière est annulée. */
export async function translated<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    const { constraint } = error as { constraint?: unknown };
    const code = typeof constraint === 'string' ? refusals[constraint] : undefined;
    if (code) refuse(code);
    throw error;
  }
}
