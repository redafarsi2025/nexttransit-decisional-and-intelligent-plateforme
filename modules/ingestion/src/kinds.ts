// Ce qu'un fichier peut apporter, par nature d'import. Aucun champ propre à un secteur : un camion, un engin
// de chantier et un chariot ont tous un identifiant interne, une classe et des compteurs en km ou en heures.
// Les champs d'un actif suivent la partie 4 du schéma du noyau (O-08).
import type { ImportKind } from '@nexttransit/database';

export type FieldType = 'code' | 'text' | 'year' | 'date' | 'instant' | 'decimal' | 'boolean';

export interface FieldDefinition {
  type: FieldType;
  required?: boolean;
  /** Pour un nombre : une valeur négative bloque la publication. */
  nonNegative?: boolean;
  /** Pour une date : une date future bloque (« RED ») ou demande une décision (« AMBER »). */
  future?: 'RED' | 'AMBER';
}

export interface KindDefinition {
  fields: Record<string, FieldDefinition>;
  /** Le fichier liste des noms qui peuvent être ceux de personnes : son dépôt et sa lecture s'inscrivent au carnet (loi 18-07). */
  namesPeople?: true;
  /**
   * Champs qui disent « la même chose » : une même identité ne se publie qu'une fois par source
   * (clé d'idempotence). Deux lignes de même identité et de valeurs différentes se contredisent.
   */
  identity: string[];
  /**
   * Deux lignes de même identité peuvent être deux faits distincts (deux pleins le même jour) : chacune garde son
   * rang, aucune ne contredit l'autre. Sans aucun champ de `placedBy`, le lieu du lot fait partie de l'identité.
   */
  repeats?: { placedBy: string[] };
  /** Identifiants qui ne désignent qu'un seul objet : portés par deux identités, ils sont montrés à une personne. */
  uniqueIdentifiers?: string[];
  /** Groupes dont au moins un champ doit être rempli. */
  atLeastOne?: { fields: string[]; issue: 'NO_READING' }[];
  /** Si l'un des champs de `when` est rempli, `then` devient obligatoire. */
  requiredWith?: { when: string[]; then: string }[];
}

const reading = { type: 'decimal', nonNegative: true } as const;

export const kinds: Record<ImportKind, KindDefinition> = {
  ASSET_REGISTER: {
    fields: {
      internal_code: { type: 'code', required: true },
      class_code: { type: 'code', required: true },
      registration: { type: 'code' },
      chassis: { type: 'code' },
      serial_number: { type: 'code' },
      make: { type: 'text' },
      model: { type: 'text' },
      model_year: { type: 'year' },
      commissioned_on: { type: 'date', future: 'AMBER' },
      // Premier relevé, facultatif : sans relevé, aucune échéance au compteur n'est calculée.
      km_value: reading,
      hours_value: reading,
      reading_at: { type: 'instant', future: 'RED' },
    },
    identity: ['internal_code'],
    uniqueIdentifiers: ['registration', 'chassis', 'serial_number'],
    requiredWith: [{ when: ['km_value', 'hours_value'], then: 'reading_at' }],
  },
  METER_READING: {
    fields: {
      asset_code: { type: 'code', required: true },
      read_at: { type: 'instant', required: true, future: 'RED' },
      km_value: reading,
      hours_value: reading,
    },
    identity: ['asset_code', 'read_at'],
    atLeastOne: [{ fields: ['km_value', 'hours_value'], issue: 'NO_READING' }],
  },
  // Toute dépense de l'entreprise. L'actif, le site et le contrat ou chantier ne sont donnés que si le client les sait.
  EXPENSE: {
    fields: {
      spent_on: { type: 'date', required: true, future: 'RED' },
      category: { type: 'text', required: true },
      amount: { type: 'decimal', required: true, nonNegative: true },
      // Sans devise écrite, celle du client.
      currency: { type: 'code' },
      asset_code: { type: 'code' },
      site_code: { type: 'code' },
      contract_code: { type: 'code' },
      litres: reading,
      full_tank: { type: 'boolean' },
      quantity: reading,
      km_value: reading,
      hours_value: reading,
      supplier: { type: 'text' },
      invoice_number: { type: 'code' },
      periodic: { type: 'boolean' },
    },
    identity: [
      'spent_on',
      'category',
      'amount',
      'currency',
      'asset_code',
      'site_code',
      'contract_code',
      'supplier',
      'invoice_number',
    ],
    repeats: { placedBy: ['asset_code', 'site_code'] },
    requiredWith: [{ when: ['km_value', 'hours_value'], then: 'asset_code' }],
  },
  // Clients et fournisseurs. Aucune coordonnée ni numéro fiscal : un tiers peut être une personne (loi 18-07).
  THIRD_PARTY: {
    namesPeople: true,
    fields: {
      party_code: { type: 'code', required: true },
      name: { type: 'text', required: true },
      is_customer: { type: 'boolean' },
      is_supplier: { type: 'boolean' },
      // Vide : non dit, protégé comme une personne.
      is_individual: { type: 'boolean' },
    },
    identity: ['party_code'],
  },
  // Contrats et chantiers. Les tiers s'importent d'abord : une ligne les cite par leur code.
  CONTRACT: {
    fields: {
      contract_code: { type: 'code', required: true },
      title: { type: 'text', required: true },
      is_worksite: { type: 'boolean' },
      customer_code: { type: 'code' },
      supplier_code: { type: 'code' },
      site_code: { type: 'code' },
      starts_on: { type: 'date' },
      ends_on: { type: 'date' },
      amount: { type: 'decimal', nonNegative: true },
      currency: { type: 'code' },
      signed_on: { type: 'date', future: 'RED' },
      document_ref: { type: 'text' },
    },
    identity: ['contract_code'],
  },
};
