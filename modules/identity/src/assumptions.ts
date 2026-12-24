// Durées, limites et coûts des comptes. Les durées et les limites viennent des réglages de la plateforme
// (packages/settings/platform.json) : HYPOTHÈSES à confirmer par Redha. Ce qui reste écrit ici est imposé de l'extérieur.
import { settings } from '@nexttransit/settings';

const { accounts, mail } = settings;
const minute = 60;
const hour = 60 * minute;
const day = 24 * hour;

/** Durées, en secondes. */
export const durations = {
  signupToken: accounts.signupTokenHours * hour,
  recoveryToken: accounts.recoveryTokenMinutes * minute,
  invitation: accounts.invitationDays * day,
  sessionIdle: accounts.sessionIdleHours * hour,
  sessionLifetime: accounts.sessionLifetimeDays * day,
  secondFactorPending: accounts.secondFactorPendingMinutes * minute,
} as const;

/**
 * Second facteur TOTP (RFC 6238). Les applications d'authentification courantes n'acceptent que ces réglages.
 * `window` : périodes d'écart permises de chaque côté, pour une horloge de téléphone un peu décalée.
 */
export const secondFactor = {
  period: 30,
  digits: 6,
  window: 1,
  secretBytes: 20,
  recoveryCodes: accounts.recoveryCodes,
} as const;

export interface Quota {
  minutes: number;
  network?: number;
  pair?: number;
  subject?: number;
  mailbox?: number;
}

export const quotas = accounts.quotas satisfies Record<string, Quota>;

/** Argon2id : minimum de l'OWASP (19 Mio, 2 passages, 1 fil). La base refuse tout autre réglage. */
export const passwordCost = { memoryCost: 19_456, timeCost: 2, parallelism: 1 } as const;

/** Envoi d'un e-mail : nombre d'essais, et attente avant le deuxième, doublée ensuite. */
export const mailDelivery = { attempts: mail.attempts, firstRetrySeconds: mail.firstRetrySeconds } as const;
