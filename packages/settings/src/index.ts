// Réglages de la plateforme : délais, limites et valeurs proposées, lus au démarrage dans un seul fichier.
// Aucune valeur n'est écrite ici, ni remplacée quand elle manque : un fichier incomplet arrête le démarrage.
// Un réglage propre à un client (seuil, tarif, cible) n'a rien à faire ici : il est dans la base, chez ce client.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

const whole = z.int().positive();
const quota = {
  /** Durée de la fenêtre, posée à la première tentative et jamais repoussée. */
  minutes: whole,
};
/** Par réseau, toutes adresses confondues. */
const network = whole;
/** Par adresse depuis un même réseau. */
const pair = whole;
/**
 * Par personne ou par adresse, depuis tous les réseaux. Jamais sur une route publique : plusieurs réseaux suffiraient
 * à fermer la route à quelqu'un d'autre. Le schéma n'en accepte donc pas ailleurs.
 */
const subject = whole;
/**
 * E-mails vers une même adresse. Au-delà, la demande répond pareil mais rien ne part : la personne a déjà reçu des
 * liens, et sa boîte n'est pas inondée.
 */
const mailbox = whole;

const accounts = z
  .strictObject({
    signupTokenHours: whole,
    recoveryTokenMinutes: whole,
    invitationDays: whole,
    /** Sans aucune requête. */
    sessionIdleHours: whole,
    /** Depuis la connexion, quoi qu'il arrive. */
    sessionLifetimeDays: whole,
    /** Entre le mot de passe et le code du second facteur. */
    secondFactorPendingMinutes: whole,
    /** Codes de secours remis à l'activation du second facteur. */
    recoveryCodes: whole,
    /** Limites de tentatives. Beaucoup de personnes partagent parfois une seule adresse IP. */
    quotas: z.strictObject({
      login: z.strictObject({ ...quota, pair, network }),
      signup: z.strictObject({ ...quota, pair, network, mailbox }),
      recovery: z.strictObject({ ...quota, pair, network, mailbox }),
      token: z.strictObject({ ...quota, network }),
      /** Par personne connectée. */
      password: z.strictObject({ ...quota, subject }),
      /** Par personne connectée. */
      invitation: z.strictObject({ ...quota, subject }),
      /**
       * Code du second facteur, par compte. Exception à la règle des routes publiques : seule une personne qui a déjà
       * le mot de passe peut viser ce compte. Elle peut alors le bloquer le temps de la fenêtre, et pas plus.
       */
      secondFactor: z.strictObject({ ...quota, network, subject }),
    }),
  })
  .refine((one) => one.sessionIdleHours <= one.sessionLifetimeDays * 24, {
    path: ['sessionIdleHours'],
    error: 'dépasse la durée de la session',
  });

const settingsSchema = z.strictObject({
  accounts,
  /** Envoi d'un e-mail : l'attente avant le deuxième essai est doublée ensuite. */
  mail: z.strictObject({ attempts: whole, firstRetrySeconds: whole, concurrency: whole }),
  /** Publication et livraison des événements entre modules. */
  events: z.strictObject({
    batchSize: whole,
    relayEverySeconds: whole,
    attempts: whole,
    firstRetrySeconds: whole,
    /** Une tâche finie reste ce temps : un renvoi pendant ce délai ne crée pas de seconde tâche. */
    keepDoneDays: whole,
    keepFailedDays: whole,
    concurrency: whole,
  }),
  /** Passage du moteur d'alertes. Les seuils, eux, sont choisis par chaque client. */
  alerts: z.strictObject({ watchEveryMinutes: whole, concurrency: whole }),
  api: z.strictObject({
    databaseConnections: whole,
    valkeyTimeoutSeconds: whole,
    /** Lignes d'une page de liste. */
    pageSize: whole,
    /** Taille d'un envoi de formulaire, hors fichier importé. */
    formMaxKibibytes: whole,
  }),
  worker: z.strictObject({ databaseConnections: whole }),
  /**
   * Valeurs de départ de l'annexe P, toutes des HYPOTHÈSES : l'écran les propose avec cette marque, et rien ne s'applique
   * avant que le client ne les ait confirmées ou changées.
   */
  proposals: z.strictObject({
    /** SD-07 (délais) et SD-08 (alertes critiques ouvertes). */
    alertPolicy: z.strictObject({ criticalHours: whole, highDays: whole, mediumDays: whole, criticalBudget: whole }),
    /** SD-11 : jours de repos par pays, 1 pour lundi et 7 pour dimanche. Un pays absent n'a aucune proposition. */
    restDaysByCountry: z.record(z.string().regex(/^[A-Z]{2}$/), z.array(z.int().min(1).max(7)).min(1)),
    /** SD-06 : repères pour la date de revue d'une décision, en jours. */
    decisionReviewDays: z.array(whole).min(1),
  }),
});
export type PlatformSettings = z.infer<typeof settingsSchema>;

/** Lit et vérifie un fichier de réglages. Une valeur absente, inconnue ou mal formée est nommée dans l'erreur. */
export function readSettings(file: string): PlatformSettings {
  let content: unknown;
  try {
    content = JSON.parse(readFileSync(file, 'utf8'));
  } catch (cause) {
    throw new Error(`Réglages de la plateforme illisibles : ${file}`, { cause });
  }
  const read = settingsSchema.safeParse(content);
  if (read.success) return read.data;
  const faults = read.error.issues.map(({ path, message }) => `${path.join('.')} : ${message}`);
  throw new Error(`Réglages de la plateforme refusés (${file}) : ${faults.join(' ; ')}`);
}

/** Le fichier livré avec le produit ; PLATFORM_SETTINGS_FILE en désigne un autre, sans toucher au code. */
const shipped = fileURLToPath(new URL('../platform.json', import.meta.url));
export const settings: PlatformSettings = readSettings(process.env['PLATFORM_SETTINGS_FILE'] || shipped);
