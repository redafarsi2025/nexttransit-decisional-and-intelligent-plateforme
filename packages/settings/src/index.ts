// Réglages de la plateforme : délais, limites et valeurs proposées, lus au démarrage dans un seul fichier.
// Aucune valeur n'est écrite ici, ni remplacée quand elle manque : un fichier incomplet arrête le démarrage.
// Un réglage propre à un client (seuil, tarif, cible) n'a rien à faire ici : il est dans la base, chez ce client.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

const whole = z.int().positive();
/** Jours de la semaine ISO 8601 : 1 pour lundi, 7 pour dimanche. */
const sunday = 7;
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
  /** Pièces jointes : taille, contrôle et lecture. HYPOTHÈSES, à fixer pour la production. */
  files: z.strictObject({
    maxMebibytes: whole,
    /** Âge au-delà duquel les signatures de l'antivirus ne suffisent plus : le fichier est refusé, pas accepté sans contrôle. */
    signatureMaxDays: whole,
    /** Durée de vie d'un lien signé vers un fichier. */
    linkSeconds: whole,
    antivirusTimeoutSeconds: whole,
    storageTimeoutSeconds: whole,
    /** Envois par personne connectée. */
    upload: z.strictObject({ ...quota, subject }),
  }),
  /** Saisie sans réseau. HYPOTHÈSES, à fixer après un essai sur de vrais téléphones. */
  field: z.strictObject({
    /** Taille d'un morceau de photo : ce qu'une coupure fait renvoyer au plus. */
    partKibibytes: whole,
    /** Un morceau plus petit n'est reçu qu'une fois par fichier, à la fin. */
    partMinimumKibibytes: whole,
    /** Un envoi de fichier abandonné s'efface après ce délai. */
    partKeepDays: whole,
    /** Fichiers à demi envoyés gardés par personne, comptés à la taille maximale d'un fichier. */
    pendingFiles: whole,
    /** Place que les fichiers à demi envoyés d'un client peuvent prendre. */
    pendingTenantMebibytes: whole,
    /** Morceaux par personne connectée. */
    parts: z.strictObject({ ...quota, subject }),
    /** Au-delà de cet écart entre deux mesures, l'horloge du téléphone a changé : l'heure d'un arrêt est à vérifier. */
    clockToleranceMinutes: whole,
    /** Une saisie gardée plus longtemps sur un téléphone n'arrête pas un équipement sans qu'une personne le confirme. */
    heldDays: whole,
    /** Équipements et ordres de travail que le téléphone garde pour travailler sans réseau. */
    assets: whole,
    workOrders: whole,
  }).refine((one) => one.partMinimumKibibytes <= one.partKibibytes, { error: 'field : partMinimumKibibytes dépasse partKibibytes' }),
  /** Carte : combien de temps le navigateur garde un morceau du fond, dont l'adresse change avec le fichier. */
  map: z.strictObject({ tileDays: whole }),
  /** Positions GPS (§10). HYPOTHÈSES, à fixer après un essai avec de vrais boîtiers. */
  telemetry: z
    .strictObject({
      /** Lecture des nouveaux messages chez Flespi. */
      readEverySeconds: whole,
      /** Chaque lecture reprend un peu avant la dernière mesure connue : deux messages proches arrivent parfois inversés. */
      overlapMinutes: whole,
      /** Une relecture plus longue, à cet intervalle et sur cette durée, trouve les messages arrivés en retard. */
      catchUpEveryMinutes: whole,
      catchUpHours: whole,
      /** Messages demandés à la fois, et pages lues au plus pour un boîtier à chaque passage. */
      pageMessages: whole,
      maxPages: whole,
      requestTimeoutSeconds: whole,
      responseMaxMebibytes: whole,
      /** Avance admise pour l'horloge d'un boîtier ; au-delà, l'heure est fausse et la position refusée. */
      clockToleranceMinutes: whole,
      /** Conservation du message brut, puis des positions (§37.1). */
      rawKeepDays: whole,
      positionKeepDays: whole,
      /** SD-42 : au-delà, un signal est ancien et le trajet montre un trou. */
      silenceMinutes: whole,
      /** Un écran resté ouvert relit les positions à ce rythme. */
      refreshSeconds: whole,
      /** La même lecture, par la même personne, s'inscrit au carnet une fois par fenêtre. */
      readLogMinutes: whole,
      /** Points dessinés au plus pour un jour de trajet. */
      trackPoints: whole,
      /** Longueur maximale d'un uniqueId tel que servi par le catalogue Traccar. */
      traccarUniqueIdMaximumLength: whole,
      /** Hôtes HTTP sans TLS explicitement permis pour le laboratoire local, jamais pour un hôte distant. */
      traccarLocalHosts: z.array(z.string().min(1)).min(1),
      /** Nombre maximal d'hôtes sans TLS explicitement autorisés pour les essais locaux. */
      traccarLocalHostsMaximum: whole,
      /** Tentatives de dépôt webhook côté API, avant rattrapage REST. */
      forwardAttempts: whole,
      /** Délai exponentiel initial des dépôts webhook, en millisecondes. */
      forwardRetryDelayMilliseconds: whole,
      /** Plafond configuré sur Traccar report.maxPositions ; une réponse saturée est subdivisée temporellement. */
      traccarMaxPositionsPerQuery: whole,
      /** Plus petite largeur de plage autorisée lors de la subdivision d'une réponse saturée. */
      traccarMinQueryWindowMilliseconds: whole,
    })
    .refine((one) => one.traccarLocalHosts.length <= one.traccarLocalHostsMaximum, {
      error: 'telemetry : trop d’hôtes locaux sans TLS',
    })
    .refine((one) => one.rawKeepDays <= one.positionKeepDays && one.catchUpHours <= one.rawKeepDays * 24, {
      error: 'telemetry : la relecture tient dans la conservation du message brut, et celle-ci dans la conservation des positions',
    }),
  worker: z.strictObject({ databaseConnections: whole }),
  /** SD-18, HYPOTHÈSE : le nombre de pannes sous lequel l'usage entre deux pannes (FL-15) ne s'affiche pas. */
  indicators: z.strictObject({ minimumFailures: whole }),
  /**
   * Valeurs de départ de l'annexe P, toutes des HYPOTHÈSES : l'écran les propose avec cette marque, et rien ne s'applique
   * avant que le client ne les ait confirmées ou changées.
   */
  proposals: z.strictObject({
    /** SD-07 (délais) et SD-08 (alertes critiques ouvertes). */
    alertPolicy: z.strictObject({ criticalHours: whole, highDays: whole, mediumDays: whole, criticalBudget: whole }),
    /** SD-11 : jours de repos par pays, 1 pour lundi et 7 pour dimanche. Un pays absent n'a aucune proposition. */
    restDaysByCountry: z.record(z.string().regex(/^[A-Z]{2}$/), z.array(z.int().positive().max(sunday)).min(1).max(sunday - 1).refine((days) => new Set(days).size === days.length)),
    /** SD-06 : repères pour la date de revue d'une décision, en jours. */
    decisionReviewDays: z.array(whole).min(1),
  }),
});
export type PlatformSettings = z.infer<typeof settingsSchema>;

