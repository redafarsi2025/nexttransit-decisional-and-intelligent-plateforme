// Les trois clients de démonstration. Tout est fictif : aucune entreprise, aucune personne, aucune marque réelle.
// Chaque équipement, site, fournisseur et compte porte « démo » ou « fictif » : l'écran, la capture ou l'export qui en
// nomme un le dit donc aussi. Le nom du client, lui, ne se lit que sur la page « Mon compte ».
// Les montants sont des exemples plausibles, pas des prix constatés.

export interface DemoVehicle {
  code: string;
  site: string;
  classCode: string;
  model: string;
  year: number;
  /** Compteur au début de l'histoire, et usage d'un jour travaillé. */
  km?: { start: number; perDay: number };
  hours?: { start: number; perDay: number };
  /** Litres pour 100 km, ou litres par heure sans compteur kilométrique. */
  consumption: number;
  contract?: string;
}

export interface DemoSector {
  slug: string;
  tenantName: string;
  entity: { code: string; name: string };
  sites: { code: string; name: string }[];
  /** Site qui porte les dépenses communes : salaires, loyers, frais généraux. */
  headquarters: string;
  /** `tank` : litres du réservoir, pour des pleins vraisemblables. */
  classes: { code: string; name: string; tank: number; meters: { kind: 'KM' | 'HOURS'; maxDailyUsage: string }[] }[];
  vehicles: DemoVehicle[];
  suppliers: { fuel: string; parts: string; tyres: string; insurance: string; workshop: string; subcontractor: string };
  /** Dépenses de chaque mois, en dinars. La sous-traitance est rattachée au premier contrat. */
  monthly: { payroll: number; premises: number; overhead: number; subcontracting: number };
  /** Équipements dont l'histoire parle, par leur code. */
  cast: {
    /** Trois fois la même panne : le dossier à décider. */
    repeat: string;
    /** Réparé, en attente de la signature du chef d'atelier. */
    toSign: string;
    /** Créneau d'atelier tenu à l'heure. */
    slot: string;
    /** Contrôle légal qui a débordé. */
    inspection: string;
    /** Usure des pneus ou du train de roulement : la décision déjà prise. */
    wear: string;
    /** Anomalie signalée en arabe, à trier. */
    toTriage: string;
    /** Anomalie rejetée avec son motif, et relevé de compteur impossible. */
    falseAlarm: string;
    /** Bruit que personne d'autre n'a confirmé : l'abstention. */
    uncertain: string;
    /** Sans aucune nouvelle depuis deux mois. */
    silent: string;
    /** Sorti du parc. */
    retired: string;
    /** Consomme nettement plus que les autres. */
    thirsty: string;
  };
  texts: {
    failure: string;
    failureAgain: string;
    failureThird: string;
    repair: string;
    part: string;
    cause: string;
    replaceSummary: string;
    replaceConsequences: string;
    idleConsequences: string;
    toSignDefect: string;
    toSignRepair: string;
    toSignPart: string;
    toSignCause: string;
    slotWork: string;
    wearDefect: string;
    wearQuestion: string;
    wearAct: string;
    arabicDefect: string;
    falseAlarm: string;
    falseAlarmReason: string;
    uncertainDefect: string;
  };
  /** Montants, en dinars, des réparations et des options de l'histoire. */
  amounts: { part: number; labour: number; replacement: number; wear: number };
}

/** Aucune marque réelle : un prospect ne doit pas lire un jugement sur un constructeur. */
export const demoMake = 'Marque fictive';

