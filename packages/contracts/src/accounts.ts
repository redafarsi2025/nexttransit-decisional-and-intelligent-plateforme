// Ce que l'API accepte et rend pour les comptes, les sessions, les invitations et les membres.
import { assignableRoles, defaultLocale, locales, type MembershipId, type OrgNodeId, type TenantId } from '@nexttransit/domain';
import { z } from 'zod';
import { passwordLength, secondFactorCodeLength, textLimits } from './limits.js';

const id = <T extends string>() => z.uuid() as unknown as z.ZodType<T, string>;

export { defaultLocale, locales, type Locale } from '@nexttransit/domain';
/** Langue choisie sur la page, avant la connexion (document maître, §31.3). */
const locale = z.enum(locales).default(defaultLocale);

export const emailAddress = z.string().trim().max(textLimits.email).pipe(z.email());
const password = z.string().min(passwordLength.min).max(passwordLength.max);
/** Un nom tient sur une ligne : un retour à la ligne pourrait fabriquer du texte dans un message. */
const name = z.string().trim().min(1).max(textLimits.name).regex(/^[^\p{Cc}\p{Zl}\p{Zp}]+$/u);
/** 32 octets en base64url. */
const token = z.string().regex(/^[\w-]{43}$/);

// Listes de référence d'ICU, fournies par Node et par les navigateurs. Le fuseau est vérifié par la base.
const currencies = new Set(Intl.supportedValuesOf('currency'));
const regions = new Intl.DisplayNames('en', { type: 'region', fallback: 'none' });
const country = z
  .string()
  .refine((code) => /^[A-Z]{2}$/.test(code) && code !== 'ZZ' && regions.of(code) !== undefined);
const currency = z.string().refine((code) => currencies.has(code));

const account = z.strictObject({ displayName: name, password });

export const emailRequest = z.strictObject({ email: emailAddress, locale });
export const signupCompletion = z.strictObject({
  token,
  account,
  organization: z.strictObject({
    name,
    countryCode: country,
    timezone: z.string().max(textLimits.code),
    currency,
  }),
});
export const loginRequest = z.strictObject({ email: emailAddress, password: z.string().max(passwordLength.max) });
export const recoveryCompletion = z.strictObject({ token, password, locale });
export const passwordChange = z.strictObject({ current: z.string().max(passwordLength.max), next: password });
export const tenantChoice = z.strictObject({ tenantId: id<TenantId>() });
/** Langue de la personne chez le client actif ; `null` : suivre celle du client. Toujours écrite. */
export const personalLocaleChoice = z.strictObject({ locale: z.enum(locales).nullable() });
/** Langue par défaut du client actif, réglée par son administrateur. */
export const defaultLocaleChoice = z.strictObject({ locale: z.enum(locales) });

/** Réponse de `POST /session/open` quand un second facteur est attendu (statut 202). Sinon : 204, sans corps. */
export const loginResponse = z.strictObject({ next: z.literal('second_factor') });
/** Un code à 6 chiffres, ou un code de secours ; espaces et tirets permis. */
const code = z.string().trim().min(secondFactorCodeLength.min).max(secondFactorCodeLength.max);
export const secondFactorCode = z.strictObject({ code });
/** Activer ou retirer le facteur demande le mot de passe et un code : une session volée ne suffit pas. */
export const secondFactorProof = z.strictObject({ password: z.string().max(passwordLength.max), code });
export const secondFactorSetupResponse = z.strictObject({ secret: z.string(), uri: z.string() });
/** Montrés une seule fois. */
export const recoveryCodesResponse = z.strictObject({ recoveryCodes: z.array(z.string()) });

