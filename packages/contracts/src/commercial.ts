// Ce que l'API accepte et rend pour les clients, les fournisseurs, les contrats et les chantiers. Les règles métier
// restent dans modules/commercial : un contrat vérifie la forme, le module refuse par un code stable.
import type { ContractId, OrgNodeId, ThirdPartyId } from '@nexttransit/domain';
import { z } from 'zod';
import { optionalTextLine, textLine } from './fleet.js';
import { textLimits } from './limits.js';

const id = <T extends string>() => z.uuid() as unknown as z.ZodType<T, string>;
const instant = z.iso.datetime({ offset: true });
const decimal = z.string().regex(/^\d{1,12}(\.\d{1,6})?$/);
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const version = z.int().positive();

export const contractKinds = ['CONTRACT', 'WORKSITE'] as const;
export const partySides = ['CUSTOMER', 'SUPPLIER'] as const;
export const legalNatures = ['COMPANY', 'INDIVIDUAL'] as const;

// ————— Clients et fournisseurs —————

const partyDetails = {
  name: textLine(textLimits.name),
  customer: z.boolean(),
  supplier: z.boolean(),
  /** `null` : non dit ; protégé comme une personne physique (loi 18-07). */
  legalNature: z.enum(legalNatures).nullable(),
};
export const thirdPartyRequest = z.strictObject({ code: textLine(textLimits.code), ...partyDetails });
/** `version` : la fiche que la personne a lue. Une fiche changée entre-temps se relit d'abord. */
export const thirdPartyDetailsRequest = z.strictObject({ ...partyDetails, version });
export const closedRequest = z.strictObject({ closed: z.boolean(), version });
export const thirdPartiesQuery = z.strictObject({
  role: z.enum(partySides).optional(),
  /** Dernière fiche de la page précédente. */
  after: id<ThirdPartyId>().optional(),
});
export const thirdPartyResponse = z.strictObject({
  id: id<ThirdPartyId>(),
  code: z.string(),
  name: z.string(),
  customer: z.boolean(),
  supplier: z.boolean(),
  legalNature: z.enum(legalNatures).nullable(),
  /** Nombre d'autres fiches au même nom : leurs dépenses ne se distinguent pas. */
  sameName: z.number(),
  imported: z.boolean(),
  closed: z.boolean(),
  version,
});
export const thirdPartiesResponse = z.strictObject({ items: z.array(thirdPartyResponse), truncated: z.boolean() });
export const createdThirdPartyResponse = z.strictObject({ thirdPartyId: id<ThirdPartyId>() });

// ————— Contrats et chantiers —————

const contractDetails = {
  kind: z.enum(contractKinds),
  title: textLine(textLimits.title),
  /** Site, unité ou entité juridique qui en répond. */
  nodeId: id<OrgNodeId>(),
  /** Le client ou le fournisseur, par son code. */
  party: z.strictObject({ side: z.enum(partySides), code: textLine(textLimits.code) }).nullable(),
  startsOn: day.nullable(),
  endsOn: day.nullable(),
  agreedAmount: decimal.nullable(),
  /** `null` : la devise du client. */
  currency: z.string().regex(/^[A-Z]{3}$/).nullable(),
  signedOn: day.nullable(),
  documentRef: optionalTextLine(textLimits.name),
};
export const contractRequest = z.strictObject({ code: textLine(textLimits.code), ...contractDetails });
export const contractDetailsRequest = z.strictObject({ ...contractDetails, version });
export const contractConfirmationRequest = z.strictObject({ version });
export const contractsQuery = z.strictObject({
  party: id<ThirdPartyId>().optional(),
  after: id<ContractId>().optional(),
});
const contractSummary = {
  id: id<ContractId>(),
  kind: z.enum(contractKinds),
  code: z.string(),
  title: z.string(),
  nodeId: id<OrgNodeId>(),
  nodeName: z.string(),
  party: z
    .strictObject({
      id: id<ThirdPartyId>(),
      code: z.string(),
      name: z.string(),
      side: z.enum(partySides),
      legalNature: z.enum(legalNatures).nullable(),
    })
    .nullable(),
  startsOn: day.nullable(),
  /** `null` : fin non renseignée, ce qui n'est pas « sans fin ». */
  endsOn: day.nullable(),
  agreedAmount: z.string().nullable(),
  currency: z.string().nullable(),
  /** Comparé au document signé par une personne qui n'a rien écrit de la fiche. */
  confirmed: z.boolean(),
  closed: z.boolean(),
  imported: z.boolean(),
};
export const contractsResponse = z.strictObject({ items: z.array(z.strictObject(contractSummary)), truncated: z.boolean() });
export const contractResponse = z.strictObject({
  ...contractSummary,
  signedOn: day.nullable(),
  documentRef: z.string().nullable(),
  confirmedAt: instant.nullable(),
  confirmedByMe: z.boolean(),
  closedAt: instant.nullable(),
  /** La personne connectée a écrit cette fiche : elle ne la confirme pas. */
  writtenByMe: z.boolean(),
  createdAt: instant,
  version,
});
export const createdContractResponse = z.strictObject({ contractId: id<ContractId>() });

/** Codes cités par des dépenses, sans fiche que la personne puisse lire. */
export const unregisteredContractsResponse = z.strictObject({
  items: z.array(
    z.strictObject({
      code: z.string(),
      count: z.number(),
      firstOn: day,
      lastOn: day,
      /** Une ligne par devise, jamais additionnées. */
      totals: z.array(z.strictObject({ currency: z.string(), amount: z.string() })),
    }),
  ),
  truncated: z.boolean(),
});

export type ContractKindCode = (typeof contractKinds)[number];
export type PartySideCode = (typeof partySides)[number];
export type LegalNatureCode = (typeof legalNatures)[number];
export type ThirdPartyResponse = z.infer<typeof thirdPartyResponse>;
export type ThirdPartiesResponse = z.infer<typeof thirdPartiesResponse>;
export type ContractsResponse = z.infer<typeof contractsResponse>;
export type ContractResponse = z.infer<typeof contractResponse>;
export type UnregisteredContractsResponse = z.infer<typeof unregisteredContractsResponse>;
export type CreatedThirdPartyResponse = z.infer<typeof createdThirdPartyResponse>;
export type CreatedContractResponse = z.infer<typeof createdContractResponse>;