export const transport: DemoSector = {
  slug: 'transport',
  tenantName: 'DÉMO Transport (données fictives)',
  entity: { code: 'DEMO-TR', name: 'Transport démo (fictif)' },
  sites: [
    { code: 'DEP-ALG', name: 'Dépôt Alger (démo)' },
    { code: 'DEP-ORN', name: 'Dépôt Oran (démo)' },
  ],
  headquarters: 'DEP-ALG',
  classes: [
    { code: 'TRACTEUR', name: 'Tracteur routier', tank: 600, meters: [{ kind: 'KM', maxDailyUsage: '1100' }] },
    { code: 'PORTEUR', name: 'Camion porteur', tank: 300, meters: [{ kind: 'KM', maxDailyUsage: '800' }] },
  ],
  vehicles: [
    { code: 'DEMO-TR-01', site: 'DEP-ALG', classCode: 'TRACTEUR', model: 'Tracteur démo 440', year: 2021, km: { start: 312_400, perDay: 420 }, consumption: 33, contract: 'DEMO-CT-CIMENT' },
    { code: 'DEMO-TR-02', site: 'DEP-ALG', classCode: 'TRACTEUR', model: 'Tracteur démo 440', year: 2021, km: { start: 298_150, perDay: 440 }, consumption: 32, contract: 'DEMO-CT-CIMENT' },
    { code: 'DEMO-TR-03', site: 'DEP-ALG', classCode: 'TRACTEUR', model: 'Tracteur démo 400', year: 2016, km: { start: 684_900, perDay: 390 }, consumption: 37, contract: 'DEMO-CT-CIMENT' },
    { code: 'DEMO-TR-04', site: 'DEP-ORN', classCode: 'TRACTEUR', model: 'Tracteur démo 440', year: 2022, km: { start: 187_300, perDay: 460 }, consumption: 32, contract: 'DEMO-CT-CONTENEURS' },
    { code: 'DEMO-TR-05', site: 'DEP-ORN', classCode: 'TRACTEUR', model: 'Tracteur démo 400', year: 2018, km: { start: 521_700, perDay: 410 }, consumption: 34, contract: 'DEMO-CT-CONTENEURS' },
    { code: 'DEMO-TR-06', site: 'DEP-ORN', classCode: 'TRACTEUR', model: 'Tracteur démo 380', year: 2011, km: { start: 948_200, perDay: 260 }, consumption: 39 },
    { code: 'DEMO-PT-01', site: 'DEP-ALG', classCode: 'PORTEUR', model: 'Porteur démo 190', year: 2020, km: { start: 142_600, perDay: 210 }, consumption: 24, contract: 'DEMO-CT-DISTRIBUTION' },
    { code: 'DEMO-PT-02', site: 'DEP-ALG', classCode: 'PORTEUR', model: 'Porteur démo 190', year: 2020, km: { start: 151_050, perDay: 220 }, consumption: 24, contract: 'DEMO-CT-DISTRIBUTION' },
    { code: 'DEMO-PT-03', site: 'DEP-ORN', classCode: 'PORTEUR', model: 'Porteur démo 160', year: 2017, km: { start: 233_800, perDay: 190 }, consumption: 23, contract: 'DEMO-CT-DISTRIBUTION' },
    { code: 'DEMO-PT-04', site: 'DEP-ORN', classCode: 'PORTEUR', model: 'Porteur démo 160', year: 2018, km: { start: 205_400, perDay: 180 }, consumption: 23 },
  ],
  suppliers: {
    fuel: 'Station démo (fictif)',
    parts: 'Pièces démo (fictif)',
    tyres: 'Pneus démo (fictif)',
    insurance: 'Assurance démo (fictif)',
    workshop: 'Garage démo (fictif)',
    subcontractor: 'Affrètement démo (fictif)',
  },
  monthly: { payroll: 1_480_000, premises: 220_000, overhead: 165_000, subcontracting: 390_000 },
  cast: {
    repeat: 'DEMO-TR-03',
    toSign: 'DEMO-PT-02',
    slot: 'DEMO-TR-01',
    inspection: 'DEMO-TR-04',
    wear: 'DEMO-TR-02',
    toTriage: 'DEMO-PT-01',
    falseAlarm: 'DEMO-TR-05',
    uncertain: 'DEMO-PT-03',
    silent: 'DEMO-PT-04',
    retired: 'DEMO-TR-06',
    thirsty: 'DEMO-TR-05',
  },
  texts: {
    failure: 'Perte de puissance en montée, puis arrêt du moteur sur la route.',
    failureAgain: 'Même perte de puissance que la dernière fois, fumée noire, camion arrêté.',
    failureThird: 'Troisième fois : perte de puissance et arrêt au départ du dépôt, camion chargé.',
    repair: 'Contrôler la suralimentation et remplacer la pièce en cause',
    part: 'Turbocompresseur échange standard',
    cause: 'Jeu dans le turbocompresseur, huile dans le circuit d’air.',
    replaceSummary: 'Remplacer le tracteur DEMO-TR-03',
    replaceConsequences: 'Fin des arrêts répétés sur le contrat ciment. Investissement élevé et délai de livraison à négocier.',
    idleConsequences: 'Le contrat ciment tourne avec deux tracteurs au lieu de trois. Aucun coût d’atelier, mais des livraisons en retard.',
    toSignDefect: 'Freinage qui tire à gauche, constaté en livraison.',
    toSignRepair: 'Contrôler l’essieu avant et remplacer les plaquettes',
    toSignPart: 'Jeu de plaquettes avant',
    toSignCause: 'Plaquettes usées de façon inégale, étrier nettoyé et graissé.',
    slotWork: 'Vidange et filtres, créneau d’atelier réservé',
    wearDefect: 'Pneus de l’essieu moteur proches de la limite d’usure.',
    wearQuestion: 'Changer maintenant les quatre pneus moteurs, ou attendre le prochain passage à l’atelier ?',
    wearAct: 'Changer les quatre pneus de l’essieu moteur',
    arabicDefect: 'ضوء تحذير الزيت يبقى مضاءً بعد تشغيل المحرك، والشاحنة ما زالت تسير.',
    falseAlarm: 'Voyant de porte allumé en roulant.',
    falseAlarmReason: 'Porte mal fermée, rien à réparer après contrôle.',
    uncertainDefect: 'Bruit sourd à l’arrière sur piste, non reproduit à l’atelier.',
  },
  amounts: { part: 285_000, labour: 48_000, replacement: 14_500_000, wear: 236_000 },
};