const role = z.enum(assignableRoles);
/** `null` : tout le client. Toujours écrit : un oubli ne doit pas élargir un rôle. */
const nodeId = id<OrgNodeId>().nullable();
export const invitationRequest = z.strictObject({ email: emailAddress, role, nodeId });
/** `account` seulement si l'adresse n'a pas encore de compte. */
export const invitationAcceptance = z.strictObject({ token, account: account.optional() });
export const memberStatusChange = z.strictObject({ status: z.enum(['ACTIVE', 'SUSPENDED', 'REVOKED']) });
/** `validTo: null` : sans fin. */
export const roleRequest = z.strictObject({
  role,
  nodeId,
  validTo: z.iso.datetime().nullable(),
});

const date = z.iso.datetime();
export const meResponse = z.strictObject({
  displayName: z.string(),
  email: z.string(),
  /** Langue de la personne chez le client actif ; le français sans client. */
  locale: z.enum(locales),
  secondFactor: z.strictObject({
    enabled: z.boolean(),
    /** Le client actif exige un second facteur que cette session n'a pas vérifié : `active` est `null`. */
    required: z.boolean(),
  }),
  tenants: z.array(
    z.strictObject({
      tenantId: id<TenantId>(),
      tenantName: z.string(),
      tenantStatus: z.enum(['ACTIVE', 'SUSPENDED', 'CLOSED']),
      membershipStatus: z.enum(['ACTIVE', 'SUSPENDED']),
    }),
  ),
  /** `null` : aucun client choisi, ou plus d'accès à celui qui l'était. */
  active: z
    .strictObject({
      tenantId: id<TenantId>(),
      /** L'appartenance de la personne chez ce client : l'auteur de ses saisies. `null` pour un accès support. */
      membershipId: id<MembershipId>().nullable(),
      /** Langue affichée : `personalLocale`, sinon `defaultLocale`. */
      locale: z.enum(locales),
      defaultLocale: z.enum(locales),
      /** `null` : la personne suit la langue du client. Toujours `null` pour un accès support. */
      personalLocale: z.enum(locales).nullable(),
      /** Fuseau du client (IANA) : toute date s'affiche dans ce fuseau, et une heure saisie s'y lit. */
      timeZone: z.string(),
      /** Ce que la personne peut faire quelque part chez ce client. Le serveur décide à chaque demande. */
      permissions: z.array(z.string()),
    })
    .nullable(),
});
export const membersResponse = z.array(
  z.strictObject({
    id: id<MembershipId>(),
    displayName: z.string(),
    email: z.string(),
    status: z.enum(['ACTIVE', 'SUSPENDED']),
    roles: z.array(
      z.strictObject({
        assignmentId: z.uuid(),
        role: z.string(),
        nodeId,
        validFrom: date,
        validTo: date.nullable(),
      }),
    ),
  }),
);
export const invitationsResponse = z.array(
  z.strictObject({
    id: z.uuid(),
    email: z.string(),
    role: z.string(),
    nodeId,
    invitedBy: id<MembershipId>(),
    expiresAt: date,
  }),
);

/** Codes d'erreur stables. L'écran les traduit ; la réponse ne contient jamais la donnée refusée. */
export const errorCodes = [
  'invalid_request',
  'rule_violated',
  'invalid_token',
  'invalid_credentials',
  'unauthenticated',
  'access_denied',
  'no_active_tenant',
  'second_factor_required',
  'second_factor_enabled',
  'invalid_code',
  'account_required',
  'login_required',
  'wrong_account',
  'already_member',
  'origin_refused',
  'json_required',
  'too_many_requests',
  'unavailable',
  'files_unavailable',
  'not_found',
  'internal',
] as const;
export type ErrorCode = (typeof errorCodes)[number];
export type MeResponse = z.infer<typeof meResponse>;
export type SecondFactorSetupResponse = z.infer<typeof secondFactorSetupResponse>;
export type RecoveryCodesResponse = z.infer<typeof recoveryCodesResponse>;

export const errorResponse = z.strictObject({
  error: z.enum(errorCodes),
  /** Avec `invalid_request` : les champs refusés, jamais leur valeur. */
  fields: z.array(z.string()).optional(),
  /** Avec `rule_violated` : le nom de la règle. */
  rule: z.string().optional(),
});
