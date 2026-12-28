// La seule réponse à : cette personne peut-elle faire ceci, sur ce nœud, chez ce client, maintenant ?
import { sql, type RawBuilder, type TenantTransaction } from '@nexttransit/database';
import type { MembershipId, OrgNodeId, UserId } from '@nexttransit/domain';

/** Permissions du catalogue iam.permission. Chaque module y ajoute les siennes. */
export const permissions = [
  'organization.read',
  'organization.manage',
  'member.read',
  'member.manage',
  'role.assign',
  'settings.manage',
  'support.grant',
  'import.read',
  'import.manage',
  'asset.read',
  'asset.manage',
  'meter.record',
  'expense.read',
  'expense.manage',
  'fuel.read',
  'contract.read',
  'contract.manage',
  'contract.confirm',
  'defect.report',
  'defect.triage',
  'downtime.declare',
  'downtime.plan',
  'downtime.release',
  'work_order.propose',
  'work_order.manage',
  'work_order.execute',
  'work_order.release',
  'work_order_labour.read',
  'downtime_cost.read',
  'downtime_cost.manage',
  'service_plan.manage',
  'inspection.record',
  'inspection_limit.manage',
  'indicator.manage',
  'decision_case.read',
  'decision_case.prepare',
  'decision_case.decide',
  'decision_action.execute',
  'approval_limit.manage',
  'alert.read',
  'alert.treat',
  'alert_rule.manage',
  'assignment.read',
  'assignment.manage',
  'assignment.authorize',
  'position.read',
  'device.manage',
] as const;
export type Permission = (typeof permissions)[number];

/** À quel titre la personne agit, tel que `resolveAccess` l'a établi. */
export type Actor =
  | { kind: 'MEMBER'; membershipId: MembershipId }
  | { kind: 'SUPPORT'; userId: UserId };

export interface Authorization {
  /**
   * `null` désigne tout le client : seul un rôle donné sur tout le client suffit alors.
   * Avec `until`, le droit doit durer au moins jusque-là ; `null` : sans fin.
   */
  can: (permission: Permission, node: OrgNodeId | null, until?: Date | null) => Promise<boolean>;
  /** Sous-requête des nœuds permis, pour filtrer : `.where('org_node_id', 'in', visibleNodes('…'))`.
   * Avec une permission de lecture, les nœuds terminés y sont aussi. */
  visibleNodes: (permission: Permission) => RawBuilder<OrgNodeId>;
  /** Permissions que la personne a quelque part, pour choisir ce qu'un écran propose. N'autorise rien. */
  somewhere: () => Promise<Permission[]>;
}

/** À l'heure de la base et à l'instant de la requête, pas du début de transaction. */
const hasStarted = (row: 'a' | 'n') => sql`${sql.ref(`${row}.valid_from`)} <= statement_timestamp()`;
const isCurrent = (row: 'a' | 'n') =>
  sql`${hasStarted(row)}
    AND (${sql.ref(`${row}.valid_to`)} IS NULL OR ${sql.ref(`${row}.valid_to`)} > statement_timestamp())`;

/** Un nœud terminé garde son historique : il se lit encore. Toute permission qui ne finit pas par « .read » modifie. */
const isReachable = (permission: Permission) =>
  permission.endsWith('.read') ? hasStarted('n') : isCurrent('n');

/** Où la personne a cette permission : un nœud par ligne, NULL pour tout le client. Aucune ligne : refus. */
function grantedScopes(actor: Actor, permission: Permission, until?: Date | null): RawBuilder<unknown> {
  if (actor.kind === 'MEMBER') {
    const lasts = until === undefined ? sql`true` : sql`(a.valid_to IS NULL OR a.valid_to >= ${until}::timestamptz)`;
    return sql`
      SELECT a.org_node_id AS node_id
      FROM iam.role_assignment a
      JOIN iam.role_permission p ON p.role_code = a.role_code
      JOIN iam.tenant_membership m ON m.tenant_id = a.tenant_id AND m.id = a.membership_id
      JOIN iam.tenant t ON t.tenant_id = a.tenant_id
      WHERE a.membership_id = ${actor.membershipId}
        AND p.permission_code = ${permission}
        AND ${isCurrent('a')}
        AND ${lasts}
        AND m.status = 'ACTIVE'
        AND t.status = 'ACTIVE'`;
  }
  return sql`
    SELECT g.org_node_id AS node_id
    FROM iam.support_access_grant g
    JOIN iam.role_permission p ON p.role_code = 'SUPPORT'
    JOIN iam.tenant t ON t.tenant_id = g.tenant_id
    WHERE g.user_id = ${actor.userId}
      AND p.permission_code = ${permission}
      AND g.expires_at > statement_timestamp()
      AND g.revoked_at IS NULL
      AND t.status = 'ACTIVE'
      -- Un membre suspendu ou révoqué ne revient pas par cette porte.
      AND NOT EXISTS (
        SELECT FROM iam.tenant_membership m WHERE m.tenant_id = g.tenant_id AND m.user_id = g.user_id
      )`;
}

