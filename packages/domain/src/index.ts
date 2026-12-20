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
export type EvidenceId = Id<'EvidenceId'>;
