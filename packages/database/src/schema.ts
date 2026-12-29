// Les tables telles que l'application les lit et les écrit. Tenu avec les migrations.
// Les droits réels sont ceux de la base (database/isolation.json), pas ceux de ces types.
import type {
  AttachmentNature,
  AttachmentType,
  AlertDomain,
  AlertEventKind,
  AlertLinkReason,
  AlertOutcome,
  AlertSeverity,
  AlertStatus,
  AlertVerdict,
  DefectDoubleVerdict,
  DocumentNature,
  FieldConflictKind,
  FieldConflictOutcome,
  FieldMove,
  PersonKind,
  PositionSource,
  RuleParameterCode,
  RuleParameters,
  RuleParameterUnit,
} from '@nexttransit/contracts';
import type {
  AlertId,
  AssetAssignmentId,
  AssetClassId,
  AssetDocumentId,
  AssetId,
  AssetMeterId,
  AssetMovementId,
  AttachmentId,
  ContractId,
  DecisionActionId,
  DecisionCaseId,
  DecisionId,
  DecisionOptionId,
  DecisionOutcomeId,
  DefectDoubleId,
  DefectId,
  DeviceId,
  DeviceMappingId,
  DocumentTypeId,
  DowntimeEventId,
  EventId,
  ExpenseCategoryId,
  ExpenseId,
  FieldConflictId,
  IngestionBatchId,
  InspectionId,
  InspectionLimitId,
  InspectionMeasurementId,
  MeasurementPointId,
  KpiResultId,
  LegalEntityId,
  MembershipId,
  MeterReadingId,
  OperationalEntityId,
  OrgNodeId,
  PersonId,
  RuleExceptionId,
  ServicePlanId,
  SourceRecordId,
  SourceSystemId,
  TenantId,
  Locale,
  ThirdPartyId,
  UserId,
  WorkOrderId,
} from '@nexttransit/domain';
import type { ColumnType, Generated } from 'kysely';

export const orgNodeTypes = ['LEGAL_ENTITY', 'BUSINESS_UNIT', 'SITE', 'TEAM'] as const;
export type OrgNodeType = (typeof orgNodeTypes)[number];
export type TenantStatus = 'ACTIVE' | 'SUSPENDED' | 'CLOSED';
export type MembershipStatus = 'ACTIVE' | 'SUSPENDED' | 'REVOKED';
export type { Locale };
export const importKinds = ['ASSET_REGISTER', 'METER_READING', 'EXPENSE', 'THIRD_PARTY', 'CONTRACT'] as const;
export type ImportKind = (typeof importKinds)[number];
export const sourceLevels = ['N0', 'N1', 'N2', 'N3'] as const;
export type SourceLevel = (typeof sourceLevels)[number];
export const batchStatuses = ['RECEIVED', 'MAPPED', 'CHECKED', 'PUBLISHED', 'REJECTED'] as const;
export type BatchStatus = (typeof batchStatuses)[number];
export const recordStatuses = ['RECEIVED', 'VALID', 'WARNING', 'INVALID', 'EXCLUDED', 'PUBLISHED', 'DUPLICATE'] as const;
export type RecordStatus = (typeof recordStatuses)[number];
export const meterKinds = ['KM', 'HOURS', 'CYCLES'] as const;
export type MeterKind = (typeof meterKinds)[number];
export const identifierKinds = ['REGISTRATION', 'CHASSIS', 'SERIAL_NUMBER'] as const;
export type IdentifierKind = (typeof identifierKinds)[number];
export const assetLifecycles = ['DRAFT', 'ACTIVE', 'IN_TRANSFER', 'RETIRED'] as const;
export type AssetLifecycle = (typeof assetLifecycles)[number];
export const readingQualities = ['VALID', 'QUARANTINED'] as const;
export type ReadingQuality = (typeof readingQualities)[number];
export const quarantineReasons = ['DECREASE', 'JUMP'] as const;
export type QuarantineReason = (typeof quarantineReasons)[number];
/** Nature d'un poste de dépense, commune à tous les secteurs ; le nom du poste, lui, appartient au client. */
export const expenseNatures = [
  'FUEL',
  'TYRES_TRACKS',
  'PARTS',
  'EXTERNAL_WORKSHOP',
  'LUBRICANTS',
  'INSURANCE',
  'VEHICLE_TAX',
  'TECHNICAL_INSPECTION',
  'ACCIDENT',
  'FINE',
  'EQUIPMENT_RENTAL',
  'PAYROLL',
  'SUBCONTRACTING',
  'PREMISES',
  'OVERHEAD',
  'OTHER',
] as const;
export type ExpenseNature = (typeof expenseNatures)[number];
export const contractKinds = ['CONTRACT', 'WORKSITE'] as const;
export type ContractKind = (typeof contractKinds)[number];
export const legalNatures = ['COMPANY', 'INDIVIDUAL'] as const;
export type LegalNature = (typeof legalNatures)[number];
export const defectSeverities = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'] as const;
export type DefectSeverity = (typeof defectSeverities)[number];
export const defectStatuses = ['REPORTED', 'TRIAGED', 'LINKED', 'RESOLVED', 'REJECTED'] as const;
export type DefectStatus = (typeof defectStatuses)[number];
export const downtimeCauses = ['BREAKDOWN', 'WORKSHOP_SLOT', 'LEGAL_INSPECTION'] as const;
export type DowntimeCause = (typeof downtimeCauses)[number];
export const workOrderKinds = ['CORRECTIVE', 'PREVENTIVE'] as const;
export type WorkOrderKind = (typeof workOrderKinds)[number];
/** Posé par la base : limite atteinte, seuil d'alerte atteint, dans les limites, aucune limite. */
export type InspectionVerdict = 'NO_LIMIT' | 'OK' | 'WARNING' | 'CRITICAL';
/** Ce qu'un plan d'entretien suit : un compteur, ou le calendrier. */
export type ServiceCriterionKind = MeterKind | 'DAYS';
export const workOrderStatuses = [
  'PROPOSED',
  'APPROVED',
  'WAITING_PARTS',
  'IN_PROGRESS',
  'TO_VERIFY',
  'CLOSED',
  'CANCELLED',
] as const;
export type WorkOrderStatus = (typeof workOrderStatuses)[number];
export const causalConfidences = ['UNKNOWN', 'POSSIBLE', 'SUPPORTED', 'CONFIRMED'] as const;
export type CausalConfidence = (typeof causalConfidences)[number];
export const decisionCaseStatuses = ['OPEN', 'PREPARED', 'DECIDED', 'ABSTAINED', 'DROPPED'] as const;
export type DecisionCaseStatus = (typeof decisionCaseStatuses)[number];
export const evidenceKinds = ['DEFECT', 'DOWNTIME', 'STATEMENT', 'CONTRACT', 'INDICATOR', 'ALERT'] as const;
export type EvidenceKind = (typeof evidenceKinds)[number];
export const evidenceReliabilities = ['LOW', 'MEDIUM'] as const;
export type EvidenceReliability = (typeof evidenceReliabilities)[number];
export const decisionStrengths = ['WEAK', 'MEDIUM', 'STRONG'] as const;
export type DecisionStrength = (typeof decisionStrengths)[number];
export const actionStatuses = ['OPEN', 'DONE', 'CANCELLED'] as const;
export type ActionStatus = (typeof actionStatuses)[number];
export const actionProofKinds = ['WORK_ORDER', 'EXPENSE', 'CONTRACT', 'FILE', 'STATEMENT'] as const;
export type ActionProofKind = (typeof actionProofKinds)[number];
export const actionEventKinds = ['PLANNED', 'REASSIGNED', 'RESCHEDULED', 'DONE', 'CANCELLED'] as const;
export type ActionEventKind = (typeof actionEventKinds)[number];
export const outcomeResults = ['CONFIRMED', 'NOT_CONFIRMED', 'NOT_MEASURABLE'] as const;
export type OutcomeResult = (typeof outcomeResults)[number];
export const decisionOptionKinds = ['INSPECT', 'ACT', 'DO_NOTHING'] as const;
export type DecisionOptionKind = (typeof decisionOptionKinds)[number];
export const decisionKinds = ['CHOICE', 'ABSTENTION'] as const;
export type DecisionKind = (typeof decisionKinds)[number];

