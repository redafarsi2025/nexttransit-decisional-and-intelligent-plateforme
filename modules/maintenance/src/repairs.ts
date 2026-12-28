// Les réparations closes et leur système : ce que lisent CAE-03, FL-07 et FL-14. Le système est celui que l'atelier a nommé
// dans son constat ; à défaut, celui du signalement, qui n'est qu'une déclaration. Personne ne l'a nommé : il manque.
import { sql, tenantTimeZone, type TenantTransaction, type WorkOrderStatus } from '@nexttransit/database';
import type { AssetId, OrgNodeId, WorkOrderId } from '@nexttransit/domain';
import type { Reader } from './caller.js';

export interface ClosedRepair {
  id: WorkOrderId;
  number: number;
  assetId: AssetId;
  code: string;
  /** Le site où était l'équipement à la clôture. */
  nodeId: OrgNodeId;
  place: string;
  /** La personne peut lire cette réparation : sur le site de la clôture, ou sur celui de l'équipement aujourd'hui. */
  readable: boolean;
  openedAt: Date;
  closedAt: Date;
  closedOn: string;
  found: string[];
  declared: string[];
  steps: { status: WorkOrderStatus; at: string }[];
}

/**
 * Les ordres correctifs clos entre `from` et `to`, exclu, du plus ancien au plus récent. Tous sont rendus, même ceux que la
 * personne ne lit pas : une réparation précédente faite ailleurs compte pour dire qu'une panne revient.
 */
export async function closedRepairs(
  transaction: TenantTransaction,
  reader: Reader,
  { from, to }: { from: Date; to: Date },
): Promise<ClosedRepair[]> {
  const nodes = reader.visibleNodes('asset.read');
  const { rows } = await sql<ClosedRepair>`
    SELECT w.id, w.number, w.asset_id AS "assetId", a.internal_code AS code, n.id AS "nodeId", n.name AS place,
      s.org_node_id IN ${nodes} OR e.org_node_id IN ${nodes} AS readable, w.proposed_at AS "openedAt", w.closed_at AS "closedAt",
      to_char(w.closed_at AT TIME ZONE ${await tenantTimeZone(transaction)}::text, 'YYYY-MM-DD') AS "closedOn",
      ARRAY(SELECT DISTINCT f.system_code FROM maintenance.repair_finding f
        WHERE f.tenant_id = w.tenant_id AND f.work_order_id = w.id AND f.system_code IS NOT NULL ORDER BY 1) AS found,
      ARRAY(SELECT DISTINCT d.system_code FROM maintenance.defect d
        WHERE d.tenant_id = w.tenant_id AND d.work_order_id = w.id AND d.system_code IS NOT NULL ORDER BY 1) AS declared,
      (SELECT coalesce(json_agg(json_build_object('status', x.to_status, 'at', x.at) ORDER BY x.at, x.id), '[]') FROM maintenance.work_order_transition x
        WHERE x.tenant_id = w.tenant_id AND x.work_order_id = w.id) AS steps
    FROM maintenance.work_order w
    JOIN assets.asset a ON a.tenant_id = w.tenant_id AND a.id = w.asset_id
    JOIN org.operational_entity e ON e.tenant_id = a.tenant_id AND e.id = a.entity_id
    JOIN assets.asset_stay s ON s.tenant_id = a.tenant_id AND s.asset_id = a.id
      AND (s.starts_at IS NULL OR s.starts_at <= w.closed_at) AND (s.ends_at IS NULL OR s.ends_at > w.closed_at)
    JOIN org.org_node n ON n.tenant_id = s.tenant_id AND n.id = s.org_node_id
    WHERE w.kind = 'CORRECTIVE' AND w.status = 'CLOSED' AND w.closed_at >= ${from} AND w.closed_at < ${to}
    ORDER BY w.closed_at, w.id`.execute(transaction);
  return rows;
}

/** Les systèmes réparés : constatés, sinon déclarés. */
export const systemsOf = ({ found, declared }: Pick<ClosedRepair, 'found' | 'declared'>): readonly string[] => (found.length > 0 ? found : declared);
