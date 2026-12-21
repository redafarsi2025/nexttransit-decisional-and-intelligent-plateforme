// HYPOTHÈSES des comptes, à confirmer par Redha : toutes les durées, limites et coûts, réunis ici seulement.
const hour = 3600;
const day = 24 * hour;

/** Durées, en secondes. */
export const durations = {
  signupToken: day,
  recoveryToken: hour / 2,
  invitation: 7 * day,
  /** Sans aucune requête. */
  sessionIdle: 12 * hour,
  /** Depuis la connexion, quoi qu'il arrive. */
  sessionLifetime: 7 * day,
  /** Entre le mot de passe et le code du second facteur. */
  secondFactorPending: 5 * 60,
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
  recoveryCodes: 10,
  issuer: 'NextTransit',
} as const;

export interface Quota {
  /** Durée de la fenêtre, posée à la première tentative et jamais repoussée. */
  seconds: number;
  /** Par réseau, toutes adresses confondues. */
  network?: number;
  /** Par adresse depuis un même réseau. */
  pair?: number;
  /**
   * Par personne ou par adresse, depuis tous les réseaux. Jamais sur une route publique :
   * plusieurs réseaux suffiraient à fermer la route à quelqu'un d'autre.
   */
  subject?: number;
  /**
   * E-mails vers une même adresse. Au-delà, la demande répond pareil mais rien ne part :
   * la personne a déjà reçu des liens, et sa boîte n'est pas inondée.
   */
  mailbox?: number;
}

/** Limites de tentatives. Beaucoup de personnes partagent parfois une seule adresse IP. */
export const quotas = {
  login: { seconds: 15 * 60, pair: 10, network: 300 },
  signup: { seconds: hour, pair: 3, network: 100, mailbox: 10 },
  recovery: { seconds: hour, pair: 3, network: 100, mailbox: 10 },
  token: { seconds: 15 * 60, network: 60 },
  /** Par personne connectée. */
  password: { seconds: 15 * 60, subject: 10 },
  /** Par personne connectée. */
  invitation: { seconds: hour, subject: 100 },
  /**
   * Code du second facteur, par compte. Exception à la règle des routes publiques : seule une personne qui a
   * déjà le mot de passe peut viser ce compte. Elle peut alors le bloquer un quart d'heure, et pas plus.
   */
  secondFactor: { seconds: 15 * 60, network: 60, subject: 10 },
} as const satisfies Record<string, Quota>;

/** Argon2id : minimum de l'OWASP (19 Mio, 2 passages, 1 fil). La base refuse tout autre réglage. */
export const passwordCost = { memoryCost: 19_456, timeCost: 2, parallelism: 1 } as const;

/** Envoi d'un e-mail : nombre d'essais, et attente avant le deuxième, doublée ensuite. */
export const mailDelivery = { attempts: 5, firstRetrySeconds: 5 } as const;