export const logistics: DemoSector = {
  slug: 'logistique',
  tenantName: 'DÉMO Logistique (données fictives)',
  entity: { code: 'DEMO-LG', name: 'Logistique démo (fictif)' },
  sites: [
    { code: 'ENT-BLI', name: 'Entrepôt Blida (démo)' },
    { code: 'PLT-SET', name: 'Plateforme Sétif (démo)' },
  ],
  headquarters: 'ENT-BLI',
  classes: [
    {
      code: 'PORTEUR_FRIGO',
      name: 'Porteur frigorifique',
      tank: 300,
      // Kilomètres du camion, heures du groupe froid.
      meters: [{ kind: 'KM', maxDailyUsage: '800' }, { kind: 'HOURS', maxDailyUsage: '24' }],
    },
    { code: 'UTILITAIRE', name: 'Utilitaire de livraison', tank: 75, meters: [{ kind: 'KM', maxDailyUsage: '500' }] },
    { code: 'CHARIOT', name: 'Chariot élévateur', tank: 60, meters: [{ kind: 'HOURS', maxDailyUsage: '24' }] },
  ],
  vehicles: [
    { code: 'DEMO-PF-01', site: 'ENT-BLI', classCode: 'PORTEUR_FRIGO', model: 'Frigo démo 12T', year: 2021, km: { start: 118_300, perDay: 230 }, hours: { start: 5_240, perDay: 9 }, consumption: 27, contract: 'DEMO-CT-FRAIS' },
    { code: 'DEMO-PF-02', site: 'ENT-BLI', classCode: 'PORTEUR_FRIGO', model: 'Frigo démo 12T', year: 2017, km: { start: 264_900, perDay: 215 }, hours: { start: 11_870, perDay: 9 }, consumption: 29, contract: 'DEMO-CT-FRAIS' },
    { code: 'DEMO-PF-03', site: 'PLT-SET', classCode: 'PORTEUR_FRIGO', model: 'Frigo démo 12T', year: 2020, km: { start: 157_200, perDay: 240 }, hours: { start: 7_010, perDay: 9 }, consumption: 27, contract: 'DEMO-CT-FRAIS' },
    { code: 'DEMO-VU-01', site: 'ENT-BLI', classCode: 'UTILITAIRE', model: 'Fourgon démo 3T5', year: 2022, km: { start: 61_400, perDay: 130 }, consumption: 11, contract: 'DEMO-CT-MESSAGERIE' },
    { code: 'DEMO-VU-02', site: 'ENT-BLI', classCode: 'UTILITAIRE', model: 'Fourgon démo 3T5', year: 2022, km: { start: 58_750, perDay: 125 }, consumption: 11, contract: 'DEMO-CT-MESSAGERIE' },
    { code: 'DEMO-VU-03', site: 'PLT-SET', classCode: 'UTILITAIRE', model: 'Fourgon démo 3T5', year: 2019, km: { start: 139_600, perDay: 140 }, consumption: 12, contract: 'DEMO-CT-MESSAGERIE' },
    { code: 'DEMO-VU-04', site: 'PLT-SET', classCode: 'UTILITAIRE', model: 'Fourgon démo 3T5', year: 2012, km: { start: 287_300, perDay: 90 }, consumption: 13 },
    { code: 'DEMO-CH-01', site: 'ENT-BLI', classCode: 'CHARIOT', model: 'Chariot démo 2T5', year: 2020, hours: { start: 6_320, perDay: 7 }, consumption: 3, contract: 'DEMO-CT-ENTREPOSAGE' },
    { code: 'DEMO-CH-02', site: 'ENT-BLI', classCode: 'CHARIOT', model: 'Chariot démo 2T5', year: 2019, hours: { start: 7_980, perDay: 7 }, consumption: 3, contract: 'DEMO-CT-ENTREPOSAGE' },
    { code: 'DEMO-CH-03', site: 'PLT-SET', classCode: 'CHARIOT', model: 'Chariot démo 3T', year: 2018, hours: { start: 9_150, perDay: 6 }, consumption: 3.5, contract: 'DEMO-CT-ENTREPOSAGE' },
  ],
  suppliers: {
    fuel: 'Station démo (fictif)',
    parts: 'Froid et pièces démo (fictif)',
    tyres: 'Pneus démo (fictif)',
    insurance: 'Assurance démo (fictif)',
    workshop: 'Atelier froid démo (fictif)',
    subcontractor: 'Intérim quai démo (fictif)',
  },
  monthly: { payroll: 1_720_000, premises: 860_000, overhead: 240_000, subcontracting: 310_000 },
  cast: {
    repeat: 'DEMO-PF-02',
    toSign: 'DEMO-CH-02',
    slot: 'DEMO-PF-01',
    inspection: 'DEMO-PF-03',
    wear: 'DEMO-VU-03',
    toTriage: 'DEMO-VU-01',
    falseAlarm: 'DEMO-VU-02',
    uncertain: 'DEMO-CH-01',
    silent: 'DEMO-CH-03',
    retired: 'DEMO-VU-04',
    thirsty: 'DEMO-VU-03',
  },
  texts: {
    failure: 'Le groupe froid ne descend plus en température, tournée de produits frais arrêtée.',
    failureAgain: 'Même défaut du groupe froid, température en hausse après deux heures.',
    failureThird: 'Troisième fois : le groupe froid s’arrête au chargement, marchandise transférée.',
    repair: 'Contrôler le circuit frigorifique et remplacer la pièce en cause',
    part: 'Compresseur de groupe froid échange standard',
    cause: 'Compresseur fatigué, pression insuffisante en charge.',
    replaceSummary: 'Remplacer le porteur frigorifique DEMO-PF-02',
    replaceConsequences: 'Fin des ruptures de froid sur le contrat des produits frais. Investissement élevé et délai de carrosserie.',
    idleConsequences: 'Le contrat des produits frais tourne avec deux camions au lieu de trois. Aucun coût d’atelier, mais des tournées refusées.',
    toSignDefect: 'Le mât descend tout seul avec une palette en hauteur.',
    toSignRepair: 'Contrôler le circuit hydraulique du mât et remplacer les joints',
    toSignPart: 'Jeu de joints de vérin de levage',
    toSignCause: 'Joints de vérin usés, fuite interne.',
    slotWork: 'Révision du groupe froid, créneau d’atelier réservé',
    wearDefect: 'Pneus avant usés sur le bord extérieur.',
    wearQuestion: 'Changer maintenant les pneus avant, ou attendre le prochain passage à l’atelier ?',
    wearAct: 'Changer les pneus avant et régler le train',
    arabicDefect: 'باب الصندوق الخلفي لا يُغلق جيدًا أثناء التوصيل.',
    falseAlarm: 'Voyant de pression des pneus allumé.',
    falseAlarmReason: 'Pressions correctes au contrôle, voyant réinitialisé.',
    uncertainDefect: 'Direction plus dure à froid, non reproduit à l’atelier.',
  },
  amounts: { part: 410_000, labour: 62_000, replacement: 16_800_000, wear: 58_000 },
};

