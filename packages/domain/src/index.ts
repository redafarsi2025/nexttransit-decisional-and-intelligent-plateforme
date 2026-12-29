// Identifiants typés : un AssetId ne peut pas être passé à la place d'un TenantId.
// Le type n'existe qu'à la compilation ; le format est vérifié à l'entrée, dans packages/contracts.
declare const brand: unique symbol;
type Id<Name extends string> = string & { readonly [brand]: Name };

export type TenantId = Id<'TenantId'>;
export type UserId = Id<'UserId'>;
export type MembershipId = Id<'MembershipId'>;
export type OrgNodeId = Id<'OrgNodeId'>;
export type LegalEntityId = Id<'LegalEntityId'>;
export type AssetId = Id<'AssetId'>;
export type EventId = Id<'EventId'>;
export type WorkflowId = Id<'WorkflowId'>;
export type SourceRecordId = Id<'SourceRecordId'>;
export type IngestionBatchId = Id<'IngestionBatchId'>;
export type SourceSystemId = Id<'SourceSystemId'>;
export type EvidenceId = Id<'EvidenceId'>;
export type OperationalEntityId = Id<'OperationalEntityId'>;
export type AssetClassId = Id<'AssetClassId'>;
export type AssetMeterId = Id<'AssetMeterId'>;
export type MeterReadingId = Id<'MeterReadingId'>;
export type ExpenseId = Id<'ExpenseId'>;
export type ExpenseCategoryId = Id<'ExpenseCategoryId'>;
export type DocumentTypeId = Id<'DocumentTypeId'>;
export type AssetDocumentId = Id<'AssetDocumentId'>;
export type AssetMovementId = Id<'AssetMovementId'>;
export type AssetAssignmentId = Id<'AssetAssignmentId'>;
export type PersonId = Id<'PersonId'>;
export type ThirdPartyId = Id<'ThirdPartyId'>;
export type ContractId = Id<'ContractId'>;
export type DefectId = Id<'DefectId'>;
export type DefectDoubleId = Id<'DefectDoubleId'>;
export type FieldConflictId = Id<'FieldConflictId'>;
export type DowntimeEventId = Id<'DowntimeEventId'>;
export type WorkOrderId = Id<'WorkOrderId'>;
export type ServicePlanId = Id<'ServicePlanId'>;
export type MeasurementPointId = Id<'MeasurementPointId'>;
export type InspectionId = Id<'InspectionId'>;
export type InspectionLimitId = Id<'InspectionLimitId'>;
export type InspectionMeasurementId = Id<'InspectionMeasurementId'>;
export type DecisionCaseId = Id<'DecisionCaseId'>;
export type DecisionOptionId = Id<'DecisionOptionId'>;
export type DecisionId = Id<'DecisionId'>;
export type DecisionActionId = Id<'DecisionActionId'>;
export type DecisionOutcomeId = Id<'DecisionOutcomeId'>;
export type KpiResultId = Id<'KpiResultId'>;
export type AttachmentId = Id<'AttachmentId'>;
export type AlertId = Id<'AlertId'>;
export type RuleExceptionId = Id<'RuleExceptionId'>;
/** Un boîtier GPS, et le temps qu'il passe sur un véhicule. */
export type DeviceId = Id<'DeviceId'>;
export type DeviceMappingId = Id<'DeviceMappingId'>;

/**
 * Forme canonique d'un code saisi ou importé (identifiant interne, immatriculation, châssis) : espaces de bord
 * retirés, espaces intérieurs réduits à un, en majuscules. La même partout, pour que deux saisies se reconnaissent.
 */
export const normalizeCode = (text: string): string => text.trim().replace(/\s+/g, ' ').toLocaleUpperCase('und');

/** Nom du produit montré à une personne : expéditeur des e-mails, application d'authentification. */
export const productName = 'NextTransit';

/** Langues du produit, et celle qui sert tant qu'aucune n'est choisie (§31.3). Les textes sont dans messages/. */
export const locales = ['fr', 'ar', 'en'] as const;
export type Locale = (typeof locales)[number];
export const defaultLocale: Locale = 'fr';

/** Rôles qu'un client peut donner (§31.5). SUPPORT n'en est pas : il passe par un accès temporaire. */
export const assignableRoles = [
  'TENANT_ADMIN',
  'EXECUTIVE',
  'FINANCE_EXECUTIVE',
  'FLEET_MANAGER',
  'WORKSHOP_MANAGER',
  'TECHNICIAN',
  'OPERATOR',
  'CONTROLLER',
  'AUDITOR',
] as const;
export type AssignableRole = (typeof assignableRoles)[number];

/**
 * Refus d'accès. Le même pour « interdit » et « inexistant », sans détail : la différence dirait
 * à l'appelant ce qui existe hors de sa portée.
 */
export class AccessDenied extends Error {
  constructor() {
    super('Accès refusé');
    this.name = 'AccessDenied';
  }
}

/** Une règle tenue par la base a refusé l'écriture. Porte le nom de la règle, jamais la donnée. */
export class RuleViolation extends Error {
  constructor(readonly rule: string) {
    super(`Règle non respectée : ${rule}`);
    this.name = 'RuleViolation';
  }
}
