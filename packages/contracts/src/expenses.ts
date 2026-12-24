// Ce que l'API accepte et rend pour les dépenses de l'entreprise : postes, réglages, saisie, liste et coûts.
// Les règles métier restent dans modules/assets : un contrat vérifie la forme, le module refuse par un code stable.
import type {
  AssetId,
  ContractId,
  ExpenseCategoryId,
  ExpenseId,
  IngestionBatchId,
  OrgNodeId,
  ThirdPartyId,
} from '@nexttransit/domain';
import { z } from 'zod';
import { optionalTextLine, textLine } from './fleet.js';
import { duplicateWindowMaximum, listLimits, textLimits } from './limits.js';

const id = <T extends string>() => z.uuid() as unknown as z.ZodType<T, string>;
const instant = z.iso.datetime({ offset: true });
/** Décimale exacte en texte, avec un point. */
const decimal = z.string().regex(/^\d{1,12}(\.\d{1,6})?$/);
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const currency = z.string().regex(/^[A-Z]{3}$/);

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
const nature = z.enum(expenseNatures);

// ————— Postes et réglages —————

export const expenseCategoriesRequest = z.strictObject({
  categories: z.array(z.strictObject({ nature, name: textLine(textLimits.name) })).min(1).max(expenseNatures.length),
});
export const createdCategoriesResponse = z.strictObject({ categoryIds: z.array(id<ExpenseCategoryId>()) });
export const referencePriceRequest = z.strictObject({
  currency,
  unitPrice: decimal,
  tolerancePercent: decimal,
  validFrom: day,
});
export const expenseSettingsRequest = z.strictObject({ duplicateWindowDays: z.number().int().min(0).max(duplicateWindowMaximum).nullable() });
export const expenseSettingsResponse = z.strictObject({
  /** `null` : la règle de la dépense saisie deux fois attend son réglage. */
  duplicateWindowDays: z.number().nullable(),
  /** Devise du client, prise quand une dépense n'en nomme pas. */
  currency: z.string(),
  /** Le jour qu'il est chez le client. */
  today: day,
});
export const expenseCategoriesResponse = z.array(
  z.strictObject({
    id: id<ExpenseCategoryId>(),
    nature,
    name: z.string(),
    closed: z.boolean(),
    pricedByLitre: z.boolean(),
    referencePrices: z.array(
      z.strictObject({ currency: z.string(), validFrom: day, unitPrice: z.string(), tolerancePercent: z.string() }),
    ),
  }),
);

// ————— Dépenses —————

const optionalDecimal = z
  .union([decimal, z.literal(''), z.null()])
  .transform((value) => (value === '' ? null : value))
  .nullable();

export const expenseRequest = z.strictObject({
  spentOn: day,
  categoryId: id<ExpenseCategoryId>(),
  amount: decimal,
  /** `null` : la devise du client. */
  currency: currency.nullable(),
  /** Identifiant interne de l'actif, s'il est connu. */
  assetCode: optionalTextLine(textLimits.code),
  /** Site ou entité juridique ; avec un actif, son site suffit. */
  nodeId: id<OrgNodeId>().nullable(),
  contractCode: optionalTextLine(textLimits.code),
  litres: optionalDecimal,
  fullTank: z.boolean().nullable(),
  quantity: optionalDecimal,
  kmValue: optionalDecimal,
  hoursValue: optionalDecimal,
  supplier: optionalTextLine(textLimits.name),
  invoiceNumber: optionalTextLine(textLimits.code),
  periodic: z.boolean().nullable(),
  /** Avertissements vus et acceptés ; vide au premier envoi. */
  acceptedIssues: z.array(z.string().max(textLimits.code)).max(listLimits.acceptedIssues),
});
const issue = z.strictObject({
  code: z.string(),
  severity: z.enum(['RED', 'AMBER']),
  field: z.string().optional(),
  details: z.record(z.string(), z.string()).optional(),
});
export const expenseOutcomeResponse = z.discriminatedUnion('outcome', [
  z.strictObject({ outcome: z.literal('RECORDED'), expenseId: id<ExpenseId>(), issues: z.array(issue) }),
  /** Rien n'est écrit : corriger (rouge), ou renvoyer en acceptant les avertissements (ambre). */
  z.strictObject({ outcome: z.enum(['REFUSED', 'NEEDS_ACCEPTANCE']), issues: z.array(issue) }),
]);
export const expenseCancellationRequest = z.strictObject({ reason: textLine(textLimits.note) });

