// Où est l'équipement et qui l'a (mission 3.7). Un transfert demande une arrivée confirmée ; une affectation nomme une
// équipe, ou une personne si le client a fait sa formalité (loi 18-07). Les règles sont dans modules/assets et
// modules/organization.
import type { AssetAssignmentId, AssetId, AssetMovementId, OrgNodeId, PersonId } from '@nexttransit/domain';
import { z } from 'zod';
import { localDateTime, optionalTextLine, textLine } from './fleet.js';
import { textLimits } from './limits.js';

const id = <T extends string>() => z.uuid() as unknown as z.ZodType<T, string>;
const instant = z.iso.datetime({ offset: true });
const reason = textLine(textLimits.note);

export const personKinds = ['EMPLOYEE', 'DRIVER', 'CONTRACTOR'] as const;
export const holderKinds = ['PERSON', 'TEAM'] as const;

// ————— Demandes —————

export const teamRequest = z.strictObject({
  parentId: id<OrgNodeId>(),
  code: textLine(textLimits.shortCode),
  name: textLine(textLimits.name),
});

export const personRequest = z.strictObject({
  name: textLine(textLimits.name),
  kind: z.enum(personKinds),
  employer: optionalTextLine(textLimits.name),
});
/** Permettre de nommer des personnes demande la référence de la formalité ; l'arrêter n'en demande pas. */
export const personPolicyRequest = z
  .strictObject({ allowed: z.boolean(), legalReference: optionalTextLine(textLimits.title) })
  .refine(({ allowed, legalReference }) => !allowed || legalReference !== null, { path: ['legalReference'] });

export const movementRequest = z.strictObject({
  toSiteId: id<OrgNodeId>(),
  departedAt: localDateTime,
  reason: optionalTextLine(textLimits.note),
});
export const arrivalRequest = z.strictObject({ arrivedAt: localDateTime });
export const movementCancelRequest = z.strictObject({ reason });

export const assignmentRequest = z
  .strictObject({
    holder: z.discriminatedUnion('kind', [
      z.strictObject({ kind: z.literal('PERSON'), id: id<PersonId>() }),
      z.strictObject({ kind: z.literal('TEAM'), id: id<OrgNodeId>() }),
    ]),
    startsAt: localDateTime,
    /** `null` : l'a encore. */
    endsAt: localDateTime.nullable(),
  })
  .refine(({ startsAt, endsAt }) => endsAt === null || startsAt <= endsAt, { path: ['endsAt'] });
export const assignmentEndRequest = z.strictObject({ endsAt: localDateTime });
export const assignmentVoidRequest = z.strictObject({ reason });

/** Heure locale du client ; absente : maintenant. */
export const custodyQuery = z.strictObject({ at: localDateTime.optional() });

// ————— Réponses —————

const site = z.strictObject({ id: id<OrgNodeId>(), name: z.string() });
/** `name` à `null` : la personne n'a pas le droit de le lire. Une équipe a toujours son nom. */
const holder = z.strictObject({ kind: z.enum(holderKinds), name: z.string().nullable() });
const openMovement = z.strictObject({
  id: id<AssetMovementId>(),
  from: site,
  to: site,
  departedAt: instant,
  reason: z.string().nullable(),
  /** La personne peut confirmer l'arrivée, ou annuler le départ. */
  canReceive: z.boolean(),
  canCancel: z.boolean(),
});
const asset = { assetId: id<AssetId>(), code: z.string(), className: z.string() };

export const custodyResponse = z.strictObject({
  /** Transferts dont l'arrivée n'est pas confirmée, vus du départ ou de l'arrivée ; les plus anciens d'abord. */
  enRoute: z.array(openMovement.extend({ ...asset, canOpen: z.boolean() })),
  /** Équipements du parc, avec ceux qui les ont. */
  assets: z.array(z.strictObject({ ...asset, site, holder: holder.nullable(), since: instant.nullable(), enRoute: z.boolean() })),
  /** Il y en a d'autres : seuls les premiers sont rendus. */
  truncated: z.boolean(),
  /** Équipements confiés à quelqu'un, et ceux que personne n'est enregistré avoir. */
  held: z.number().int().nonnegative(),
  free: z.number().int().nonnegative(),
  canReadNames: z.boolean(),
});

export const assetCustodyResponse = z.strictObject({
  assetId: id<AssetId>(),
  code: z.string(),
  site,
  movement: openMovement.nullable(),
  /** Qui l'avait, et où il était, à l'instant demandé. */
  answer: z.strictObject({
    at: instant,
    /** `null` : inconnu, l'équipement n'était pas encore enregistré ; ou en route, et `transit` le dit. */
    site: site.nullable(),
    transit: z.strictObject({ from: site, to: site }).nullable(),
    /** `null` : personne n'est enregistré à cet instant. */
    holder: holder.nullable(),
    /** Sorti du parc à cet instant : il n'est plus nulle part. */
    exited: z.boolean(),
  }),
  movements: z.array(
    z.strictObject({
      id: id<AssetMovementId>(),
      from: site,
      to: site,
      departedAt: instant,
      arrivedAt: instant.nullable(),
      reason: z.string().nullable(),
      /** `null` : un ancien membre, ou l'arrivée n'est pas confirmée. */
      receivedBy: z.string().nullable(),
      cancelled: z.strictObject({ at: instant, by: z.string().nullable(), reason: z.string() }).nullable(),
    }),
  ),
  assignments: z.array(
    z.strictObject({
      id: id<AssetAssignmentId>(),
      holder,
      startsAt: instant,
      endsAt: instant.nullable(),
      /** `reason` à `null` : un motif peut citer quelqu'un, il se lit avec le même droit que les noms. */
      voided: z.strictObject({ at: instant, by: z.string().nullable(), reason: z.string().nullable() }).nullable(),
    }),
  ),
  /** Il y en a d'autres : seuls les plus récents sont rendus. */
  truncated: z.boolean(),
  canTransfer: z.boolean(),
  canAssign: z.boolean(),
  canReadNames: z.boolean(),
});

/** Réponse à qui affecte des équipements. `policy` à `null` : jamais réglé, donc aucune personne ne se nomme. */
export const peopleResponse = z.strictObject({
  policy: z
    .strictObject({ allowed: z.boolean(), legalReference: z.string().nullable(), setBy: z.string().nullable(), setAt: instant })
    .nullable(),
  /** Sans celles qui sont parties. */
  people: z.array(
    z.strictObject({
      id: id<PersonId>(),
      name: z.string(),
      kind: z.enum(personKinds),
      employer: z.string().nullable(),
    }),
  ),
  canAuthorize: z.boolean(),
});

export type PersonKind = (typeof personKinds)[number];
export type HolderKind = (typeof holderKinds)[number];
export type MovementRequest = z.infer<typeof movementRequest>;
export type AssignmentRequest = z.infer<typeof assignmentRequest>;
export type PersonRequest = z.infer<typeof personRequest>;
export type PersonPolicyRequest = z.infer<typeof personPolicyRequest>;
export type CustodyResponse = z.infer<typeof custodyResponse>;
export type AssetCustodyResponse = z.infer<typeof assetCustodyResponse>;
export type PeopleResponse = z.infer<typeof peopleResponse>;
