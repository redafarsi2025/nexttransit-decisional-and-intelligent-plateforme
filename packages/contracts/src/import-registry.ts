// Contrat entre le centre d'import (modules/ingestion) et le registre qui reçoit les lignes publiées
// (modules/assets, modules/commercial). Le centre d'import contrôle le fichier ; le registre contrôle ce que la ligne dit du parc
// (classe, actif, compteur) et écrit, dans la même transaction que la publication. Aucun des deux n'importe l'autre.
import type {
  IngestionBatchId,
  LegalEntityId,
  OrgNodeId,
  SourceRecordId,
  SourceSystemId,
} from '@nexttransit/domain';

/**
 * Problèmes qu'un registre peut trouver dans une ligne. Rouge bloque la publication ; ambre demande une décision.
 * Leurs textes sont dans la section `Import.issue` des messages, avec ceux du centre d'import.
 */
export const registryIssueCodes = [
  'UNKNOWN_CLASS',
  'UNKNOWN_ASSET',
  'METER_NOT_IN_CLASS',
  'ASSET_EXISTS',
  'IDENTIFIER_IN_USE',
  'READING_EXISTS',
  'READING_CONFLICT',
  'METER_DECREASE',
  'METER_JUMP',
  'VALUE_REFUSED',
  // Dépenses (docs/gate-0/08-regles-du-moteur.md, règles 7 à 9)
  'UNKNOWN_CATEGORY',
  'UNKNOWN_SITE',
  'SITE_MISMATCH',
  'PAYROLL_NOT_GLOBAL',
  'EXPENSE_EXISTS',
  'EXPENSE_SAME_IN_FILE',
  'EXPENSE_TWICE',
  // Le lieu de l'autre dépense est dans `details.place` : montré à qui peut y lire, sinon « RESTRICTED ».
  'EXPENSE_TWICE_ELSEWHERE',
  'EXPENSE_TWICE_IN_FILE',
  'EXPENSE_AFTER_EXIT',
  'EXPENSE_EXIT_UNKNOWN',
  'LITRE_PRICE_UNUSUAL',
  // Plus de litres que n'en tient le réservoir dit par le client (§9.9).
  'FUEL_OVER_TANK',
  // Aucune fiche lisible de ce code : ambre ; rouge pour des salaires, dont le contrat ne doit nommer personne.
  'UNKNOWN_CONTRACT',
  // Clients, fournisseurs, contrats et chantiers
  'PARTY_EXISTS',
  'PARTY_ROLE_REQUIRED',
  'PARTY_SAME_NAME',
  'CONTRACT_EXISTS',
  'TWO_PARTIES',
  'UNKNOWN_PARTY',
  'PARTY_ROLE',
  'PARTY_CLOSED',
  'UNKNOWN_CONTRACT_SITE',
  'PERIOD_REVERSED',
  // À la lecture seulement : un avertissement vise un lieu hors des droits de la personne.
  'RESTRICTED',
] as const;
export type RegistryIssueCode = (typeof registryIssueCodes)[number];

export interface RegistryIssue {
  code: RegistryIssueCode;
  severity: 'RED' | 'AMBER';
  /** Champ attendu concerné, s'il y en a un. */
  field?: string;
  /** Faits à montrer avec le texte du problème : la ligne ou la dépense comparée, le prix lu et le prix attendu. */
  details?: Record<string, string>;
}

/** Le lot dont viennent les lignes, tel que le centre d'import l'a vérifié. */
export interface RegistryBatch {
  kind: 'ASSET_REGISTER' | 'METER_READING' | 'EXPENSE' | 'THIRD_PARTY' | 'CONTRACT';
  batchId: IngestionBatchId;
  sourceId: SourceSystemId;
  sourceLevel: 'N0' | 'N1' | 'N2' | 'N3';
  legalEntityId: LegalEntityId;
  siteNodeId: OrgNodeId | null;
}

/** Une ligne contrôlée : ses valeurs sous forme canonique (décimales et instants en texte), par champ attendu. */
export interface RegistryRow {
  recordId: SourceRecordId;
  /** Numéro de la ligne dans le fichier, pour la citer. */
  rowNumber: number;
  values: Readonly<Record<string, string>>;
}

/**
 * Ce qu'un registre fournit au centre d'import. `review` ne vise que les lignes nouvelles (ni rouges, ni déjà
 * publiées par la source) et ne modifie rien. `apply` reçoit les lignes publiées, dans la transaction de la
 * publication : une erreur annule toute la publication.
 */
export interface ImportRegistry<Transaction> {
  review: (
    transaction: Transaction,
    batch: RegistryBatch,
    rows: readonly RegistryRow[],
  ) => Promise<ReadonlyMap<SourceRecordId, readonly RegistryIssue[]>>;
  /**
   * Parmi des lignes déjà publiées, celles qui s'opposent encore à une ligne identique : ni annulées depuis, ni
   * hors de ce que la personne lit. Demandé pour une nature dont l'identité se répète.
   */
  standing: (
    transaction: Transaction,
    kind: RegistryBatch['kind'],
    records: readonly SourceRecordId[],
  ) => Promise<ReadonlySet<SourceRecordId>>;
  apply: (transaction: Transaction, batch: RegistryBatch, rows: readonly RegistryRow[]) => Promise<void>;
}
