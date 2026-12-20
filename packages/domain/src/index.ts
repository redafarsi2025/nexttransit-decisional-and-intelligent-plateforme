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
