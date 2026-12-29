// Ce que l'application fournit au module : qui agit, et la décision du module identity.
import type { Expression } from '@nexttransit/database';
import { RuleViolation, type MembershipId, type OrgNodeId } from '@nexttransit/domain';

/** Voir une position est un droit à part de la lecture du parc ; poser un boîtier en est un autre. */
export type TelemetryPermission = 'position.read' | 'device.manage';

export interface Reader {
  /** Sous-requête des nœuds permis. */
  visibleNodes: (permission: TelemetryPermission) => Expression<OrgNodeId>;
  can: (permission: TelemetryPermission, node: OrgNodeId | null) => Promise<boolean>;
}
export interface Caller extends Reader {
  membershipId: MembershipId;
}

/** Refus du module, par un code stable traduit à l'écran (section `Positions.refusal` des messages). */
export const telemetryRefusals = [
  'telemetry.asset_retired',
  'telemetry.asset_unknown',
  'telemetry.device_released',
  'telemetry.mapping_before',
  'telemetry.mapping_ended',
  'telemetry.mapping_future',
  'telemetry.mapping_order',
  'telemetry.mapping_overlap',
  'telemetry.mapping_same',
] as const;
export type TelemetryRefusal = (typeof telemetryRefusals)[number];

export function refuse(code: TelemetryRefusal): never {
  throw new RuleViolation(code);
}

/** Les règles sont tenues par la base ; ses refus deviennent les codes du module. */
const refusals: Record<string, TelemetryRefusal> = {
  device_mapping_before: 'telemetry.mapping_before',
  device_mapping_ended: 'telemetry.mapping_ended',
  device_mapping_future: 'telemetry.mapping_future',
  device_mapping_order: 'telemetry.mapping_order',
  device_mapping_overlap: 'telemetry.mapping_overlap',
  device_mapping_released: 'telemetry.device_released',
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
