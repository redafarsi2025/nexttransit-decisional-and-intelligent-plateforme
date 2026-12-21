// Les tables telles que l'application les lit et les écrit. Tenu avec les migrations.
// Les droits réels sont ceux de la base (database/isolation.json), pas ceux de ces types.
import type {
  IngestionBatchId,
  LegalEntityId,
  MembershipId,
  OrgNodeId,
  SourceRecordId,
  SourceSystemId,
  TenantId,
  UserId,
} from '@nexttransit/domain';
import type { ColumnType, Generated } from 'kysely';

export const orgNodeTypes = ['LEGAL_ENTITY', 'BUSINESS_UNIT', 'SITE', 'TEAM'] as const;
export type OrgNodeType = (typeof orgNodeTypes)[number];
export type TenantStatus = 'ACTIVE' | 'SUSPENDED' | 'CLOSED';
export type MembershipStatus = 'ACTIVE' | 'SUSPENDED' | 'REVOKED';
export type Locale = 'fr' | 'ar' | 'en';
export const importKinds = ['ASSET_REGISTER', 'METER_READING'] as const;
export type ImportKind = (typeof importKinds)[number];
export const sourceLevels = ['N0', 'N1', 'N2', 'N3'] as const;
export type SourceLevel = (typeof sourceLevels)[number];
export const batchStatuses = ['RECEIVED', 'MAPPED', 'CHECKED', 'PUBLISHED', 'REJECTED'] as const;
export type BatchStatus = (typeof batchStatuses)[number];
export const recordStatuses = ['RECEIVED', 'VALID', 'WARNING', 'INVALID', 'EXCLUDED', 'PUBLISHED', 'DUPLICATE'] as const;
export type RecordStatus = (typeof recordStatuses)[number];

/** Posée par la base à l'insertion, puis fixe. */
type Fixed<T> = ColumnType<T, never, never>;
/** Donnée à l'insertion, puis fixe. */
type Once<T> = ColumnType<T, T, never>;
/** jsonb : lu comme un objet, écrit en texte JSON (sinon pg enverrait un tableau PostgreSQL). */
type Json<T> = ColumnType<T, string, string>;
/** Posée par la base, jamais par l'application. */
type ByDatabase<T> = ColumnType<T, never, never>;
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
  'org.legal_entity': TenantTable<LegalEntityId> & Authored & { org_node_id: Once<OrgNodeId> };
  'ingest.source_system': TenantTable<SourceSystemId> &
    Authored & {
      name: string;
      kind: Once<'FILE'>;
      source_level: SourceLevel;
      owner_id: MembershipId;
      /** Texte d'intervalle PostgreSQL, par exemple « 7 days ». NULL : aucune cadence fixée. */
      expected_every: string | null;
    };
  'ingest.column_mapping': {
    id: Fixed<string>;
    tenant_id: Once<TenantId>;
    source_id: Once<SourceSystemId>;
    kind: Once<ImportKind>;
    version: Once<number>;
    mapping: ColumnType<unknown, string, never>;
    created_at: Fixed<Date>;
    created_by: Once<MembershipId>;
  };
  'ingest.ingestion_batch': TenantTable<IngestionBatchId> & {
    source_id: Once<SourceSystemId>;
    kind: Once<ImportKind>;
    legal_entity_id: Once<LegalEntityId>;
    site_node_id: Once<OrgNodeId | null>;
    file_name: Once<string>;
    file_hash: Once<Buffer>;
    original: Once<Buffer>;
    delimiter: Once<string>;
    headers: ColumnType<string[], string, never>;
    row_count: Once<number>;
    mapping_version: ColumnType<number | null, never, number>;
    status: ColumnType<BatchStatus, never, BatchStatus>;
    decided_at: ByDatabase<Date | null>;
    decided_by: ColumnType<MembershipId | null, never, MembershipId>;
    rejection_reason: ColumnType<string | null, never, string>;
    accepted_warnings: ColumnType<number | null, never, number>;
    created_by: Once<MembershipId>;
  };
  'ingest.source_record': TenantTable<SourceRecordId> & {
    batch_id: Once<IngestionBatchId>;
    row_number: Once<number>;
    raw: ColumnType<string[], string, never>;
    status: ColumnType<RecordStatus, never, RecordStatus>;
    normalized: ColumnType<Record<string, string> | null, never, string | null>;
    issues: Json<unknown[]>;
    idempotency_key: ColumnType<Buffer | null, never, Buffer | null>;
    excluded_at: ByDatabase<Date | null>;
    excluded_by: ColumnType<MembershipId | null, never, MembershipId>;
    exclusion_reason: ColumnType<string | null, never, string>;
  };
  'ingest.idempotency_ledger': {
    id: Fixed<string>;
    tenant_id: Once<TenantId>;
    source_id: Once<SourceSystemId>;
    key: Once<Buffer>;
    result_ref: Once<SourceRecordId>;
    created_at: Fixed<Date>;
  };
}