/** Les décisions sont relues en base à chaque appel : rien n'est gardé d'un appel à l'autre. */
export function authorize(transaction: TenantTransaction, actor: Actor): Authorization {
  // L'arbre se parcourt depuis ses racines : sous un nœud terminé, plus rien ne se modifie.
  // Un droit passe du parent à l'enfant, jamais dans l'autre sens.
  const nodesWith = (permission: Permission, until?: Date | null): RawBuilder<OrgNodeId> => sql`(
    WITH RECURSIVE granted AS (${grantedScopes(actor, permission, until)}),
    tree AS (
      SELECT n.tenant_id, n.id,
        EXISTS (SELECT FROM granted WHERE node_id IS NULL OR node_id = n.id) AS allowed
      FROM org.org_node n
      WHERE n.parent_id IS NULL AND ${isReachable(permission)}
      UNION ALL
      SELECT n.tenant_id, n.id, tree.allowed OR EXISTS (SELECT FROM granted WHERE node_id = n.id)
      FROM tree JOIN org.org_node n ON n.tenant_id = tree.tenant_id AND n.parent_id = tree.id
      WHERE ${isReachable(permission)}
    )
    SELECT id FROM tree WHERE allowed
  )`;

  return {
    visibleNodes: (permission) => nodesWith(permission),
    somewhere: async () => {
      const checks = permissions.map(
        (permission) => sql`SELECT ${permission}::text AS permission WHERE EXISTS ${nodesWith(permission)}
          OR EXISTS (SELECT FROM (${grantedScopes(actor, permission)}) granted WHERE node_id IS NULL)`,
      );
      const { rows } = await sql<{ permission: Permission }>`${sql.join(checks, sql` UNION ALL `)}`.execute(
        transaction,
      );
      return rows.map(({ permission }) => permission);
    },
    can: async (permission, node, until) => {
      const condition =
        node === null
          ? sql`EXISTS (SELECT FROM (${grantedScopes(actor, permission, until)}) granted WHERE node_id IS NULL)`
          : sql`${node} IN ${nodesWith(permission, until)}`;
      const { rows } = await sql<{ allowed: boolean }>`SELECT ${condition} AS allowed`.execute(transaction);
      return rows[0]?.allowed === true;
    },
  };
}

/**
 * Les membres actifs qui ont toutes ces permissions sur ce nœud, maintenant : ceux à qui confier un travail. Même
 * règle qu'`authorize` : un droit descend l'arbre, et rien ne se confie sous un nœud terminé.
 */
export async function membersWith(
  transaction: TenantTransaction,
  required: readonly Permission[],
  node: OrgNodeId,
): Promise<MembershipId[]> {
  const { rows } = await sql<{ id: MembershipId }>`
    WITH RECURSIVE line AS (
      SELECT n.tenant_id, n.id, n.parent_id, ${isCurrent('n')} AS current FROM org.org_node n WHERE n.id = ${node}
      UNION ALL
      SELECT n.tenant_id, n.id, n.parent_id, ${isCurrent('n')}
      FROM line JOIN org.org_node n ON n.tenant_id = line.tenant_id AND n.id = line.parent_id
    )
    SELECT m.id FROM iam.tenant_membership m
    JOIN iam.tenant t ON t.tenant_id = m.tenant_id AND t.status = 'ACTIVE'
    JOIN iam.role_assignment a ON a.tenant_id = m.tenant_id AND a.membership_id = m.id
    JOIN iam.role_permission p ON p.role_code = a.role_code
    WHERE m.status = 'ACTIVE' AND p.permission_code = ANY (${[...required]}::text[]) AND ${isCurrent('a')}
      AND (a.org_node_id IS NULL OR a.org_node_id IN (SELECT id FROM line))
      AND EXISTS (SELECT FROM line) AND NOT EXISTS (SELECT FROM line WHERE NOT current)
    GROUP BY m.id HAVING count(DISTINCT p.permission_code) = ${new Set(required).size}
    ORDER BY m.id`.execute(transaction);
  return rows.map(({ id }) => id);
}
