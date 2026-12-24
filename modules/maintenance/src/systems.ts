// Systèmes d'un équipement (mission 3.3) : freins, moteur, hydraulique… Une liste commune à tous les clients et aux
// trois secteurs, écrite par les migrations. Un code retiré nomme encore les anciennes pannes, il ne se choisit plus.
import { sql, type TenantTransaction } from '@nexttransit/database';

type ThreeLanguages = Record<'fr' | 'ar' | 'en', string>;

export interface AssetSystem {
  code: string;
  label: ThreeLanguages;
  examples: ThreeLanguages | null;
  retired: boolean;
}

/** Refus de la base pour un code absent de la liste, d'une autre liste, ou retiré. */
export const systemRefusals = {
  defect_system_fkey: 'maintenance.system_unknown',
  repair_finding_system_fkey: 'maintenance.system_unknown',
  asset_system_retired: 'maintenance.system_unknown',
} as const;

/** La liste, retirés compris, dans l'ordre d'affichage. Elle ne contient aucune donnée d'un client. */
export async function listSystems(transaction: TenantTransaction): Promise<AssetSystem[]> {
  const rows = await transaction
    .selectFrom('packs.taxonomy_item')
    .select(['code', 'label_fr', 'label_ar', 'label_en', 'examples_fr', 'examples_ar', 'examples_en'])
    .select(sql<boolean>`coalesce(retired_at <= statement_timestamp(), false)`.as('retired'))
    .where('taxonomy', '=', 'ASSET_SYSTEM')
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
