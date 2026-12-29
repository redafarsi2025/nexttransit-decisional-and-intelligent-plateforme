// Bornes de saisie communes à l'écran, au contrat de l'API et aux modules. Quand la base
// porte aussi la borne, un essai compare les deux : longueurs, politique d'alerte, main-d'œuvre, année d'un modèle. Ce sont des garde-fous techniques, pas des seuils métier : ceux-là sont chez le client.

/** Longueur maximale d'un texte, en caractères. */
export const textLimits = {
  /** Numéro d'un boîtier GPS : un IMEI a 15 chiffres, d'autres marques en ont davantage. */
  deviceIdent: 64,
  /** Code ISO d'une devise. */
  currency: 3,
  /** Code d'une classe, d'un lieu ou d'un système. */
  shortCode: 40,
  /** Code d'un équipement, d'un contrat ou d'un tiers ; numéro de série, d'immatriculation ou de facture. */
  code: 64,
  /** Nom d'une personne, d'une entreprise, d'une catégorie ; marque, modèle, référence. */
  name: 120,
  /** Titre, désignation ou résumé, sur une ligne. */
  title: 200,
  /** Adresse e-mail (RFC 5321). */
  email: 254,
  fileName: 255,
  /** Motif, note, question ou cause, sur une ligne. */
  note: 500,
  /** Constat d'une personne. */
  observation: 1000,
  /** Description ou raison détaillée, sur plusieurs lignes. */
  text: 2000,
} as const;

/** Longueur d'un mot de passe, sans règle de composition. */
export const passwordLength = { min: 12, max: 128 } as const;
/** Code du second facteur : à six chiffres, ou code de secours avec ses séparateurs. */
export const secondFactorCodeLength = { min: 6, max: 32 } as const;

/** Année d'un modèle : écarte une faute de frappe, sans juger l'âge d'un équipement. */
export const modelYearRange = { min: 1900, max: 2200 } as const;

/** Plus grand écart, en jours, entre deux dépenses qui se ressemblent. */
export const duplicateWindowMaximum = 366;

/** Une saisie de main-d'œuvre couvre une seule période de travail. */
export const labourEntryMaximumHours = 24;

/** Première date qu'une saisie accepte : écarte une faute de frappe sur l'année. */
export const earliestDay = '1900-01-01';
/** Dernière date qu'une saisie accepte, pour la même raison. */
export const latestDay = '2999-12-31';

/** Dernière page qu'une liste accepte de rendre. */
export const lastPage = 10_000;

/** Politique d'alerte : bornes de `decision.alert_policy` et `decision.rule_setting`. Les valeurs sont celles du client. */
export const alertPolicyMaximum = { criticalHours: 720, highDays: 90, mediumDays: 90, criticalBudget: 100 } as const;
export const waitDaysMaximum = 90;

/** Plus longue période de relevés pour mesurer l'usage moyen, en jours. La durée elle-même est celle du client. */
export const usageDaysMaximum = 3650;

/** Plus longue durée de validité d'une mesure d'inspection, en jours. La durée elle-même est celle du client. */
export const validityDaysMaximum = 3650;

/** Plus long préavis avant l'échéance d'un document, en jours. Le préavis lui-même est celui du client. */
export const documentNoticeMaximum = 3650;

/** Délai estimé d'une option, en heures. */
export const estimatedDelayMaximum = 100_000;

/** Un montant exact écrit en texte, et un nombre de journées d'arrêt : les formes que la base accepte. */
export const amountPattern = String.raw`\d{1,12}(\.\d{1,2})?`;
export const stopDaysPattern = String.raw`\d{1,4}(\.\d)?`;

/** Jours de la semaine ISO 8601 : 1 pour lundi, 7 pour dimanche. */
export const lastWeekday = 7;

/** Nombre d'éléments qu'une seule demande accepte. */
export const listLimits = {
  /** Alertes rapprochées versées à l'ouverture d'un dossier. */
  relatedAlerts: 20,
  /** Causes possibles notées à l'ouverture d'un dossier. */
  causes: 10,
  /** Options comparées à l'ouverture d'un dossier. */
  options: 10,
  /** Leçons les plus récentes montrées avec le suivi des décisions. */
  lessons: 10,
  /** Avertissements acceptés sur une dépense. */
  acceptedIssues: 20,
  /** Anomalies traitées par un ordre de travail. */
  workOrderDefects: 50,
  /** Entretiens traités par un ordre préventif. */
  workOrderServices: 50,
  /** Points mesurés pendant une inspection. */
  inspectionMeasurements: 100,
  /** Lignes de coût d'une option. */
  optionCosts: 20,
  /** Lignes du coût réel relevé à une revue. */
  reviewCosts: 200,
  /** Fichiers joints à un même enregistrement, hors ceux qui ont été retirés. */
  attachments: 20,
  /** Coûts prévus et réels les plus récents montrés avec le suivi des décisions. */
  comparedCosts: 10,
  /** Cartes de l'accueil (§31.8) : au plus huit, quel que soit le rôle. */
  homeCards: 8,
  /** Lignes montrées par une carte de l'accueil ; la suite s'ouvre dans sa liste. */
  homeLines: 3,
  /** Lieux nommés dans la portée de l'accueil ; les autres se comptent. */
  homePlaces: 3,
} as const;

/**
 * Saisie sans réseau, côté téléphone, en secondes : attente avant un nouvel essai d'envoi, et avant d'ouvrir la page
 * gardée quand le serveur ne répond pas. Le service worker (`apps/web/public/sw.js`) reprend la seconde valeur.
 */
export const fieldWait = { retrySeconds: 30, pageSeconds: 4 } as const;

/** Un formulaire resté sans réponse et renvoyé à l'identique dans ce délai est la même saisie (HYPOTHÈSE). */
export const repeatMinutes = 10;

/** Au-delà, l'indicateur ne s'ouvre pas : la personne choisit une période plus courte. */
export const indicatorLineLimit = 50_000;

/** Position d'un site en degrés décimaux (WGS 84). Six décimales : une dizaine de centimètres. */
export const positionLimits = { latitude: 90, longitude: 180, decimals: 6 } as const;