/** Posée par la base à l'insertion, puis fixe. */
type Fixed<T> = ColumnType<T, never, never>;
/** Donnée à l'insertion, puis fixe. */
type Once<T> = ColumnType<T, T, never>;
/** jsonb : lu comme un objet, écrit en texte JSON (sinon pg enverrait un tableau PostgreSQL). */
type Json<T> = ColumnType<T, string, string>;
/** Une ligne de coût d'une option, telle que la base l'écrit ; montant `null` : non estimé. */
export type OptionCostLine =
  | { kind: 'EXPENSE' | 'RECOVERY'; label: string; amount: string | null; currency: string }
  | {
      kind: 'STOP';
      days: string | null;
      /** Le coût d'une journée d'arrêt ce jour-là ; `null` : aucun n'est réglé. */
      daily: { amount: string; currency: string; validFrom: string; scope: 'ASSET' | 'CLASS' } | null;
      amount: string | null;
    };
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

/** Colonnes de l'enveloppe d'un événement (document maître, §8.1), sans le transport. */
interface EventColumns {
  event_type: string;
  schema_version: number;
  idempotency_key: string;
  occurred_at: Date;
  legal_entity_id: string | null;
  org_scope: OrgNodeId | null;
  source_module: string;
  aggregate_type: string;
  aggregate_id: string;
  aggregate_version: number;
  actor_id: UserId | null;
  system_actor: string | null;
  actor_role: string | null;
  source_channel: string;
  correlation_id: string;
  causation_id: EventId | null;
  workflow_id: string | null;
  source_record_id: string | null;
  source_level: string | null;
  ingestion_batch_id: string | null;
  evidence_ids: string[];
  quality_status: string | null;
  payload: unknown;
}
/** Une table en ajout seul : rien ne se modifie après l'insertion. */
type AppendOnly<T> = { [K in keyof T]: ColumnType<T[K], T[K], never> };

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
  'org.operational_entity': TenantTable<OperationalEntityId> &
    Authored & {
      entity_type: Once<string>;
      org_node_id: OrgNodeId;
      label: string;
    };
  'org.entity_relation': TenantTable &
    Authored & {
      from_id: Once<string>;
      to_id: Once<string>;
      relation_type: Once<string>;
      valid_from: ColumnType<Date, Date | undefined, never>;
      valid_to: Generated<Date | null>;
    };
  'assets.asset_class': TenantTable<AssetClassId> &
    Authored & {
      code: Once<string>;
      name: Once<string>;
      required_identifiers: ColumnType<IdentifierKind[], IdentifierKind[] | undefined, never>;
    };
  'assets.asset_class_meter': {
    id: Fixed<string>;
    tenant_id: Once<TenantId>;
    class_id: Once<AssetClassId>;
    kind: Once<MeterKind>;
    /** Décimale exacte, en texte. NULL : aucune limite donnée par le client ; il la règle quand il la connaît. */
    max_daily_usage: ColumnType<string | null, string | null | undefined, string | null>;
    created_at: Fixed<Date>;
    created_by: ColumnType<MembershipId | null, MembershipId | null | undefined, never>;
  };
  'assets.asset': TenantTable<AssetId> &
    Authored & {
      entity_id: Once<OperationalEntityId>;
      class_id: Once<AssetClassId>;
      internal_code: Once<string>;
      lifecycle: ColumnType<AssetLifecycle, never, AssetLifecycle>;
      make: Once<string | null>;
      model: Once<string | null>;
      model_year: Once<number | null>;
      /** Date « AAAA-MM-JJ » à l'écriture ; à relire en texte (to_char), pas en Date JavaScript. */
      commissioned_on: ColumnType<Date | null, string | null | undefined, never>;
      source_record_id: Once<SourceRecordId | null>;
      /** Jour de sortie du parc dit par le client, donné avec le passage à RETIRED. NULL : inconnu. */
      exited_on: ColumnType<Date | null, never, string | null>;
      /** Première activation ; NULL : brouillon. La disponibilité se compte à partir d'elle (2.6). */
      activated_at: ByDatabase<Date | null>;
      retired_at: ByDatabase<Date | null>;
    };
  'assets.asset_identifier': {
    id: Fixed<string>;
    tenant_id: Once<TenantId>;
    asset_id: Once<AssetId>;
    kind: Once<IdentifierKind>;
    value_normalized: Once<string>;
    valid_from: Fixed<Date>;
    valid_to: Fixed<Date | null>;
    created_at: Fixed<Date>;
    created_by: ColumnType<MembershipId | null, MembershipId | null | undefined, never>;
  };
  'assets.asset_meter': {
    id: Fixed<AssetMeterId>;
    tenant_id: Once<TenantId>;
    asset_id: Once<AssetId>;
    class_id: Once<AssetClassId>;
    kind: Once<MeterKind>;
    unit_code: ByDatabase<string>;
    created_at: Fixed<Date>;
    created_by: ColumnType<MembershipId | null, MembershipId | null | undefined, never>;
  };
  'assets.meter_reading': {
    id: Fixed<MeterReadingId>;
    tenant_id: Once<TenantId>;
    asset_meter_id: Once<AssetMeterId>;
    unit_code: Once<string>;
    /** Décimale exacte, en texte. */
    value: Once<string>;
    read_at: Once<Date>;
    source_level: Once<SourceLevel>;
    source_id: Once<SourceSystemId | null>;
    source_record_id: Once<SourceRecordId | null>;
    quality: ByDatabase<ReadingQuality>;
    quality_reason: ByDatabase<QuarantineReason | null>;
    created_at: Fixed<Date>;
    created_by: ColumnType<MembershipId | null, MembershipId | null | undefined, never>;
  };
  'assets.expense_category': TenantTable<ExpenseCategoryId> &
    Authored & {
      nature: Once<ExpenseNature>;
      name: Once<string>;
      /** Forme de comparaison du nom (assets.match_key). */
      name_key: ByDatabase<string>;
      closed_at: ByDatabase<Date | null>;
      closed_by: ColumnType<MembershipId | null, never, MembershipId>;
    };
  'assets.expense_reference_price': TenantTable &
    Authored & {
      category_id: Once<ExpenseCategoryId>;
      currency: Once<string>;
      valid_from: Once<string>;
      /** Décimales exactes, en texte. */
      unit_price: string;
      tolerance_percent: string;
    };
  /** Une personne nommée : seulement si le client l'a permis (`org.person_policy`). */
  'org.person': TenantTable<PersonId> &
    Authored & {
      display_name: string;
      kind: PersonKind;
      employer: string | null;
      closed_at: ByDatabase<Date | null>;
      closed_by: ColumnType<MembershipId | null, never, MembershipId>;
    };
  /** En ajout seul : la dernière ligne vaut. Aucune ligne : aucune personne ne peut être nommée. */
  'org.person_policy': {
    id: Fixed<string>;
    tenant_id: Once<TenantId>;
    people_allowed: Once<boolean>;
    legal_reference: Once<string | null>;
    created_at: Fixed<Date>;
    created_by: Once<MembershipId>;
  };
  'assets.document_type': {
    id: Fixed<DocumentTypeId>;
    tenant_id: Once<TenantId>;
    nature: Once<DocumentNature>;
    name: Once<string>;
    /** NULL : préavis pas réglé, « bientôt » ne se juge pas. */
    notice_days: number | null;
    created_at: Fixed<Date>;
    created_by: Once<MembershipId>;
    closed_at: ByDatabase<Date | null>;
    closed_by: ColumnType<MembershipId | null, never, MembershipId>;
  };
  'assets.document_requirement': {
    id: Fixed<string>;
    tenant_id: Once<TenantId>;
    class_id: Once<AssetClassId>;
    type_id: Once<DocumentTypeId>;
    created_at: Fixed<Date>;
    created_by: Once<MembershipId>;
    ended_at: ByDatabase<Date | null>;
    ended_by: ColumnType<MembershipId | null, never, MembershipId>;
  };
  'assets.asset_document': {
    id: Fixed<AssetDocumentId>;
    tenant_id: Once<TenantId>;
    asset_id: Once<AssetId>;
    type_id: Once<DocumentTypeId>;
    reference: Once<string | null>;
    issuer: Once<string | null>;
    /** Jours « AAAA-MM-JJ » à l'écriture ; à relire en texte (to_char). NULL : inconnu. */
    valid_from: Once<string | null>;
    expires_on: Once<string | null>;
    without_expiry: Once<boolean>;
    created_at: Fixed<Date>;
    created_by: Once<MembershipId>;
    withdrawn_at: ByDatabase<Date | null>;
    withdrawn_by: ColumnType<MembershipId | null, never, MembershipId>;
    withdrawn_reason: ColumnType<string | null, never, string>;
  };
  'assets.asset_movement': {
    id: Fixed<AssetMovementId>;
    tenant_id: Once<TenantId>;
    asset_id: Once<AssetId>;
    from_node_id: Once<OrgNodeId>;
    to_node_id: Once<OrgNodeId>;
    departed_at: Once<Date>;
    reason: Once<string | null>;
    created_at: Fixed<Date>;
    created_by: Once<MembershipId>;
    arrived_at: ColumnType<Date | null, never, Date>;
    received_at: ByDatabase<Date | null>;
    received_by: ColumnType<MembershipId | null, never, MembershipId>;
    cancelled_at: ByDatabase<Date | null>;
    cancelled_by: ColumnType<MembershipId | null, never, MembershipId>;
    cancel_reason: ColumnType<string | null, never, string>;
  };
  /** Une personne ou une équipe, jamais les deux. */
  'assets.asset_assignment': {
    id: Fixed<AssetAssignmentId>;
    tenant_id: Once<TenantId>;
    asset_id: Once<AssetId>;
    person_id: Once<PersonId | null>;
    team_node_id: Once<OrgNodeId | null>;
    starts_at: Once<Date>;
    ends_at: Date | null;
    ended_by: MembershipId | null;
    created_at: Fixed<Date>;
    created_by: Once<MembershipId>;
    voided_at: ByDatabase<Date | null>;
    voided_by: ColumnType<MembershipId | null, never, MembershipId>;
    void_reason: ColumnType<string | null, never, string>;
  };
  /** En ajout seul : à chaque jour, la dernière ligne écrite vaut. */
  'assets.fuel_setting': {
    id: Fixed<string>;
    tenant_id: Once<TenantId>;
    asset_id: Once<AssetId>;
    valid_from: Once<string>;
    /** Décimales exactes, en texte. NULL : pas réglé. */
    tank_litres: Once<string | null>;
    meter_kind: Once<Exclude<MeterKind, 'CYCLES'> | null>;
    reference: Once<string | null>;
    margin_percent: Once<string | null>;
    limit_litres: Once<string | null>;
    created_at: Fixed<Date>;
    created_by: Once<MembershipId>;
  };
  /** En ajout seul : la dernière ligne vaut. */
  'assets.expense_setting': {
    id: Fixed<string>;
    tenant_id: Once<TenantId>;
    /** NULL : règle du doublon en attente de réglage. */
    duplicate_window_days: Once<number | null>;
    created_at: Fixed<Date>;
    created_by: ColumnType<MembershipId | null, MembershipId | null | undefined, never>;
  };
  'assets.expense': TenantTable<ExpenseId> & {
    /** Date « AAAA-MM-JJ » à l'écriture ; à relire en texte (to_char), pas en Date JavaScript. */
    spent_on: ColumnType<Date, string, never>;
    category_id: Once<ExpenseCategoryId>;
    org_node_id: Once<OrgNodeId>;
    asset_id: Once<AssetId | null>;
    contract_code: Once<string | null>;
    /** Montant, quantités et compteurs : décimales exactes, en texte. */
    amount: Once<string>;
    currency: Once<string>;
    quantity: Once<string | null>;
    litres: Once<string | null>;
    full_tank: Once<boolean | null>;
    periodic: Once<boolean | null>;
    km_value: Once<string | null>;
    km_issue: ByDatabase<QuarantineReason | null>;
    hours_value: Once<string | null>;
    hours_issue: ByDatabase<QuarantineReason | null>;
    supplier: Once<string | null>;
    supplier_key: ByDatabase<string | null>;
    invoice_number: Once<string | null>;
    source_level: Once<SourceLevel>;
    source_id: Once<SourceSystemId | null>;
    source_record_id: Once<SourceRecordId | null>;
    accepted_issues: ColumnType<string[], string[] | undefined, never>;
    cancelled_at: ByDatabase<Date | null>;
    cancelled_by: ColumnType<MembershipId | null, never, MembershipId>;
    cancel_reason: ColumnType<string | null, never, string>;
    created_by: Once<MembershipId>;
  };
  'commercial.third_party': {
    id: Fixed<ThirdPartyId>;
    tenant_id: Once<TenantId>;
    code: Once<string>;
    name: string;
    /** Forme de comparaison du nom (assets.match_key), la même que celle du fournisseur d'une dépense. */
    name_key: ByDatabase<string>;
    is_customer: boolean;
    is_supplier: boolean;
    /** NULL : non dit, protégé comme une personne physique. */
    legal_nature: LegalNature | null;
    source_record_id: Once<SourceRecordId | null>;
    closed_at: ByDatabase<Date | null>;
    closed_by: ColumnType<MembershipId | null, never, MembershipId | null>;
    created_at: Fixed<Date>;
    created_by: Once<MembershipId>;
    version: ByDatabase<number>;
  };
  'commercial.contract': {
    id: Fixed<ContractId>;
    tenant_id: Once<TenantId>;
    entity_id: Once<OperationalEntityId>;
    kind: ContractKind;
    code: Once<string>;
    title: string;
    customer_id: ThirdPartyId | null;
    supplier_id: ThirdPartyId | null;
    /** Dates « AAAA-MM-JJ » à l'écriture ; à relire en texte (to_char). */
    starts_on: ColumnType<Date | null, string | null, string | null>;
    ends_on: ColumnType<Date | null, string | null, string | null>;
    /** Décimale exacte, en texte. */
    agreed_amount: string | null;
    currency: string | null;
    signed_on: ColumnType<Date | null, string | null, string | null>;
    document_ref: string | null;
    source_record_id: Once<SourceRecordId | null>;
    created_by: Once<MembershipId>;
    updated_by: ColumnType<MembershipId, never, MembershipId>;
    /** Toutes les personnes qui ont écrit la fiche, tenues par la base : aucune d'elles ne la confirme. */
    written_by: ByDatabase<MembershipId[]>;
    confirmed_at: ByDatabase<Date | null>;
    confirmed_by: ColumnType<MembershipId | null, never, MembershipId>;
    closed_at: ByDatabase<Date | null>;
    closed_by: ColumnType<MembershipId | null, never, MembershipId | null>;
    created_at: Fixed<Date>;
    version: ByDatabase<number>;
  };
  /** Définitions communes à tous les clients, écrites par les migrations seulement. */
  'kpi.kpi_definition': {
    code: Fixed<string>;
    domain: Fixed<string>;
    steward: Fixed<string>;
    unit: Fixed<string>;
    direction: Fixed<string>;
    nature: Fixed<string>;
    aggregation: Fixed<string>;
    subjects: Fixed<string[]>;
    permissions: Fixed<string[]>;
    accepts_target: Fixed<boolean>;
    highlighted: Fixed<boolean>;
    position: Fixed<number>;
  };
  'kpi.kpi_version': {
    kpi_code: Fixed<string>;
    version: Fixed<number>;
    since: Fixed<Date>;
    assumption: Fixed<string | null>;
  };
  'kpi.kpi_setting': {
    id: Fixed<string>;
    tenant_id: Once<TenantId>;
    kpi_code: Once<string>;
    /** Décimale exacte, en texte. */
    target: Once<string | null>;
    responsible_id: Once<MembershipId | null>;
    created_at: Fixed<Date>;
    created_by: Once<MembershipId>;
  };
  'kpi.kpi_result': {
    id: Fixed<KpiResultId>;
    tenant_id: Once<TenantId>;
    kpi_code: Once<string>;
    kpi_version: Once<number>;
    entity_id: Once<OperationalEntityId | null>;
    org_node_id: Once<OrgNodeId | null>;
    first_day: ColumnType<Date, string, never>;
    last_day: ColumnType<Date, string, never>;
    period_from: Once<Date>;
    period_to: Once<Date>;
    currency: Once<string | null>;
    per_unit: Once<string | null>;
    status: Once<'COMPUTED' | 'INSUFFICIENT_DATA'>;
    missing: Once<string | null>;
    value: Once<string | null>;
    numerator: Once<string | null>;
    denominator: Once<string | null>;
    target: Once<string | null>;
    gaps: ColumnType<unknown[], string, never>;
    line_count: Once<number>;
    computed_at: Fixed<Date>;
    computed_by: Once<MembershipId>;
  };
  'kpi.kpi_input_link': {
    id: Fixed<string>;
    tenant_id: Once<TenantId>;
    result_id: Once<KpiResultId>;
    position: Once<number>;
    counted: Once<boolean>;
    reason: Once<string>;
    record_type: Once<string>;
    record_id: Once<string | null>;
    parent_id: Once<string | null>;
    label: Once<string>;
    org_node_id: Once<OrgNodeId>;
    place: Once<string>;
    day: ColumnType<Date | null, string | null, never>;
    started_at: Once<Date | null>;
    ended_at: Once<Date | null>;
    quantity: Once<string | null>;
    unit: Once<string | null>;
    currency: Once<string | null>;
    base: Once<string | null>;
    origin: Once<string | null>;
  };
  /** Listes communes à tous les clients, écrites par les migrations seulement. Un code se retire, il ne s'efface pas. */
  'packs.taxonomy_item': {
    taxonomy: Fixed<string>;
    code: Fixed<string>;
    parent_code: Fixed<string | null>;
    position: Fixed<number>;
    label_fr: Fixed<string>;
    label_ar: Fixed<string>;
    label_en: Fixed<string>;
    examples_fr: Fixed<string | null>;
    examples_ar: Fixed<string | null>;
    examples_en: Fixed<string | null>;
    retired_at: Fixed<Date | null>;
  };
  'maintenance.defect': {
    id: Fixed<DefectId>;
    tenant_id: Once<TenantId>;
    asset_id: Once<AssetId>;
    reported_severity: Once<DefectSeverity>;
    severity: ColumnType<DefectSeverity, DefectSeverity, DefectSeverity>;
    /** Système touché, de la liste ASSET_SYSTEM ; NULL : non précisé. Change au tri seulement. */
    system_code: ColumnType<string | null, string | null, string | null>;
    system_taxonomy: Fixed<'ASSET_SYSTEM'>;
    description: Once<string>;
    observed_at: Once<Date>;
    reported_by: Once<MembershipId>;
    reported_at: Fixed<Date>;
    status: ColumnType<DefectStatus, never, DefectStatus>;
    triaged_by: ColumnType<MembershipId | null, never, MembershipId>;
    /** Posée par la base à chaque tri. */
    triaged_at: ByDatabase<Date | null>;
    rejection_reason: ColumnType<string | null, never, string | null>;
    /** Motif du changement en cours : la base le range dans l'historique et la remet à NULL. */
    triage_reason: ColumnType<null, never, string | null>;
    /** L'ordre de travail auquel l'anomalie est rattachée ; posé par le module, rendu au tri par la base. */
    work_order_id: ColumnType<WorkOrderId | null, never, WorkOrderId | null>;
    created_at: Fixed<Date>;
    version: ByDatabase<number>;
  };
  'maintenance.defect_transition': {
    id: Fixed<string>;
    tenant_id: Fixed<TenantId>;
    defect_id: Fixed<DefectId>;
    from_status: Fixed<DefectStatus>;
    to_status: Fixed<DefectStatus>;
    from_severity: Fixed<DefectSeverity>;
    to_severity: Fixed<DefectSeverity>;
    from_system_code: Fixed<string | null>;
    to_system_code: Fixed<string | null>;
    actor_id: Fixed<MembershipId>;
    at: Fixed<Date>;
    reason: Fixed<string | null>;
  };
  'maintenance.downtime_event': {
    id: Fixed<DowntimeEventId>;
    tenant_id: Once<TenantId>;
    asset_id: Once<AssetId>;
    cause: Once<DowntimeCause>;
    planned: ByDatabase<boolean>;
    started_at: Once<Date>;
    planned_end_at: Once<Date | null>;
    ended_at: ColumnType<Date | null, never, Date>;
    defect_id: Once<DefectId | null>;
    note: Once<string | null>;
    declared_by: Once<MembershipId>;
    ended_by: ColumnType<MembershipId | null, never, MembershipId>;
    end_note: ColumnType<string | null, never, string | null>;
    created_at: Fixed<Date>;
    version: ByDatabase<number>;
  };
  /** Coût d'une journée d'arrêt, en ajout seul : pour une classe ou pour un actif, l'un des deux. */
  'maintenance.downtime_rate': {
    id: Fixed<string>;
    tenant_id: Once<TenantId>;
    class_id: Once<AssetClassId | null>;
    asset_id: Once<AssetId | null>;
    /** Date « AAAA-MM-JJ » à l'écriture ; à relire en texte (to_char), pas en Date JavaScript. */
    valid_from: ColumnType<Date, string, never>;
    /** Décimale exacte, en texte ; NULL : retiré à partir de ce jour. */
    daily_cost: Once<string | null>;
    currency: Once<string | null>;
    created_at: Fixed<Date>;
    created_by: Once<MembershipId>;
  };
  /** Ce que le client mesure sur une classe d'actifs : un endroit, une façon, une unité. */
  'maintenance.measurement_point': {
    id: Fixed<MeasurementPointId>;
    tenant_id: Once<TenantId>;
    class_id: Once<AssetClassId>;
    system_code: Once<string | null>;
    system_taxonomy: Fixed<'ASSET_SYSTEM'>;
    name: Once<string>;
    position: Once<string | null>;
    method: Once<string>;
    conditions: Once<string | null>;
    unit_code: Once<string>;
    unit_taxonomy: Fixed<'MEASUREMENT_UNIT'>;
    created_by: Once<MembershipId>;
    created_at: Fixed<Date>;
    retired_by: ColumnType<MembershipId | null, never, MembershipId>;
    retired_at: ColumnType<Date | null, never, Date>;
  };
  /** Réglage d'un point, en ajout seul : la dernière ligne écrite vaut. Sans actif : toute la classe. */
  'maintenance.inspection_limit': {
    id: Fixed<InspectionLimitId>;
    tenant_id: Once<TenantId>;
    point_id: Once<MeasurementPointId>;
    asset_id: Once<AssetId | null>;
    /** Cet actif reprend les limites de sa classe. */
    back_to_class: Once<boolean>;
    /** Décimales exactes, en texte, dans l'unité du point. */
    low_limit: Once<string | null>;
    low_warning: Once<string | null>;
    high_warning: Once<string | null>;
    high_limit: Once<string | null>;
    reading_error: Once<string | null>;
    validity_days: Once<number | null>;
    created_by: Once<MembershipId>;
    created_at: Fixed<Date>;
  };
  'maintenance.inspection': {
    id: Fixed<InspectionId>;
    tenant_id: Once<TenantId>;
    asset_id: Once<AssetId>;
    inspected_at: Once<Date>;
    note: Once<string | null>;
    recorded_by: Once<MembershipId>;
    recorded_at: Fixed<Date>;
  };
  'maintenance.inspection_measurement': {
    id: Fixed<InspectionMeasurementId>;
    tenant_id: Once<TenantId>;
    inspection_id: Once<InspectionId>;
    asset_id: Once<AssetId>;
    point_id: Once<MeasurementPointId>;
    value: Once<string>;
    /** La mesure écartée que celle-ci corrige. */
    replaces_id: Once<InspectionMeasurementId | null>;
    /** Posés par la base : l'heure de l'inspection, la limite en vigueur et le jugement. */
    measured_at: Fixed<Date>;
    limit_id: Fixed<InspectionLimitId | null>;
    verdict: Fixed<InspectionVerdict>;
    recorded_by: Once<MembershipId>;
    recorded_at: Fixed<Date>;
    discarded_by: ColumnType<MembershipId | null, never, MembershipId>;
    discarded_at: ColumnType<Date | null, never, Date>;
    discard_reason: ColumnType<string | null, never, string>;
  };
  /** Changement fait sans réseau sur une version dépassée : une personne choisit. */
  'maintenance.field_conflict': {
    id: Fixed<FieldConflictId>;
    tenant_id: Once<TenantId>;
    kind: Once<FieldConflictKind>;
    asset_id: Once<AssetId>;
    defect_id: Once<DefectId | null>;
    work_order_id: Once<WorkOrderId | null>;
    requested_status: Once<FieldMove | null>;
    seen_status: Once<WorkOrderStatus | null>;
    found_status: Once<WorkOrderStatus | null>;
    happened_at: Once<Date>;
    time_doubtful: Once<boolean>;
    reported_by: Once<MembershipId>;
    reported_at: Fixed<Date>;
    outcome: ColumnType<FieldConflictOutcome | null, never, FieldConflictOutcome>;
    settled_by: ColumnType<MembershipId | null, never, MembershipId>;
    settled_at: ByDatabase<Date | null>;
  };
  /** Deux anomalies qui racontent peut-être la même panne. */
  'maintenance.defect_double': {
    id: Fixed<DefectDoubleId>;
    tenant_id: Once<TenantId>;
    asset_id: Once<AssetId>;
    defect_id: Once<DefectId>;
    other_id: Once<DefectId>;
    detected_at: Fixed<Date>;
    verdict: ColumnType<DefectDoubleVerdict | null, never, DefectDoubleVerdict>;
    settled_by: ColumnType<MembershipId | null, never, MembershipId>;
    settled_at: ByDatabase<Date | null>;
  };
  'maintenance.work_order': {
    id: Fixed<WorkOrderId>;
    tenant_id: Once<TenantId>;
    /** Posé par la base : numéro suivant du client. */
    number: ByDatabase<number>;
    asset_id: Once<AssetId>;
    kind: Once<WorkOrderKind>;
    description: Once<string>;
    status: ColumnType<WorkOrderStatus, never, WorkOrderStatus>;
    proposed_by: Once<MembershipId>;
    proposed_at: Fixed<Date>;
    /** Posé par la base à la création (celui qui propose), puis par chaque changement d'état. */
    status_by: ColumnType<MembershipId, never, MembershipId>;
    /** Motif du changement en cours : la base le range dans l'historique et la remet à NULL. */
    status_reason: ColumnType<null, never, string | null>;
    no_parts_reason: ColumnType<string | null, never, string>;
    no_parts_by: ColumnType<MembershipId | null, never, MembershipId>;
    closed_at: ByDatabase<Date | null>;
    created_at: Fixed<Date>;
    version: ByDatabase<number>;
  };
  'maintenance.work_order_transition': {
    id: Fixed<string>;
    tenant_id: Fixed<TenantId>;
    work_order_id: Fixed<WorkOrderId>;
    from_status: Fixed<WorkOrderStatus | null>;
    to_status: Fixed<WorkOrderStatus>;
    actor_id: Fixed<MembershipId>;
    at: Fixed<Date>;
    reason: Fixed<string | null>;
  };
  'maintenance.labour_entry': {
    id: Fixed<string>;
    tenant_id: Once<TenantId>;
    work_order_id: Once<WorkOrderId>;
    started_at: Once<Date>;
    ended_at: Once<Date>;
    recorded_by: Once<MembershipId>;
    created_at: Fixed<Date>;
  };
  'maintenance.part_requirement': {
    id: Fixed<string>;
    tenant_id: Once<TenantId>;
    work_order_id: Once<WorkOrderId>;
    designation: Once<string>;
    /** Décimale exacte, lue en texte. */
    quantity: Once<string>;
    supplier: Once<string | null>;
    supply: Fixed<'MANUAL'>;
    recorded_by: Once<MembershipId>;
    created_at: Fixed<Date>;
  };
  'maintenance.repair_finding': {
    id: Fixed<string>;
    tenant_id: Once<TenantId>;
    work_order_id: Once<WorkOrderId>;
    cause: Once<string>;
    causal_confidence: Once<CausalConfidence>;
    /** Système réparé, de la liste ASSET_SYSTEM ; NULL : non précisé. */
    system_code: Once<string | null>;
    system_taxonomy: Fixed<'ASSET_SYSTEM'>;
    recorded_by: Once<MembershipId>;
    created_at: Fixed<Date>;
  };
  'maintenance.technical_release': {
    id: Fixed<string>;
    tenant_id: Once<TenantId>;
    work_order_id: Once<WorkOrderId>;
    signed_by: Once<MembershipId>;
    /** Posée par la base : l'heure de la signature. */
    signed_at: Fixed<Date>;
    exception_reason: Once<string | null>;
    note: Once<string | null>;
  };
  /** Plan d'entretien, pour une classe ou pour un actif : l'un des deux. Une modification ajoute une version. */
  'maintenance.service_plan': {
    id: Fixed<ServicePlanId>;
    tenant_id: Once<TenantId>;
    class_id: Once<AssetClassId | null>;
    asset_id: Once<AssetId | null>;
    /** Le plan de la classe que celui-ci remplace pour ce seul actif. */
    replaces_id: Once<ServicePlanId | null>;
    name: ColumnType<string, string, string>;
    work: ColumnType<string, string, string>;
    system_code: ColumnType<string | null, string | null, string | null>;
    system_taxonomy: Fixed<'ASSET_SYSTEM'>;
    version: ByDatabase<number>;
    created_by: Once<MembershipId>;
    created_at: Fixed<Date>;
    changed_by: ColumnType<MembershipId, MembershipId, MembershipId>;
    changed_at: Fixed<Date>;
    retired_at: ColumnType<Date | null, never, Date>;
  };
  'maintenance.service_plan_criterion': {
    id: Fixed<string>;
    tenant_id: Once<TenantId>;
    plan_id: Once<ServicePlanId>;
    /** Posée par la base : la version du plan au moment de l'écriture. */
    plan_version: Fixed<number>;
    kind: Once<ServiceCriterionKind>;
    /** Décimales exactes, en texte, dans l'unité du genre. */
    interval_value: Once<string>;
    notice: Once<string>;
    tolerance: Once<string>;
  };
  /** Dernier entretien connu, en ajout seul : la dernière ligne écrite vaut. Sans jour : inconnu. */
  'maintenance.service_baseline': {
    id: Fixed<string>;
    tenant_id: Once<TenantId>;
    plan_id: Once<ServicePlanId>;
    asset_id: Once<AssetId>;
    /** Dates « AAAA-MM-JJ » à l'écriture ; à relire en texte (to_char). */
    done_on: ColumnType<Date | null, string | null, never>;
    km_value: Once<string | null>;
    km_on: ColumnType<Date | null, string | null, never>;
    hours_value: Once<string | null>;
    hours_on: ColumnType<Date | null, string | null, never>;
    cycles_value: Once<string | null>;
    cycles_on: ColumnType<Date | null, string | null, never>;
    /** WORK_ORDER : écrit par la clôture d'un ordre, jamais par le module. */
    source: ByDatabase<'DECLARED' | 'WORK_ORDER'>;
    work_order_id: Fixed<WorkOrderId | null>;
    created_by: Once<MembershipId>;
    created_at: Fixed<Date>;
  };
  'maintenance.work_order_service': {
    id: Fixed<string>;
    tenant_id: Once<TenantId>;
    work_order_id: Once<WorkOrderId>;
    asset_id: Once<AssetId>;
    plan_id: Once<ServicePlanId>;
    /** Le plan tel qu'il était à l'écriture de l'ordre, posé par la base. */
    plan_version: Fixed<number>;
    plan_name: Fixed<string>;
    plan_work: Fixed<string>;
    created_at: Fixed<Date>;
  };
  /** Réglage du calcul des échéances, en ajout seul : la dernière ligne écrite vaut ; aucune : rien n'est supposé. */
  'maintenance.service_setting': {
    id: Fixed<string>;
    tenant_id: Once<TenantId>;
    usage_days: Once<number>;
    created_by: Once<MembershipId>;
    created_at: Fixed<Date>;
  };
  /** Échéance traitée par un ordre, un critère par ligne, écrite par la base à la clôture. */
  'maintenance.due_item': {
    id: Fixed<string>;
    tenant_id: Fixed<TenantId>;
    plan_id: Fixed<ServicePlanId>;
    plan_version: Fixed<number>;
    asset_id: Fixed<AssetId>;
    work_order_id: Fixed<WorkOrderId>;
    kind: Fixed<ServiceCriterionKind>;
    interval_value: Fixed<string>;
    tolerance: Fixed<string>;
    reference_value: Fixed<string | null>;
    reference_on: Fixed<Date>;
    done_value: Fixed<string | null>;
    done_on: Fixed<Date>;
    /** Le compteur a été lu pendant l'ordre. */
    done_exact: Fixed<boolean>;
    /** NULL : on ne sait pas, le compteur date d'avant l'ordre ou manque. */
    within_tolerance: Fixed<boolean | null>;
    completed_at: Fixed<Date>;
  };
  /** Règles et versions communes à tous les clients, écrites par les migrations seulement. */
  'decision.rule': {
    code: Fixed<string>;
    domain: Fixed<AlertDomain>;
    source: Fixed<'ENGINE' | 'PERSON'>;
    permissions: Fixed<string[]>;
    suggested_severity: Fixed<AlertSeverity>;
    raises: Fixed<boolean>;
    position: Fixed<number>;
  };
  'decision.rule_version': { rule_code: Fixed<string>; version: Fixed<number>; since: Fixed<Date> };
  /** Ce qu'une règle demande au client de régler ; les bornes gardent la saisie, sans être un seuil métier. */
  'decision.rule_parameter': {
    rule_code: Fixed<string>;
    code: Fixed<RuleParameterCode>;
    unit: Fixed<RuleParameterUnit>;
    minimum: Fixed<string>;
    maximum: Fixed<string>;
    choice: Fixed<string>;
    position: Fixed<number>;
  };
  'decision.alert_policy': {
    id: Fixed<string>;
    tenant_id: Once<TenantId>;
    critical_hours: Once<number>;
    high_days: Once<number>;
    medium_days: Once<number>;
    rest_days: Once<number[]>;
    critical_budget: Once<number>;
    created_at: Fixed<Date>;
    created_by: Once<MembershipId>;
  };
  'decision.rule_setting': {
    id: Fixed<string>;
    tenant_id: Once<TenantId>;
    rule_code: Once<string>;
    mode: Once<'OBSERVATION' | 'ACTIVE'>;
    severity: Once<AlertSeverity | null>;
    responsible_id: Once<MembershipId | null>;
    escalation_id: Once<MembershipId | null>;
    wait_days: Once<number>;
    /** Décimales exactes, en texte, par code de `rule_parameter`. */
    parameters: ColumnType<RuleParameters, string | undefined, never>;
    created_at: Fixed<Date>;
    created_by: Once<MembershipId>;
  };
  'decision.rule_run': {
    id: Fixed<string>;
    tenant_id: Once<TenantId>;
    rule_code: Once<string>;
    ran_at: ColumnType<Date, unknown, unknown>;
    succeeded_at: ColumnType<Date | null, unknown, unknown>;
    status: 'OK' | 'ERROR';
    failing: number;
    insufficient: number;
  };
  'decision.rule_exception': {
    id: Fixed<RuleExceptionId>;
    tenant_id: Once<TenantId>;
    rule_code: Once<string>;
    rule_version: number;
    record_type: Once<string>;
    record_id: Once<string>;
    period_key: Once<string>;
    entity_id: Once<OperationalEntityId | null>;
    org_node_id: Once<OrgNodeId | null>;
    label: string;
    permissions: Once<string[]>;
    responsible_id: MembershipId | null;
    facts: Json<Record<string, unknown>>;
    /** Dates « AAAA-MM-JJ » à l'écriture ; à relire en texte (to_char). */
    window_from: ColumnType<Date, string, string>;
    window_to: ColumnType<Date | null, string | null, string | null>;
    opened_at: Fixed<Date>;
    ended_at: ByDatabase<Date | null>;
    end_reason: ColumnType<string | null, never, 'PASS' | 'NO_LONGER_CHECKED'>;
  };
  'decision.rule_evaluation': {
    id: Fixed<string>;
    tenant_id: Fixed<TenantId>;
    exception_id: Fixed<RuleExceptionId>;
    rule_code: Fixed<string>;
    rule_version: Fixed<number>;
    result: Fixed<string>;
    facts: Fixed<Record<string, unknown>>;
    at: Fixed<Date>;
  };
  /** Une personne écrit son constat ; le moteur ne donne que l'exception et le responsable, la base remplit le reste. */
  'decision.alert': {
    id: Fixed<AlertId>;
    tenant_id: Once<TenantId>;
    number: ByDatabase<number>;
    rule_code: Once<string>;
    rule_version: ByDatabase<number>;
    exception_id: ColumnType<RuleExceptionId | null, RuleExceptionId | undefined, never>;
    record_type: ByDatabase<string | null>;
    record_id: ByDatabase<string | null>;
    period_key: ByDatabase<string | null>;
    entity_id: ColumnType<OperationalEntityId | null, OperationalEntityId | null | undefined, never>;
    org_node_id: ColumnType<OrgNodeId | null, OrgNodeId | null | undefined, never>;
    domain: ColumnType<AlertDomain, AlertDomain | undefined, never>;
    permissions: ByDatabase<string[]>;
    severity: ColumnType<AlertSeverity, AlertSeverity | undefined, never>;
    label: ByDatabase<string | null>;
    statement: ColumnType<string | null, string | undefined, never>;
    facts: ByDatabase<Record<string, unknown>>;
    window_from: ColumnType<Date, string | undefined, never>;
    window_to: ColumnType<Date | null, string | null | undefined, never>;
    status: ColumnType<AlertStatus, never, 'ACKNOWLEDGED' | 'SNOOZED' | 'CLOSED'>;
    owner_id: MembershipId | null;
    /** Le moteur ne fait que l'effacer, à l'échéance. */
    escalation_id: ColumnType<MembershipId | null, never, unknown>;
    due_at: ColumnType<Date | null, never, unknown>;
    escalated_at: ColumnType<Date | null, never, unknown>;
    snoozed_until: ColumnType<Date | null, never, Date>;
    snooze_count: ByDatabase<number>;
    cleared_at: ByDatabase<Date | null>;
    recurrences: ByDatabase<number>;
    verdict: ColumnType<AlertVerdict | null, never, AlertVerdict>;
    /** Qui vérifie : la base refuse un autre que l'auteur du changement. */
    verified_by: ColumnType<MembershipId | null, never, MembershipId>;
    verified_at: ByDatabase<Date | null>;
    outcome: ColumnType<AlertOutcome | null, never, AlertOutcome>;
    closed_at: ByDatabase<Date | null>;
    raised_by: ColumnType<MembershipId | null, MembershipId | undefined, never>;
    raised_at: Fixed<Date>;
    /** NULL : le moteur. */
    changed_by: ColumnType<MembershipId | null, never, MembershipId | null>;
    /** Mot du geste en cours : la base le range dans l'historique et la remet à NULL. */
    note: ColumnType<null, never, string | null>;
    version: ByDatabase<number>;
  };
  'decision.alert_event': {
    id: Fixed<string>;
    tenant_id: Fixed<TenantId>;
    alert_id: Fixed<AlertId>;
    kind: Fixed<AlertEventKind>;
    actor_id: Fixed<MembershipId | null>;
    at: Fixed<Date>;
    note: Fixed<string | null>;
    owner_id: Fixed<MembershipId | null>;
    until: Fixed<Date | null>;
    verdict: Fixed<AlertVerdict | null>;
    outcome: Fixed<AlertOutcome | null>;
  };
  'decision.alert_link': {
    id: Fixed<string>;
    tenant_id: Fixed<TenantId>;
    alert_id: Fixed<AlertId>;
    related_id: Fixed<AlertId>;
    reason: Fixed<AlertLinkReason>;
    at: Fixed<Date>;
  };
  'decision.case_hypothesis': {
    id: Fixed<string>;
    tenant_id: Once<TenantId>;
    case_id: Once<DecisionCaseId>;
    statement: Once<string>;
    added_by: Once<MembershipId>;
    added_at: Fixed<Date>;
  };
  /** Plafonds de montant par rôle qui décide ; la dernière ligne vaut pour les dossiers ouverts ensuite. */
  'decision.approval_policy': {
    id: Fixed<string>;
    tenant_id: Once<TenantId>;
    /** Montant exact en texte par rôle ; `null` : sans plafond. */
    limits: ColumnType<Record<string, string | null>, string, never>;
    /** Devise du client, posée par la base. */
    currency: Fixed<string>;
    created_by: Once<MembershipId>;
    created_at: Fixed<Date>;
  };
  /** Une saisie déjà reçue, par l'identifiant que l'appareil lui a donné. En ajout seul. */
  'ops.sync_operation': {
    tenant_id: Once<TenantId>;
    id: Once<string>;
    kind: Once<string>;
    request_sha256: Once<string>;
    created_by: Once<MembershipId>;
    device_id: Once<string | null>;
    captured_at: Once<Date | null>;
    sent_at: Once<Date | null>;
    received_at: Fixed<Date>;
    /** En JSON ; écrite en texte. */
    response: ColumnType<unknown, string | null, never>;
  };
  /** Morceau d'un fichier en cours d'envoi, pas encore contrôlé. */
  'ops.sync_upload_part': {
    id: Fixed<string>;
    tenant_id: Once<TenantId>;
    upload_id: Once<string>;
    created_by: Once<MembershipId>;
    starts_at: Once<number>;
    bytes: Once<Buffer>;
    created_at: Fixed<Date>;
  };
  /** Fiche d'un fichier joint comme preuve ; ses octets sont dans le stockage privé. Une seule cible non nulle. */
  'evidence.attachment': {
    id: Fixed<AttachmentId>;
    tenant_id: Once<TenantId>;
    expense_id: Once<ExpenseId | null>;
    contract_id: Once<ContractId | null>;
    asset_document_id: Once<AssetDocumentId | null>;
    defect_id: Once<DefectId | null>;
    work_order_id: Once<WorkOrderId | null>;
    inspection_id: Once<InspectionId | null>;
    case_id: Once<DecisionCaseId | null>;
    nature: Once<AttachmentNature>;
    file_name: Once<string>;
    mime_type: Once<AttachmentType>;
    size_bytes: Once<number>;
    /** Empreinte des octets gardés, en hexadécimal. */
    sha256: Once<string>;
    storage_key: Once<string>;
    scanned_with: Once<string>;
    created_at: Fixed<Date>;
    created_by: Once<MembershipId>;
    withdrawn_at: ByDatabase<Date | null>;
    withdrawn_by: ColumnType<MembershipId | null, never, MembershipId>;
    withdrawn_reason: ColumnType<string | null, never, string>;
  };
  /** Un boîtier que l'exploitant a attribué au client ; `ident` : son IMEI. Écrit seulement par `pnpm gps`. */
  'telemetry.device': {
    id: Fixed<DeviceId>;
    tenant_id: Fixed<TenantId>;
    ident: Fixed<string>;
    assigned_at: Fixed<Date>;
    released_at: Fixed<Date | null>;
  };
  /** Le véhicule qui porte le boîtier, de `valid_from` à `valid_to` exclu. */
  'telemetry.device_mapping': {
    id: Fixed<DeviceMappingId>;
    tenant_id: Once<TenantId>;
    device_id: Once<DeviceId>;
    asset_id: Once<AssetId>;
    valid_from: Once<Date>;
    valid_to: ColumnType<Date | null, never, Date>;
    created_at: Fixed<Date>;
    created_by: Once<MembershipId>;
    ended_by: ColumnType<MembershipId | null, never, MembershipId>;
  };
  /** Boîte de réception : le message reçu, avant d'être jugé. */
  'telemetry.telemetry_inbox': {
    id: Fixed<string>;
    tenant_id: Once<TenantId>;
    device_id: Once<DeviceId>;
    source: Once<PositionSource>;
    measured_at: Once<Date>;
    received_at: Once<Date | null>;
    ingested_at: Fixed<Date>;
    payload: Once<unknown>;
    payload_key: Fixed<string>;
    state: ColumnType<'PENDING' | 'DONE' | 'REJECTED', never, 'DONE' | 'REJECTED'>;
    rejection: ColumnType<'FUTURE' | 'UNREADABLE' | 'CLOSED' | null, never, 'FUTURE' | 'UNREADABLE' | 'CLOSED' | null>;
  };
  /** Une position reçue ; sans coordonnées : un signe de vie seulement. Le véhicule se lit dans `device_mapping`. */
  'telemetry.gps_position': {
    id: Fixed<string>;
    tenant_id: Once<TenantId>;
    device_id: Once<DeviceId>;
    source: Once<PositionSource>;
    trial: Fixed<boolean>;
    measured_at: Once<Date>;
    // Un signe de vie se complète d'une position de la même seconde, une fois.
    received_at: Date | null;
    ingested_at: Fixed<Date>;
    latitude: string | null;
    longitude: string | null;
  };
  'decision.control_case': {
    id: Fixed<DecisionCaseId>;
    tenant_id: Once<TenantId>;
    /** Posé par la base : numéro suivant du client. */
    number: ByDatabase<number>;
    /** Un actif, un contrat, ou à défaut un nœud de l'organisation : un seul des trois. */
    asset_id: Once<AssetId | null>;
    org_node_id: Once<OrgNodeId | null>;
    contract_id: Once<ContractId | null>;
    origin_defect_id: Once<DefectId | null>;
    origin_alert_id: Once<AlertId | null>;
    question: Once<string>;
    due_at: Once<Date>;
    status: ColumnType<DecisionCaseStatus, never, DecisionCaseStatus>;
    reliability: ColumnType<EvidenceReliability | null, never, EvidenceReliability>;
    /** Solidité de la décision ; `null` : « non renseignée ». */
    strength: ColumnType<DecisionStrength | null, never, DecisionStrength>;
    strength_reason: ColumnType<string | null, never, string>;
    /** Plafonds en vigueur à l'ouverture, posés par la base ; `null` : aucun. */
    approval_policy_id: ByDatabase<string | null>;
    opened_by: Once<MembershipId>;
    opened_at: Fixed<Date>;
    /** Posé par la base à l'ouverture : celui qui ouvre. */
    owner_id: ByDatabase<MembershipId>;
    status_by: ColumnType<MembershipId, never, MembershipId>;
    /** Motif du changement en cours : la base le range dans l'historique et la remet à NULL. */
    status_reason: ColumnType<null, never, string | null>;
    created_at: Fixed<Date>;
    version: ByDatabase<number>;
  };
  'decision.case_transition': {
    id: Fixed<string>;
    tenant_id: Fixed<TenantId>;
    case_id: Fixed<DecisionCaseId>;
    from_status: Fixed<DecisionCaseStatus | null>;
    to_status: Fixed<DecisionCaseStatus>;
    reliability: Fixed<EvidenceReliability | null>;
    strength: Fixed<DecisionStrength | null>;
    strength_reason: Fixed<string | null>;
    actor_id: Fixed<MembershipId>;
    at: Fixed<Date>;
    reason: Fixed<string | null>;
  };
  'decision.case_item': {
    id: Fixed<string>;
    tenant_id: Once<TenantId>;
    case_id: Once<DecisionCaseId>;
    asset_id: Once<AssetId | null>;
    kind: Once<EvidenceKind>;
    defect_id: Once<DefectId | null>;
    downtime_id: Once<DowntimeEventId | null>;
    contract_id: Once<ContractId | null>;
    kpi_result_id: Once<KpiResultId | null>;
    alert_id: Once<AlertId | null>;
    statement: Once<string | null>;
    /** L'enregistrement tel qu'il était à l'ajout, relevé par la base. */
    snapshot: Fixed<Record<string, unknown>>;
    source_version: Fixed<number | null>;
    corroborated: Fixed<boolean>;
    added_by: Once<MembershipId>;
    added_at: Fixed<Date>;
  };
  'decision.decision_option': {
    id: Fixed<DecisionOptionId>;
    tenant_id: Once<TenantId>;
    case_id: Once<DecisionCaseId>;
    kind: Once<DecisionOptionKind>;
    summary: Once<string>;
    consequences: Once<string>;
    /** Décimale exacte, lue en texte ; `null` : non estimé. */
    estimated_cost: Once<string | null>;
    /** Devise du client, posée par la base avec le montant. */
    currency: Fixed<string | null>;
    estimated_delay_hours: Once<number | null>;
    /** Réparer, reporter ou remplacer ; `null` : une autre option. */
    course: Once<'REPAIR' | 'POSTPONE' | 'REPLACE' | null>;
    /** Lignes de coût, réécrites par la base avec leurs montants. */
    cost_lines: ColumnType<OptionCostLine[] | null, string | null, never>;
    /** Coût estimé moins ce qui se reprend, posé par la base. */
    net_cost: Fixed<string | null>;
    subject_stopped: Fixed<boolean | null>;
    replaces_id: Once<DecisionOptionId | null>;
    added_by: Once<MembershipId>;
    added_at: Fixed<Date>;
  };
  'decision.decision': {
    id: Fixed<DecisionId>;
    tenant_id: Once<TenantId>;
    case_id: Once<DecisionCaseId>;
    kind: Once<DecisionKind>;
    option_id: Once<DecisionOptionId | null>;
    reason: Once<string>;
    expected_effect: Once<string | null>;
    /** Date calendaire : à lire par `to_char`, le pilote la rendrait en heure du serveur. */
    review_on: Once<string>;
    exception_reason: Once<string | null>;
    decided_by: Once<MembershipId>;
    decided_at: Fixed<Date>;
    case_version: Once<number>;
    /** Valeur de référence : un indicateur calculé du dossier, ou la situation en mots. */
    baseline_item_id: Once<string | null>;
    baseline_statement: Once<string | null>;
    confounders: Once<string | null>;
    inputs: Fixed<Record<string, unknown>>;
    inputs_hash: Fixed<string>;
  };
  'decision.action': {
    id: Fixed<DecisionActionId>;
    tenant_id: Once<TenantId>;
    case_id: Once<DecisionCaseId>;
    decision_id: Once<DecisionId>;
    /** Posé par la base : 1, 2, 3… dans son dossier. */
    position: ByDatabase<number>;
    summary: Once<string>;
    owner_id: MembershipId;
    /** Date calendaire : à lire par `to_char`. */
    due_on: string;
    status: ColumnType<ActionStatus, never, 'DONE' | 'CANCELLED'>;
    planned_by: Once<MembershipId>;
    planned_at: Fixed<Date>;
    changed_by: ColumnType<MembershipId, never, MembershipId>;
    /** Motif du geste en cours : la base le range dans l'historique et la remet à NULL. */
    note: ColumnType<null, never, string | null>;
    proof_kind: ColumnType<ActionProofKind | null, never, ActionProofKind>;
    work_order_id: ColumnType<WorkOrderId | null, never, WorkOrderId | null>;
    expense_id: ColumnType<ExpenseId | null, never, ExpenseId | null>;
    contract_id: ColumnType<ContractId | null, never, ContractId | null>;
    attachment_id: ColumnType<AttachmentId | null, never, AttachmentId | null>;
    statement: ColumnType<string | null, never, string | null>;
    /** L'enregistrement tel qu'il était, relevé par la base. */
    snapshot: ByDatabase<Record<string, unknown> | null>;
    done_on: ColumnType<string | null, never, string | null>;
    version: ByDatabase<number>;
  };
  'decision.action_event': {
    id: Fixed<string>;
    tenant_id: Fixed<TenantId>;
    action_id: Fixed<DecisionActionId>;
    kind: Fixed<ActionEventKind>;
    actor_id: Fixed<MembershipId>;
    at: Fixed<Date>;
    note: Fixed<string | null>;
    owner_id: Fixed<MembershipId>;
    due_on: Fixed<string>;
  };
  'decision.outcome': {
    id: Fixed<DecisionOutcomeId>;
    tenant_id: Once<TenantId>;
    case_id: Once<DecisionCaseId>;
    decision_id: Once<DecisionId>;
    position: ByDatabase<number>;
    result: Once<OutcomeResult>;
    observation: Once<string>;
    kpi_result_id: Once<KpiResultId | null>;
    /** Le chiffre relevé par la base. */
    snapshot: Fixed<Record<string, unknown> | null>;
    distortions: Once<string | null>;
    lesson: Once<string | null>;
    /** Coût réel relevé à la revue ; chaque ligne est réécrite par la base. */
    cost_lines: ColumnType<Record<string, unknown>[] | null, string | null, never>;
    cost_state: Once<'PARTIAL' | 'COMPLETE' | null>;
    actual_cost: Fixed<string | null>;
    currency: Fixed<string | null>;
    /** Date calendaire ; `null` : le suivi est clos. */
    next_review_on: Once<string | null>;
    reviewed_by: Once<MembershipId>;
    reviewed_at: Fixed<Date>;
  };
  'privacy.processing_activity_log': {
    id: Fixed<string>;
    tenant_id: Once<TenantId>;
    at: Fixed<Date>;
    actor_kind: Fixed<'MEMBER' | 'SUPPORT' | 'PLATFORM'>;
    actor_id: Fixed<string | null>;
    operation: Once<'COLLECT' | 'READ' | 'UPDATE' | 'COMMUNICATE' | 'ERASE'>;
    purpose: Once<string>;
    subject_type: Once<string>;
    subject_id: Once<string>;
    /** Jour des données lues ; écrit par `privacy.record_repeated_reading` seule. */
    covered_day: Fixed<string | null>;
  };
  'events.outbox_event': AppendOnly<EventColumns> & {
    id: Fixed<EventId>;
    tenant_id: Once<TenantId>;
    recorded_at: Fixed<Date>;
    /** Posée une fois par le worker, quand l'événement part vers les consommateurs. */
    published_at: ColumnType<Date | null, never, Date>;
  };
  'events.event_log': { [K in keyof EventColumns]: Fixed<EventColumns[K]> } & {
    id: Fixed<EventId>;
    tenant_id: Fixed<TenantId>;
    tenant_sequence: Fixed<string>;
    recorded_at: Fixed<Date>;
    previous_hash: Fixed<Buffer>;
    payload_hash: Fixed<Buffer>;
  };
  'events.consumer_receipt': {
    id: Fixed<string>;
    tenant_id: Once<TenantId>;
    consumer: Once<string>;
    event_id: Once<EventId>;
    processed_at: Fixed<Date>;
  };
  'events.dead_letter': {
    id: Fixed<string>;
    tenant_id: Once<TenantId>;
    event_id: Once<EventId>;
    consumer: Once<string>;
    error: string;
    attempts: number;
    failed_at: ColumnType<Date, never, Date>;
    resolved_at: Fixed<Date | null>;
    version: ColumnType<number, never, number>;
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
      /** Position d'un site, en degrés décimaux ; `NULL` : jamais placé. La base écrit la date. */
      latitude: ColumnType<string | null, string | number | null | undefined, string | number | null>;
      longitude: ColumnType<string | null, string | number | null | undefined, string | number | null>;
      positioned_at: ColumnType<Date | null, never, never>;
      positioned_by: ColumnType<MembershipId | null, MembershipId | null | undefined, MembershipId | null>;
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
