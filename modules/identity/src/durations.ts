// Toutes les durées des comptes, en secondes. HYPOTHÈSES, à confirmer par Redha.
const hour = 3600;
const day = 24 * hour;

export const durations = {
  signupToken: day,
  recoveryToken: hour / 2,
  invitation: 7 * day,
  /** Sans aucune requête. */
  sessionIdle: 12 * hour,
  /** Depuis la connexion, quoi qu'il arrive. */
  sessionLifetime: 7 * day,
} as const;
