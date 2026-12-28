// Position d'un site (mission 3.40) : posée ou corrigée à la main par qui gère le parc du site. L'auteur et la date sont
// gardés, et le journal d'audit garde l'ancienne valeur.
import type { SitePositionRequest } from '@nexttransit/contracts';
import { lockTenant, sql, type Expression, type TenantTransaction } from '@nexttransit/database';
import { AccessDenied, RuleViolation, type MembershipId, type OrgNodeId } from '@nexttransit/domain';
import { isClosed } from './nodes.js';

export interface PositionCaller {
  membershipId: MembershipId;
  can: (permission: 'asset.manage', node: OrgNodeId | null) => Promise<boolean>;
}

export interface SiteOnMap {
  id: OrgNodeId;
  name: string;
  code: string;
  closed: boolean;
  position: { latitude: number; longitude: number; placedAt: string } | null;
  canPlace: boolean;
  canReadAlerts: boolean;
}

interface SiteFilter {
  readable: Expression<OrgNodeId>;
  manageable: Expression<OrgNodeId>;
  alerts: Expression<OrgNodeId>;
  /** Ce site seulement, s'il se lit. */
  only?: OrgNodeId | undefined;
}

/** Les sites que la personne lit, placés ou non. Chaque filtre vient du module identity. */
export async function listSites(
  transaction: TenantTransaction,
  { readable, manageable, alerts, only }: SiteFilter,
): Promise<SiteOnMap[]> {
  const { rows } = await sql<SiteOnMap>`
    SELECT org_node.id, org_node.name, org_node.code, ${isClosed} AS closed,
      CASE WHEN org_node.latitude IS NOT NULL THEN json_build_object('latitude', org_node.latitude,
        'longitude', org_node.longitude, 'placedAt', org_node.positioned_at) END AS position,
      org_node.id IN ${manageable} AS "canPlace", org_node.id IN ${alerts} AS "canReadAlerts"
    FROM org.org_node
    WHERE org_node.type = 'SITE' AND org_node.id IN ${readable} AND (${only ?? null}::uuid IS NULL OR org_node.id = ${only ?? null})
    ORDER BY org_node.name, org_node.id`.execute(transaction);
  return rows;
}

/** Pose, corrige ou retire (`null`) la position d'un site. */
export async function placeSite(
  transaction: TenantTransaction,
  caller: PositionCaller,
  site: OrgNodeId,
  position: SitePositionRequest['position'],
): Promise<void> {
  await lockTenant(transaction);
  // Un lieu terminé ne se modifie plus : le droit y manque aussi.
  if (!(await caller.can('asset.manage', site))) throw new AccessDenied();
  const { numUpdatedRows } = await transaction
    .updateTable('org.org_node')
    .set({
      latitude: position?.latitude ?? null,
      longitude: position?.longitude ?? null,
      positioned_by: position && caller.membershipId,
      version: sql`version + 1`,
    })
    .where('id', '=', site)
    .where('type', '=', 'SITE')
    .executeTakeFirstOrThrow();
  if (numUpdatedRows === 0n) throw new RuleViolation('organization.not_a_site');
}
