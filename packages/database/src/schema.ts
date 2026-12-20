// Les tables telles que l'application les lit et les écrit. Tenu avec les migrations.
// Les droits réels sont ceux de la base (database/isolation.json), pas ceux de ces types.
import type { MembershipId, OrgNodeId, TenantId, UserId } from '@nexttransit/domain';
import type { ColumnType, Generated } from 'kysely';

export const orgNodeTypes = ['LEGAL_ENTITY', 'BUSINESS_UNIT', 'SITE', 'TEAM'] as const;
export type OrgNodeType = (typeof orgNodeTypes)[number];
export type TenantStatus = 'ACTIVE' | 'SUSPENDED' | 'CLOSED';
export type MembershipStatus = 'ACTIVE' | 'SUSPENDED' | 'REVOKED';
export type Locale = 'fr' | 'ar' | 'en';

/** Posée par la base à l'insertion, puis fixe. */
type Fixed<T> = ColumnType<T, never, never>;
/** Donnée à l'insertion, puis fixe. */
type Once<T> = ColumnType<T, T, never>;
type Scope = 'TENANT' | 'NODE';

/** Colonnes communes à toute table d'un client. L'identifiant est donné par la base. */
interface TenantTable<Id = string> {
  id: Fixed<Id>;
  tenant_id: Once<TenantId>;
  created_at: Fixed<Date>;
  version: ColumnType<number, never, number>;
}
interface Authored {
  /** NULL : créé par la plateforme. */
  created_by: ColumnType<MembershipId | null, MembershipId | null | undefined, never>;
}

export interface Schema {
  'iam.role': { code: string };
  'iam.role_permission': { role_code: string; permission_code: string };
  'iam.tenant': TenantTable & {
    name: string;
    country_code: Fixed<string>;
    timezone: string;
    currency: Fixed<string>;
    default_locale: Locale;
    status: Fixed<TenantStatus>;
  };
  'iam.tenant_membership': TenantTable<MembershipId> &
    Authored & {
      user_id: Fixed<UserId>;
      status: MembershipStatus;
      locale: Locale | null;
      joined_at: Fixed<Date>;
      revoked_at: Date | null;
    };
  'iam.tenant_member_view': {
    tenant_id: TenantId;
    membership_id: MembershipId;
    display_name: string;
    email: string;
    status: MembershipStatus;
  };
  'iam.role_assignment': TenantTable &
    Authored & {
      membership_id: Once<MembershipId>;
      role_code: Once<string>;
      scope: Once<Scope>;
      org_node_id: Once<OrgNodeId | null>;
      valid_from: ColumnType<Date, Date | undefined, never>;
      valid_to: Generated<Date | null>;
    };
  'iam.invitation': TenantTable & {
    email: Once<string>;
    role_code: Once<string>;
    scope: Once<Scope>;
    org_node_id: Once<OrgNodeId | null>;
    /** Jamais lue : nt_app n'y a aucun droit, nt_worker l'écrit seulement. */
    token_hash: ColumnType<never, never, Buffer>;
    created_by: Once<MembershipId>;
    expires_at: Once<Date>;
    accepted_at: Fixed<Date | null>;
    cancelled_at: ColumnType<Date | null, never, Date>;
  };
  'iam.support_access_grant': TenantTable & {
    user_id: Once<UserId>;
    reason: Once<string>;
    scope: Once<Scope>;
    org_node_id: Once<OrgNodeId | null>;
    granted_by: Once<MembershipId>;
    expires_at: Once<Date>;
    revoked_at: ColumnType<Date | null, never, Date>;
  };
  'org.org_node': TenantTable<OrgNodeId> &
    Authored & {
      type: Once<OrgNodeType>;
      parent_id: OrgNodeId | null;
      parent_type: OrgNodeType | null;
      code: string;
      name: string;
      valid_from: ColumnType<Date, Date | undefined, never>;
      valid_to: Generated<Date | null>;
    };
}