/** Critères d'une liste, les mêmes que ceux des coûts. */
export const expensesQuery = z.strictObject({
  from: day.optional(),
  to: day.optional(),
  currency: currency.optional(),
  category: id<ExpenseCategoryId>().optional(),
  node: id<OrgNodeId>().optional(),
  /** `none` : rattachée à aucun actif. */
  asset: z.union([id<AssetId>(), z.literal('none')]).optional(),
  contract: z.string().max(textLimits.code).optional(),
  /** `1` : sans contrat ni chantier. Un code de contrat, lui, peut s'écrire de n'importe quelle façon. */
  noContract: z.literal('1').optional(),
  /** `1` : seulement celles dont un compteur est écarté du calcul de l'usage. */
  setAside: z.literal('1').optional(),
  /** Un fournisseur, par sa fiche : son nom, qui peut être celui d'une personne, n'est jamais dans une adresse. */
  supplier: id<ThirdPartyId>().optional(),
  /** Dernière dépense de la page précédente. */
  after: id<ExpenseId>().optional(),
});
const meterIssue = z.enum(['DECREASE', 'JUMP']).nullable();
export const expensesResponse = z.strictObject({
  items: z.array(
    z.strictObject({
      id: id<ExpenseId>(),
      spentOn: day,
      categoryId: id<ExpenseCategoryId>(),
      categoryName: z.string(),
      nature,
      nodeId: id<OrgNodeId>(),
      nodeName: z.string(),
      assetId: id<AssetId>().nullable(),
      assetCode: z.string().nullable(),
      contractCode: z.string().nullable(),
      /** Fiche du contrat ou du chantier ; `null` : aucune que la personne puisse lire. */
      contractId: id<ContractId>().nullable(),
      amount: z.string(),
      currency: z.string(),
      quantity: z.string().nullable(),
      litres: z.string().nullable(),
      fullTank: z.boolean().nullable(),
      periodic: z.boolean().nullable(),
      kmValue: z.string().nullable(),
      kmIssue: meterIssue,
      hoursValue: z.string().nullable(),
      hoursIssue: meterIssue,
      supplier: z.string().nullable(),
      invoiceNumber: z.string().nullable(),
      /** Ligne du fichier importé ; `null` : une saisie. */
      origin: z.strictObject({ batchId: id<IngestionBatchId>(), fileName: z.string(), rowNumber: z.number() }).nullable(),
      acceptedIssues: z.array(z.string()),
      createdAt: instant,
      createdBy: z.string().nullable(),
      cancelledAt: instant.nullable(),
      cancelledBy: z.string().nullable(),
      cancelReason: z.string().nullable(),
    }),
  ),
  truncated: z.boolean(),
  /** Tout ce que les critères comptent, sur toutes les pages, sans les annulées. Une ligne par devise. */
  totals: z.array(z.strictObject({ currency: z.string(), amount: z.string(), count: z.number() })),
  cancelledCount: z.number(),
});

// ————— Coûts —————

export const expenseSummaryQuery = z.strictObject({ from: day, to: day });
const amount = { amount: z.string(), count: z.number() };
/** `null` : aucune dépense ne dit de litres, ce qui n'est pas zéro. */
const litres = { litres: z.string().nullable(), litresCount: z.number() };
const meterProof = z.strictObject({ day, value: z.string(), origin: z.enum(['READING', 'EXPENSE']) });
export const expenseSummaryResponse = z.strictObject({
  from: day,
  to: day,
  currencies: z.array(
    z.strictObject({
      currency: z.string(),
      ...amount,
      categories: z.array(
        z.strictObject({ ...amount, ...litres, categoryId: id<ExpenseCategoryId>(), name: z.string(), nature, share: z.string() }),
      ),
      nodes: z.array(z.strictObject({ ...amount, nodeId: id<OrgNodeId>(), name: z.string(), monthsFilled: z.number() })),
      contracts: z.array(z.strictObject({
          ...amount,
          contractCode: z.string().nullable(),
          /** La fiche et son intitulé ; `null` : aucune que la personne puisse lire. */
          contractId: id<ContractId>().nullable(),
          title: z.string().nullable(),
          monthsFilled: z.number(),
        })),
      /** `amount: null` : aucune dépense renseignée ce mois-là, ce qui n'est pas zéro. */
      months: z.array(z.strictObject({ month: z.string(), amount: z.string().nullable(), count: z.number() })),
      assets: z.array(
        z.strictObject({
          ...amount,
          assetId: id<AssetId>(),
          assetCode: z.string(),
          months: z.number(),
          perUse: z.array(
            z.strictObject({
              kind: z.enum(['KM', 'HOURS']),
              /** Dates des dépenses comptées ; `null` si le coût n'est pas calculable. */
              from: day.nullable(),
              to: day.nullable(),
              /** Les deux compteurs dont l'écart est l'usage. */
              first: meterProof.nullable(),
              last: meterProof.nullable(),
              /** Deux compteurs voisins qui se contredisent : rien n'est calculé. */
              conflict: z.strictObject({ before: meterProof, after: meterProof }).nullable(),
              /** Le même coût, poste par poste, entre ces deux compteurs. */
              categories: z.array(
                z.strictObject({ ...litres, categoryId: id<ExpenseCategoryId>(), name: z.string(), amount: z.string(), cost: z.string() }),
              ),
              result: z.discriminatedUnion('status', [
                z.strictObject({ status: z.literal('COMPUTED'), usage: z.string(), cost: z.string() }),
                z.strictObject({
                  status: z.literal('INSUFFICIENT_DATA'),
                  missing: z.enum(['TWO_READINGS', 'CONSISTENT_READINGS', 'USAGE', 'EXPENSES']),
                }),
              ]),
            }),
          ),
        }),
      ),
      assetsTruncated: z.boolean(),
      withoutAsset: z.strictObject(amount).nullable(),
    }),
  ),
  coverage: z.strictObject({
    months: z.number(),
    monthsWithExpense: z.number(),
    assets: z.number(),
    assetsWithExpense: z.number(),
    setAsideMeters: z.number(),
  }),
});

export const retirementRequest = z.strictObject({
  /** Jour où l'actif a quitté le parc ; `null` : inconnu. */
  exitedOn: day.nullable(),
});

export type ExpenseNatureCode = (typeof expenseNatures)[number];
export type ExpenseCategoriesResponse = z.infer<typeof expenseCategoriesResponse>;
export type ExpenseSettingsResponse = z.infer<typeof expenseSettingsResponse>;
export type ExpenseOutcomeResponse = z.infer<typeof expenseOutcomeResponse>;
export type ExpensesResponse = z.infer<typeof expensesResponse>;
export type ExpenseSummaryResponse = z.infer<typeof expenseSummaryResponse>;