export const construction: DemoSector = {
  slug: 'btph',
  tenantName: 'DÉMO BTPH (données fictives)',
  entity: { code: 'DEMO-BT', name: 'Travaux publics démo (fictif)' },
  sites: [
    { code: 'CH-ROUTE', name: 'Chantier route Médéa (démo)' },
    { code: 'CH-RESEAU', name: 'Chantier réseau Béjaïa (démo)' },
    { code: 'PARC-MAT', name: 'Parc matériel Boumerdès (démo)' },
  ],
  headquarters: 'PARC-MAT',
  classes: [
    { code: 'PELLE', name: 'Pelle hydraulique', tank: 350, meters: [{ kind: 'HOURS', maxDailyUsage: '24' }] },
    { code: 'CHARGEUSE', name: 'Chargeuse', tank: 280, meters: [{ kind: 'HOURS', maxDailyUsage: '24' }] },
    { code: 'COMPACTEUR', name: 'Compacteur', tank: 240, meters: [{ kind: 'HOURS', maxDailyUsage: '24' }] },
    {
      code: 'CAMION_BENNE',
      name: 'Camion benne',
      tank: 300,
      meters: [{ kind: 'KM', maxDailyUsage: '600' }, { kind: 'HOURS', maxDailyUsage: '24' }],
    },
    { code: 'GROUPE_ELEC', name: 'Groupe électrogène', tank: 250, meters: [{ kind: 'HOURS', maxDailyUsage: '24' }] },
  ],
  vehicles: [
    { code: 'DEMO-PE-01', site: 'CH-ROUTE', classCode: 'PELLE', model: 'Pelle démo 22T', year: 2020, hours: { start: 6_840, perDay: 8 }, consumption: 17, contract: 'DEMO-CHT-ROUTE' },
    { code: 'DEMO-PE-02', site: 'CH-ROUTE', classCode: 'PELLE', model: 'Pelle démo 22T', year: 2015, hours: { start: 13_460, perDay: 8 }, consumption: 19, contract: 'DEMO-CHT-ROUTE' },
    { code: 'DEMO-PE-03', site: 'CH-RESEAU', classCode: 'PELLE', model: 'Pelle démo 14T', year: 2019, hours: { start: 7_920, perDay: 7 }, consumption: 13, contract: 'DEMO-CHT-RESEAU' },
    { code: 'DEMO-CG-01', site: 'CH-ROUTE', classCode: 'CHARGEUSE', model: 'Chargeuse démo 3 m3', year: 2018, hours: { start: 9_310, perDay: 7 }, consumption: 15, contract: 'DEMO-CHT-ROUTE' },
    { code: 'DEMO-CO-01', site: 'CH-ROUTE', classCode: 'COMPACTEUR', model: 'Compacteur démo 12T', year: 2019, hours: { start: 5_180, perDay: 6 }, consumption: 11, contract: 'DEMO-CHT-ROUTE' },
    { code: 'DEMO-CB-01', site: 'CH-ROUTE', classCode: 'CAMION_BENNE', model: 'Benne démo 6x4', year: 2019, km: { start: 176_500, perDay: 160 }, hours: { start: 8_640, perDay: 8 }, consumption: 42, contract: 'DEMO-CHT-ROUTE' },
    { code: 'DEMO-CB-02', site: 'CH-ROUTE', classCode: 'CAMION_BENNE', model: 'Benne démo 6x4', year: 2019, km: { start: 181_900, perDay: 155 }, hours: { start: 8_810, perDay: 8 }, consumption: 42, contract: 'DEMO-CHT-ROUTE' },
    { code: 'DEMO-CB-03', site: 'CH-RESEAU', classCode: 'CAMION_BENNE', model: 'Benne démo 6x4', year: 2017, km: { start: 243_100, perDay: 140 }, hours: { start: 11_050, perDay: 7 }, consumption: 44, contract: 'DEMO-CHT-RESEAU' },
    { code: 'DEMO-GE-01', site: 'PARC-MAT', classCode: 'GROUPE_ELEC', model: 'Groupe démo 100 kVA', year: 2018, hours: { start: 4_270, perDay: 5 }, consumption: 14 },
    { code: 'DEMO-CG-02', site: 'PARC-MAT', classCode: 'CHARGEUSE', model: 'Chargeuse démo 2 m3', year: 2008, hours: { start: 17_900, perDay: 4 }, consumption: 16 },
  ],
  suppliers: {
    fuel: 'Citerne chantier démo (fictif)',
    parts: 'Hydraulique démo (fictif)',
    tyres: 'Trains et pneus démo (fictif)',
    insurance: 'Assurance démo (fictif)',
    workshop: 'Atelier engins démo (fictif)',
    subcontractor: 'Terrassement démo (fictif)',
  },
  monthly: { payroll: 2_350_000, premises: 180_000, overhead: 295_000, subcontracting: 720_000 },
  cast: {
    repeat: 'DEMO-PE-02',
    toSign: 'DEMO-CB-02',
    slot: 'DEMO-PE-01',
    inspection: 'DEMO-CO-01',
    wear: 'DEMO-PE-03',
    toTriage: 'DEMO-CG-01',
    falseAlarm: 'DEMO-CB-03',
    uncertain: 'DEMO-CB-01',
    silent: 'DEMO-GE-01',
    retired: 'DEMO-CG-02',
    thirsty: 'DEMO-CB-03',
  },
  texts: {
    failure: 'La flèche perd sa force, fuite d’huile importante, terrassement arrêté.',
    failureAgain: 'Même perte de pression hydraulique, engin arrêté en pleine tranchée.',
    failureThird: 'Troisième fois : plus de pression hydraulique, l’équipe attend la pelle.',
    repair: 'Contrôler le circuit hydraulique et remplacer la pièce en cause',
    part: 'Pompe hydraulique principale échange standard',
    cause: 'Pompe hydraulique usée, limaille dans le filtre de retour.',
    replaceSummary: 'Remplacer la pelle DEMO-PE-02',
    replaceConsequences: 'Fin des arrêts répétés sur le chantier de la route. Investissement élevé et délai de livraison à négocier.',
    idleConsequences: 'Le chantier de la route avance avec une seule pelle. Aucun coût d’atelier, mais un retard sur le terrassement.',
    toSignDefect: 'La benne ne remonte plus complètement en charge.',
    toSignRepair: 'Contrôler le vérin de benne et remplacer le flexible',
    toSignPart: 'Flexible haute pression de benne',
    toSignCause: 'Flexible fissuré, pression perdue en charge.',
    slotWork: 'Entretien des 500 heures, créneau d’atelier réservé',
    wearDefect: 'Chenilles détendues et patins usés d’un côté.',
    wearQuestion: 'Remettre en état le train de roulement maintenant, ou finir d’abord la tranchée en cours ?',
    wearAct: 'Remettre en état le train de roulement',
    arabicDefect: 'حرارة المحرك ترتفع بعد ساعتين من العمل، والآلة ما زالت تعمل.',
    falseAlarm: 'Voyant de filtre à air allumé.',
    falseAlarmReason: 'Filtre propre au contrôle, connecteur remis en place.',
    uncertainDefect: 'Vibration dans la cabine sur piste, non reproduite à l’atelier.',
  },
  amounts: { part: 640_000, labour: 95_000, replacement: 27_500_000, wear: 380_000 },
};

export const sectors: readonly DemoSector[] = [transport, logistics, construction];
