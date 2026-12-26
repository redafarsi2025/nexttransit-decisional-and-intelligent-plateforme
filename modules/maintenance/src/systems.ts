// Listes communes à tous les clients et aux trois secteurs, écrites par les migrations : systèmes d'un équipement (mission
// 3.3 : freins, moteur, hydraulique…) et unités de mesure (mission 3.6). Un code retiré nomme encore ce qui l'a cité, il
// ne se choisit plus.
import { sql, type TenantTransaction } from '@nexttransit/database';

type ThreeLanguages = Record<'fr' | 'ar' | 'en', string>;

export interface ListedCode {
  code: string;
  label: ThreeLanguages;
  examples: ThreeLanguages | null;
  retired: boolean;
}

export type AssetSystem = ListedCode;
/** Le libellé d'une unité est son symbole. */
export type MeasurementUnit = ListedCode;

/** Refus de la base pour un code absent de la liste, d'une autre liste, ou retiré. */
export const systemRefusals = {
  defect_system_fkey: 'maintenance.system_unknown',
  repair_finding_system_fkey: 'maintenance.system_unknown',
  asset_system_retired: 'maintenance.system_unknown',
} as const;

/** La liste, retirés compris, dans l'ordre d'affichage. Elle ne contient aucune donnée d'un client. */
async function listed(transaction: TenantTransaction, taxonomy: 'ASSET_SYSTEM' | 'MEASUREMENT_UNIT'): Promise<ListedCode[]> {
  const rows = await transaction
    .selectFrom('packs.taxonomy_item')
    .select(['code', 'label_fr', 'label_ar', 'label_en', 'examples_fr', 'examples_ar', 'examples_en'])
    .select(sql<boolean>`coalesce(retired_at <= statement_timestamp(), false)`.as('retired'))
    .where('taxonomy', '=', taxonomy)
    .orderBy('position')
    .execute();
  return rows.map((row) => ({
    code: row.code,
    label: { fr: row.label_fr, ar: row.label_ar, en: row.label_en },
    examples:
      row.examples_fr === null || row.examples_ar === null || row.examples_en === null
        ? null
        : { fr: row.examples_fr, ar: row.examples_ar, en: row.examples_en },
    retired: row.retired,
  }));
}

export const listSystems = (transaction: TenantTransaction): Promise<AssetSystem[]> => listed(transaction, 'ASSET_SYSTEM');
export const listMeasurementUnits = (transaction: TenantTransaction): Promise<MeasurementUnit[]> => listed(transaction, 'MEASUREMENT_UNIT');