/** La plus petite et la plus grande valeur admises d'un réglage, rangées comme les réglages. */
interface Bounds {
  [setting: string]: Bounds | [least: number, most: number];
}
const besidePackage = (file: string) => fileURLToPath(new URL(`../${file}`, import.meta.url));
/**
 * Livrées avec le produit et jamais remplacées par un autre fichier : un réglage ne peut pas annuler une limite de
 * tentatives ni rendre une session presque éternelle. Les changer passe par une demande de fusion.
 */
const bounds = JSON.parse(readFileSync(besidePackage('bounds.json'), 'utf8')) as Bounds;

/** Les nombres hors de leurs bornes, et ceux qui n'en ont pas. */
function outOfBounds(value: unknown, allowed: Bounds[string] | undefined, path: string): string[] {
  if (typeof value === 'number') {
    if (!Array.isArray(allowed)) return [`${path} : aucune borne connue`];
    const [least, most] = allowed;
    return value >= least && value <= most ? [] : [`${path} : ${String(value)} n'est pas entre ${String(least)} et ${String(most)}`];
  }
  if (Array.isArray(value)) return value.flatMap((one) => outOfBounds(one, allowed, path));
  if (typeof value !== 'object' || value === null || Array.isArray(allowed)) return [];
  return Object.entries(value).flatMap(([name, one]) =>
    // Ses jours sont déjà ceux d'une semaine.
    name === 'restDaysByCountry' ? [] : outOfBounds(one, allowed?.[name], path === '' ? name : `${path}.${name}`),
  );
}

/** Lit et vérifie un fichier de réglages. Une valeur absente, inconnue ou mal formée est nommée dans l'erreur. */
export function readSettings(file: string): PlatformSettings {
  let content: unknown;
  try {
    content = JSON.parse(readFileSync(file, 'utf8'));
  } catch (cause) {
    throw new Error(`Réglages de la plateforme illisibles : ${file}`, { cause });
  }
  const read = settingsSchema.safeParse(content);
  const faults = read.success
    ? outOfBounds(read.data, bounds, '')
    : read.error.issues.map(({ path, message }) => `${path.join('.')} : ${message}`);
  if (read.success && faults.length === 0) return read.data;
  throw new Error(`Réglages de la plateforme refusés (${file}) : ${faults.join(' ; ')}`);
}

/** Le fichier livré avec le produit ; PLATFORM_SETTINGS_FILE en désigne un autre, sans toucher au code. */
export const settingsFile = process.env['PLATFORM_SETTINGS_FILE'] || besidePackage('platform.json');
export const settings: PlatformSettings = readSettings(settingsFile);
