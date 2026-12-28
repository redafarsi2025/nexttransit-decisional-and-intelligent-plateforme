// Les trois clients de démonstration. Tout est fictif : aucune entreprise, aucune personne, aucune marque réelle.
// Chaque équipement, site, fournisseur et compte porte « démo » ou « fictif » : l'écran, la capture ou l'export qui en
// nomme un le dit donc aussi. Le nom du client, lui, ne se lit que sur la page « Mon compte ».
// Les montants sont des exemples, toutes taxes comprises. Leur source, ou la mention « estimation », est dans
// docs/missions/donnees-de-demonstration.md ; tests/demo-amounts.test.ts garde leurs ordres de grandeur.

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

/** Un contrat ou un chantier, que les équipements citent par son code. */
export interface DemoContract {
  code: string;
  kind: 'CONTRACT' | 'WORKSITE';
  title: string;
  /** Code du client, dans `customers`. */
  customer: string;
  site: string;
  /** Jours avant le chargement où il a commencé, et jours après où il finit. */
  startedAgo: number;
  /** Négatif : la date de fin est passée et la fiche reste ouverte, de quoi alerter. */
  endsIn: number;
  /** Dinars. */
  amount: number;
}

/** Un plan d'entretien de l'entreprise fictive : des exemples, que le produit ne propose à personne. */
export interface DemoServicePlan {
  classCode: string;
  name: string;
  work: string;
  systemCode: string | null;
  criteria: { kind: 'KM' | 'HOURS' | 'DAYS'; interval: string; notice: string; tolerance: string }[];
}

/** Limites d'exemple de l'entreprise fictive ; une limite absente ne s'écrit pas. */
export interface DemoLimits {
  lowLimit?: string;
  lowWarning?: string;
  highWarning?: string;
  highLimit?: string;
  readingError?: string;
  validityDays?: number;
}

/** Un point de mesure et ses mesures, prises tous les quinze jours. */
export interface DemoMeasurementPoint extends DemoLimits {
  classCode: string;
  systemCode: string | null;
  name: string;
  position: string | null;
  method: string;
  conditions: string | null;
  unitCode: string;
  /**
   * Par équipement, de la plus ancienne à la plus récente, faite il y a six jours ; `null` : pas mesuré ce jour-là. Un
   * équipement de la classe qui n'y est pas n'a jamais été mesuré : l'écran le dit.
   */
  values: Record<string, (string | null)[]>;
  /** Un seul équipement suivi de plus près que sa classe. */
  own?: DemoLimits & { asset: string };
  /** La dernière valeur d'un équipement, d'abord mal notée, puis écartée et corrigée. */
  misread?: { asset: string; typed: string; reason: string };
}

export interface DemoSector {
  slug: string;
  tenantName: string;
  entity: { code: string; name: string };
  /** `position` : un point rond près de la ville, jamais un vrai lieu ; `null` : le site se place en direct devant le prospect. */
  sites: { code: string; name: string; position: { latitude: number; longitude: number } | null }[];
  /** Site qui porte les dépenses communes : salaires, loyers, frais généraux. */
  headquarters: string;
  /**
   * `tank` : litres du réservoir, pour des pleins vraisemblables. `insurance` : prime d'un an, en dinars.
   * `dailyStop` : coût d'une journée d'arrêt, en dinars ; `null` : pas encore réglé.
   */
  classes: {
    code: string;
    name: string;
    tank: number;
    insurance: number;
    dailyStop: number | null;
    meters: { kind: 'KM' | 'HOURS'; maxDailyUsage: string }[];
  }[];
  vehicles: DemoVehicle[];
  /** Le premier plan de la classe de `cast.slot` est celui que fait le créneau d'atelier. Une classe sans plan se voit à l'écran. */
  services: DemoServicePlan[];
  /** Jours de relevés sur lesquels l'entreprise mesure son usage moyen. */
  usageDays: number;
  inspections: DemoMeasurementPoint[];
  customers: { code: string; name: string }[];
  /** Le premier fait l'objet d'un dossier de décision ; le dernier attend sa confirmation devant le prospect. */
  contracts: DemoContract[];
  suppliers: { fuel: string; parts: string; tyres: string; insurance: string; workshop: string; subcontractor: string };
  /**
   * Dépenses de chaque mois, en dinars. Les salaires sont le coût pour l'employeur, cotisations comprises. La
   * sous-traitance est rattachée au premier contrat ; pièces, pneus et huile entrent au magasin du site principal.
   */
  monthly: {
    payroll: number;
    premises: number;
    overhead: number;
    subcontracting: number;
    parts: number;
    tyres: { quantity: number; amount: number };
    lubricants: { litres: number; amount: number };
  };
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
    /** Camion verbalisé pour surcharge. */
    fined: string;
  };
  /**
   * Système touché de chaque panne de l'histoire (`packs.taxonomy_item`) : celui que le conducteur nomme, et celui que
   * l'atelier trouve en réparant. `null` : « Je ne sais pas ».
   */
  systems: Record<'failure' | 'toSign' | 'wear', { reported: string; repaired: string }> & {
    falseAlarm: string;
    uncertain: string | null;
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
    /** La même panne, vue par le technicien. */
    sameDefect: string;
    falseAlarm: string;
    falseAlarmReason: string;
    uncertainDefect: string;
    contractQuestion: string;
    contractFact: string;
    contractAct: string;
    contractActConsequences: string;
    contractStop: string;
  };
  /** Montants, en dinars, des réparations et des options de l'histoire. `serviceOil` : litres d'huile d'un entretien ; `tradeIn` : reprise de l'ancien ; `repeatStop` : coût d'une journée d'arrêt de `repeat`. */
  amounts: { part: number; labour: number; replacement: number; tradeIn: number; wear: number; inspection: number; serviceOil: number; repeatStop: number };
}

/** Aucune marque réelle : un prospect ne doit pas lire un jugement sur un constructeur. */
export const demoMake = 'Marque fictive';

export const transport: DemoSector = {
  slug: 'transport',
  tenantName: 'DÉMO Transport (données fictives)',
  entity: { code: 'DEMO-TR', name: 'Transport démo (fictif)' },
  sites: [
    { code: 'DEP-ALG', name: 'Dépôt Alger (démo)', position: { latitude: 36.72, longitude: 3.15 } },
    { code: 'DEP-ORN', name: 'Dépôt Oran (démo)', position: { latitude: 35.67, longitude: -0.6 } },
  ],
  headquarters: 'DEP-ALG',
  classes: [
    { code: 'TRACTEUR', name: 'Tracteur routier', tank: 600, insurance: 95_000, dailyStop: 26_000, meters: [{ kind: 'KM', maxDailyUsage: '1100' }] },
    { code: 'PORTEUR', name: 'Camion porteur', tank: 300, insurance: 65_000, dailyStop: 12_000, meters: [{ kind: 'KM', maxDailyUsage: '800' }] },
  ],
  vehicles: [
    { code: 'DEMO-TR-01', site: 'DEP-ALG', classCode: 'TRACTEUR', model: 'Tracteur démo 440', year: 2021, km: { start: 548_400, perDay: 370 }, consumption: 33, contract: 'DEMO-CT-CIMENT' },
    { code: 'DEMO-TR-02', site: 'DEP-ALG', classCode: 'TRACTEUR', model: 'Tracteur démo 440', year: 2021, km: { start: 561_150, perDay: 375 }, consumption: 32, contract: 'DEMO-CT-CIMENT' },
    { code: 'DEMO-TR-03', site: 'DEP-ALG', classCode: 'TRACTEUR', model: 'Tracteur démo 400', year: 2016, km: { start: 884_900, perDay: 340 }, consumption: 37, contract: 'DEMO-CT-CIMENT' },
    { code: 'DEMO-TR-04', site: 'DEP-ORN', classCode: 'TRACTEUR', model: 'Tracteur démo 440', year: 2022, km: { start: 467_300, perDay: 380 }, consumption: 32, contract: 'DEMO-CT-CONTENEURS' },
    { code: 'DEMO-TR-05', site: 'DEP-ORN', classCode: 'TRACTEUR', model: 'Tracteur démo 400', year: 2018, km: { start: 791_700, perDay: 350 }, consumption: 34, contract: 'DEMO-CT-CONTENEURS' },
    { code: 'DEMO-TR-06', site: 'DEP-ORN', classCode: 'TRACTEUR', model: 'Tracteur démo 380', year: 2011, km: { start: 1_148_200, perDay: 220 }, consumption: 39 },
    { code: 'DEMO-PT-01', site: 'DEP-ALG', classCode: 'PORTEUR', model: 'Porteur démo 190', year: 2020, km: { start: 312_600, perDay: 180 }, consumption: 24, contract: 'DEMO-CT-DISTRIBUTION' },
    { code: 'DEMO-PT-02', site: 'DEP-ALG', classCode: 'PORTEUR', model: 'Porteur démo 190', year: 2020, km: { start: 321_050, perDay: 185 }, consumption: 24, contract: 'DEMO-CT-DISTRIBUTION' },
    { code: 'DEMO-PT-03', site: 'DEP-ORN', classCode: 'PORTEUR', model: 'Porteur démo 160', year: 2017, km: { start: 433_800, perDay: 165 }, consumption: 23, contract: 'DEMO-CT-DISTRIBUTION' },
    { code: 'DEMO-PT-04', site: 'DEP-ORN', classCode: 'PORTEUR', model: 'Porteur démo 160', year: 2018, km: { start: 375_400, perDay: 160 }, consumption: 23 },
  ],
  // Intervalles d'exemple, estimation à confirmer par Akram.
  services: [
    {
      classCode: 'TRACTEUR',
      name: 'Vidange moteur et filtres',
      work: 'Vidange, filtres à huile, à gasoil et à air, contrôle des niveaux.',
      systemCode: 'ENGINE',
      criteria: [{ kind: 'KM', interval: '40000', notice: '4000', tolerance: '2000' }, { kind: 'DAYS', interval: '365', notice: '15', tolerance: '15' }],
    },
    {
      classCode: 'TRACTEUR',
      name: 'Contrôle des freins',
      work: 'Épaisseur des garnitures, disques, circuit d’air.',
      systemCode: 'BRAKES',
      criteria: [{ kind: 'KM', interval: '30000', notice: '3000', tolerance: '1500' }],
    },
    {
      classCode: 'PORTEUR',
      name: 'Vidange moteur et filtres',
      work: 'Vidange, filtres à huile, à gasoil et à air, contrôle des niveaux.',
      systemCode: 'ENGINE',
      criteria: [{ kind: 'KM', interval: '20000', notice: '2000', tolerance: '1000' }, { kind: 'DAYS', interval: '365', notice: '15', tolerance: '15' }],
    },
  ],
  usageDays: 60,
  // Points et limites d'exemple, estimation à confirmer par Akram.
  inspections: [
    {
      classCode: 'TRACTEUR',
      systemCode: 'BRAKES',
      name: 'Épaisseur de garniture',
      position: 'Essieu avant, gauche',
      method: 'Jauge d’épaisseur, par la fenêtre de contrôle.',
      conditions: 'Freins froids',
      unitCode: 'MILLIMETRE',
      lowLimit: '4',
      lowWarning: '6',
      readingError: '0.5',
      validityDays: 30,
      values: {
        'DEMO-TR-01': ['14.5', '14', '13.5', '13', '12.5', '12'],
        'DEMO-TR-02': ['12', '11.5', '11', '10.5', '10', '9.5'],
        'DEMO-TR-03': ['9', '8.4', '7.8', '7.2', '6.6', '6.1'],
        'DEMO-TR-04': ['7.6', '6.9', '6.2', '5.4', '4.7', '3.9'],
        'DEMO-TR-05': ['13.5', '13', '12.5', '12', '11.5', '11'],
      },
      own: { asset: 'DEMO-TR-03', lowLimit: '5', lowWarning: '7', readingError: '0.5', validityDays: 15 },
      misread: { asset: 'DEMO-TR-05', typed: '1.1', reason: 'Virgule mal placée, relue sur la fiche papier.' },
    },
    {
      classCode: 'TRACTEUR',
      systemCode: 'WHEELS_TYRES',
      name: 'Profondeur de sculpture',
      position: 'Essieu moteur, extérieur gauche',
      method: 'Jauge de profondeur, au point le plus usé.',
      conditions: null,
      unitCode: 'MILLIMETRE',
      lowLimit: '3',
      lowWarning: '5',
      validityDays: 30,
      values: {
        'DEMO-TR-01': ['11.8', '11.1', '10.4', '9.7', '9', '8.3'],
        'DEMO-TR-02': ['6.4', '5.6', '4.8', '4.1', null, null],
        'DEMO-TR-03': ['10.2', '9.6', '9', '8.4', '7.8', '7.2'],
        'DEMO-TR-04': ['12.5', '11.8', '11.1', '10.4', '9.7', '9'],
        'DEMO-TR-05': ['8.6', '8', '7.3', '6.7', '6', '5.4'],
      },
    },
    {
      classCode: 'PORTEUR',
      systemCode: 'BRAKES',
      name: 'Épaisseur de garniture',
      position: 'Essieu avant, gauche',
      method: 'Jauge d’épaisseur, par la fenêtre de contrôle.',
      conditions: 'Freins froids',
      unitCode: 'MILLIMETRE',
      lowLimit: '4',
      lowWarning: '6',
      validityDays: 30,
      values: {
        'DEMO-PT-01': ['12.4', '12', '11.6', '11.1', '10.7', '10.3'],
        'DEMO-PT-02': ['9', '8.1', '7.3', '6.4', '5.5', '4.6'],
        'DEMO-PT-03': ['11.2', '10.9', '10.5', '10.2', '9.8', '9.5'],
      },
    },
    {
      classCode: 'PORTEUR',
      systemCode: 'ELECTRICAL',
      name: 'Tension de la batterie',
      position: null,
      method: 'Voltmètre aux bornes.',
      conditions: 'Moteur arrêté depuis une heure',
      unitCode: 'VOLT',
      values: {
        'DEMO-PT-01': ['25.4', '25.4', '25.3', '25.3', '25.2', '25.2'],
        'DEMO-PT-02': ['25.3', '25.2', '25.2', '25.1', '25', '25'],
        'DEMO-PT-03': ['25.1', '25', '24.9', '24.9', '24.8', '24.7'],
      },
    },
  ],
  customers: [
    { code: 'DEMO-CL-01', name: 'Cimenterie démo (fictif)' },
    { code: 'DEMO-CL-02', name: 'Armateur démo (fictif)' },
    { code: 'DEMO-CL-03', name: 'Distributeur démo (fictif)' },
  ],
  contracts: [
    { code: 'DEMO-CT-CIMENT', kind: 'CONTRACT', title: 'Transport de ciment en vrac (démo)', customer: 'DEMO-CL-01', site: 'DEP-ALG', startedAgo: 320, endsIn: 45, amount: 33_000_000 },
    { code: 'DEMO-CT-CONTENEURS', kind: 'CONTRACT', title: 'Conteneurs du port aux entrepôts (démo)', customer: 'DEMO-CL-02', site: 'DEP-ORN', startedAgo: 377, endsIn: -12, amount: 20_500_000 },
    { code: 'DEMO-CT-DISTRIBUTION', kind: 'CONTRACT', title: 'Distribution régionale (démo)', customer: 'DEMO-CL-03', site: 'DEP-ALG', startedAgo: 190, endsIn: 175, amount: 11_600_000 },
  ],
  suppliers: {
    fuel: 'Station démo (fictif)',
    parts: 'Pièces démo (fictif)',
    tyres: 'Pneus démo (fictif)',
    insurance: 'Assurance démo (fictif)',
    workshop: 'Garage démo (fictif)',
    subcontractor: 'Affrètement démo (fictif)',
  },
  // Dix chauffeurs et huit autres personnes ; un hangar près d'Alger et une cour à Oran.
  monthly: {
    payroll: 1_620_000,
    premises: 345_000,
    overhead: 420_000,
    subcontracting: 390_000,
    parts: 350_000,
    tyres: { quantity: 5, amount: 460_000 },
    lubricants: { litres: 120, amount: 99_600 },
  },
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
    fined: 'DEMO-TR-05',
  },
  systems: {
    failure: { reported: 'ENGINE', repaired: 'EXHAUST' },
    toSign: { reported: 'BRAKES', repaired: 'BRAKES' },
    wear: { reported: 'WHEELS_TYRES', repaired: 'WHEELS_TYRES' },
    falseAlarm: 'BODY',
    uncertain: 'SUSPENSION',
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
    sameDefect: 'Voyant d’huile resté allumé au retour au dépôt.',
    falseAlarm: 'Voyant de porte allumé en roulant.',
    falseAlarmReason: 'Porte mal fermée, rien à réparer après contrôle.',
    uncertainDefect: 'Bruit sourd à l’arrière sur piste, non reproduit à l’atelier.',
    contractQuestion: 'DEMO-CT-CIMENT : reconduire au même prix, renégocier ou ne pas reconduire ?',
    contractFact: 'Le client propose de reconduire un an au même prix. Le gasoil, les réparations et l’affrètement rattachés au contrat se lisent sur sa fiche.',
    contractAct: 'Renégocier le prix avant de reconduire',
    contractActConsequences: 'Un prix revu avant la fin du contrat. Le client peut demander une autre offre.',
    contractStop: 'Trois tracteurs à replacer sur d’autres contrats.',
  },
  amounts: { part: 285_000, labour: 48_000, replacement: 13_500_000, tradeIn: 2_700_000, wear: 374_000, inspection: 3_600, serviceOil: 32, repeatStop: 34_000 },
};

export const logistics: DemoSector = {
  slug: 'logistique',
  tenantName: 'DÉMO Logistique (données fictives)',
  entity: { code: 'DEMO-LG', name: 'Logistique démo (fictif)' },
  sites: [
    { code: 'ENT-BLI', name: 'Entrepôt Blida (démo)', position: { latitude: 36.49, longitude: 2.83 } },
    { code: 'PLT-SET', name: 'Plateforme Sétif (démo)', position: { latitude: 36.19, longitude: 5.41 } },
  ],
  headquarters: 'ENT-BLI',
  classes: [
    {
      code: 'PORTEUR_FRIGO',
      name: 'Porteur frigorifique',
      tank: 300,
      insurance: 80_000,
      dailyStop: 18_000,
      // Kilomètres du camion, heures du groupe froid.
      meters: [{ kind: 'KM', maxDailyUsage: '800' }, { kind: 'HOURS', maxDailyUsage: '24' }],
    },
    { code: 'UTILITAIRE', name: 'Utilitaire de livraison', tank: 75, insurance: 38_000, dailyStop: 7_000, meters: [{ kind: 'KM', maxDailyUsage: '500' }] },
    { code: 'CHARIOT', name: 'Chariot élévateur', tank: 60, insurance: 15_000, dailyStop: 6_000, meters: [{ kind: 'HOURS', maxDailyUsage: '24' }] },
  ],
  vehicles: [
    { code: 'DEMO-PF-01', site: 'ENT-BLI', classCode: 'PORTEUR_FRIGO', model: 'Frigo démo 12T', year: 2021, km: { start: 340_300, perDay: 230 }, hours: { start: 14_240, perDay: 9 }, consumption: 27, contract: 'DEMO-CT-FRAIS' },
    { code: 'DEMO-PF-02', site: 'ENT-BLI', classCode: 'PORTEUR_FRIGO', model: 'Frigo démo 12T', year: 2017, km: { start: 564_900, perDay: 215 }, hours: { start: 23_870, perDay: 9 }, consumption: 29, contract: 'DEMO-CT-FRAIS' },
    { code: 'DEMO-PF-03', site: 'PLT-SET', classCode: 'PORTEUR_FRIGO', model: 'Frigo démo 12T', year: 2020, km: { start: 417_200, perDay: 240 }, hours: { start: 15_010, perDay: 9 }, consumption: 27, contract: 'DEMO-CT-FRAIS' },
    { code: 'DEMO-VU-01', site: 'ENT-BLI', classCode: 'UTILITAIRE', model: 'Fourgon démo 3T5', year: 2022, km: { start: 161_400, perDay: 130 }, consumption: 11, contract: 'DEMO-CT-MESSAGERIE' },
    { code: 'DEMO-VU-02', site: 'ENT-BLI', classCode: 'UTILITAIRE', model: 'Fourgon démo 3T5', year: 2022, km: { start: 158_750, perDay: 125 }, consumption: 11, contract: 'DEMO-CT-MESSAGERIE' },
    { code: 'DEMO-VU-03', site: 'PLT-SET', classCode: 'UTILITAIRE', model: 'Fourgon démo 3T5', year: 2019, km: { start: 289_600, perDay: 140 }, consumption: 12, contract: 'DEMO-CT-MESSAGERIE' },
    { code: 'DEMO-VU-04', site: 'PLT-SET', classCode: 'UTILITAIRE', model: 'Fourgon démo 3T5', year: 2012, km: { start: 387_300, perDay: 90 }, consumption: 13 },
    { code: 'DEMO-CH-01', site: 'ENT-BLI', classCode: 'CHARIOT', model: 'Chariot démo 2T5', year: 2020, hours: { start: 9_320, perDay: 5 }, consumption: 3, contract: 'DEMO-CT-ENTREPOSAGE' },
    { code: 'DEMO-CH-02', site: 'ENT-BLI', classCode: 'CHARIOT', model: 'Chariot démo 2T5', year: 2019, hours: { start: 10_680, perDay: 5 }, consumption: 3, contract: 'DEMO-CT-ENTREPOSAGE' },
    { code: 'DEMO-CH-03', site: 'PLT-SET', classCode: 'CHARIOT', model: 'Chariot démo 3T', year: 2018, hours: { start: 11_350, perDay: 4.5 }, consumption: 3.5, contract: 'DEMO-CT-ENTREPOSAGE' },
  ],
  // Intervalles d'exemple, estimation à confirmer par Akram.
  services: [
    {
      classCode: 'PORTEUR_FRIGO',
      name: 'Révision du groupe froid',
      work: 'Huile et filtres du groupe froid, courroies, contrôle de la température.',
      systemCode: 'WORK_EQUIPMENT',
      criteria: [{ kind: 'HOURS', interval: '1000', notice: '100', tolerance: '50' }, { kind: 'DAYS', interval: '365', notice: '15', tolerance: '15' }],
    },
    {
      classCode: 'PORTEUR_FRIGO',
      name: 'Vidange moteur et filtres',
      work: 'Vidange, filtres à huile, à gasoil et à air, contrôle des niveaux.',
      systemCode: 'ENGINE',
      criteria: [{ kind: 'KM', interval: '25000', notice: '2500', tolerance: '1250' }, { kind: 'DAYS', interval: '365', notice: '15', tolerance: '15' }],
    },
    {
      classCode: 'UTILITAIRE',
      name: 'Vidange moteur et filtres',
      work: 'Vidange, filtres, contrôle des niveaux et des pneus.',
      systemCode: 'ENGINE',
      criteria: [{ kind: 'KM', interval: '15000', notice: '1500', tolerance: '750' }, { kind: 'DAYS', interval: '365', notice: '15', tolerance: '15' }],
    },
    {
      classCode: 'CHARIOT',
      name: 'Entretien des 500 heures',
      work: 'Huile, filtres, chaînes de levage, contrôle des fourches.',
      systemCode: null,
      criteria: [{ kind: 'HOURS', interval: '500', notice: '50', tolerance: '25' }, { kind: 'DAYS', interval: '365', notice: '15', tolerance: '15' }],
    },
  ],
  usageDays: 60,
  // Points et limites d'exemple, estimation à confirmer par Akram.
  inspections: [
    {
      classCode: 'PORTEUR_FRIGO',
      systemCode: 'WORK_EQUIPMENT',
      name: 'Température de la caisse',
      position: 'Milieu de la caisse',
      method: 'Thermomètre à sonde, porte fermée.',
      conditions: 'À vide, après une heure de froid',
      unitCode: 'CELSIUS',
      highWarning: '2',
      highLimit: '4',
      readingError: '0.5',
      validityDays: 30,
      values: {
        'DEMO-PF-01': ['-1.5', '-1.4', '-1.5', '-1.2', '-1.1', '-1'],
        'DEMO-PF-02': ['0.5', '1.2', '0.8', '1.9', '2.6', '4.8'],
        'DEMO-PF-03': ['0', '0.2', '0.1', '0.3', '0.4', '0.4'],
      },
    },
    {
      classCode: 'UTILITAIRE',
      systemCode: 'WHEELS_TYRES',
      name: 'Profondeur de sculpture',
      position: 'Essieu avant, gauche',
      method: 'Jauge de profondeur, au point le plus usé.',
      conditions: null,
      unitCode: 'MILLIMETRE',
      lowLimit: '3',
      lowWarning: '4',
      validityDays: 30,
      values: {
        'DEMO-VU-01': ['7.6', '7.4', '7.2', '7', '6.8', '6.6'],
        'DEMO-VU-03': ['5.4', '4.7', '4', '3.4', null, null],
      },
      misread: { asset: 'DEMO-VU-01', typed: '66', reason: 'Virgule oubliée, relue sur la fiche papier.' },
    },
    {
      classCode: 'CHARIOT',
      systemCode: 'WORK_EQUIPMENT',
      name: 'Allongement de la chaîne de levage',
      position: 'Brin gauche',
      method: 'Réglet, sur la partie la plus usée.',
      conditions: 'Fourches au sol, à vide',
      unitCode: 'PERCENT',
      highWarning: '2',
      highLimit: '3',
      validityDays: 30,
      values: {
        'DEMO-CH-01': ['0.8', '0.9', '1', '1.1', '1.2', '1.3'],
        'DEMO-CH-02': ['1.4', '1.6', '1.7', '1.9', '2', '2.1'],
        'DEMO-CH-03': ['1', '1.1', null, null, null, null],
      },
      own: { asset: 'DEMO-CH-01', highWarning: '1.5', highLimit: '2', validityDays: 30 },
    },
    {
      classCode: 'CHARIOT',
      systemCode: 'ELECTRICAL',
      name: 'Tension de la batterie',
      position: null,
      method: 'Voltmètre aux bornes.',
      conditions: 'Moteur arrêté depuis une heure',
      unitCode: 'VOLT',
      values: {
        'DEMO-CH-01': ['12.7', '12.7', '12.6', '12.6', '12.6', '12.5'],
        'DEMO-CH-02': ['12.6', '12.6', '12.5', '12.5', '12.4', '12.4'],
      },
    },
  ],
  customers: [
    { code: 'DEMO-CL-01', name: 'Produits frais démo (fictif)' },
    { code: 'DEMO-CL-02', name: 'Vente en ligne démo (fictif)' },
    { code: 'DEMO-CL-03', name: 'Industriel démo (fictif)' },
  ],
  contracts: [
    { code: 'DEMO-CT-FRAIS', kind: 'CONTRACT', title: 'Tournées de produits frais (démo)', customer: 'DEMO-CL-01', site: 'ENT-BLI', startedAgo: 325, endsIn: 40, amount: 26_000_000 },
    { code: 'DEMO-CT-MESSAGERIE', kind: 'CONTRACT', title: 'Livraison de colis (démo)', customer: 'DEMO-CL-02', site: 'ENT-BLI', startedAgo: 377, endsIn: -12, amount: 11_600_000 },
    { code: 'DEMO-CT-ENTREPOSAGE', kind: 'CONTRACT', title: 'Entreposage et préparation (démo)', customer: 'DEMO-CL-03', site: 'ENT-BLI', startedAgo: 200, endsIn: 165, amount: 22_000_000 },
  ],
  suppliers: {
    fuel: 'Station démo (fictif)',
    parts: 'Froid et pièces démo (fictif)',
    tyres: 'Pneus démo (fictif)',
    insurance: 'Assurance démo (fictif)',
    workshop: 'Atelier froid démo (fictif)',
    subcontractor: 'Intérim quai démo (fictif)',
  },
  // Trente personnes, dont dix au quai ; 1 300 m² à Blida et 800 m² à Sétif.
  monthly: {
    payroll: 1_980_000,
    premises: 1_100_000,
    overhead: 260_000,
    subcontracting: 310_000,
    parts: 200_000,
    tyres: { quantity: 3, amount: 123_650 },
    lubricants: { litres: 60, amount: 49_800 },
  },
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
    fined: 'DEMO-PF-03',
  },
  systems: {
    failure: { reported: 'WORK_EQUIPMENT', repaired: 'WORK_EQUIPMENT' },
    toSign: { reported: 'WORK_EQUIPMENT', repaired: 'HYDRAULICS' },
    wear: { reported: 'WHEELS_TYRES', repaired: 'WHEELS_TYRES' },
    falseAlarm: 'WHEELS_TYRES',
    uncertain: 'STEERING',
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
    sameDefect: 'Porte arrière de la caisse mal fermée au retour de tournée.',
    falseAlarm: 'Voyant de pression des pneus allumé.',
    falseAlarmReason: 'Pressions correctes au contrôle, voyant réinitialisé.',
    uncertainDefect: 'Direction plus dure à froid, non reproduit à l’atelier.',
    contractQuestion: 'DEMO-CT-FRAIS : reconduire au même prix, renégocier ou ne pas reconduire ?',
    contractFact: 'Le client propose de reconduire un an au même prix. Le gasoil, les réparations du groupe froid et l’intérim rattachés au contrat se lisent sur sa fiche.',
    contractAct: 'Renégocier le prix avant de reconduire',
    contractActConsequences: 'Un prix revu avant la fin du contrat. Le client peut demander une autre offre.',
    contractStop: 'Trois porteurs frigorifiques à replacer sur d’autres contrats.',
  },
  amounts: { part: 410_000, labour: 62_000, replacement: 12_500_000, tradeIn: 2_500_000, wear: 58_000, inspection: 3_600, serviceOil: 12, repeatStop: 26_000 },
};

export const construction: DemoSector = {
  slug: 'btph',
  tenantName: 'DÉMO BTPH (données fictives)',
  entity: { code: 'DEMO-BT', name: 'Travaux publics démo (fictif)' },
  sites: [
    { code: 'CH-ROUTE', name: 'Chantier route Médéa (démo)', position: { latitude: 36.27, longitude: 2.75 } },
    { code: 'CH-RESEAU', name: 'Chantier réseau Béjaïa (démo)', position: { latitude: 36.72, longitude: 5.04 } },
    { code: 'PARC-MAT', name: 'Parc matériel Boumerdès (démo)', position: null },
  ],
  headquarters: 'PARC-MAT',
  classes: [
    { code: 'PELLE', name: 'Pelle hydraulique', tank: 400, insurance: 90_000, dailyStop: 30_000, meters: [{ kind: 'HOURS', maxDailyUsage: '24' }] },
    { code: 'CHARGEUSE', name: 'Chargeuse', tank: 280, insurance: 70_000, dailyStop: 24_000, meters: [{ kind: 'HOURS', maxDailyUsage: '24' }] },
    { code: 'COMPACTEUR', name: 'Compacteur', tank: 240, insurance: 55_000, dailyStop: null, meters: [{ kind: 'HOURS', maxDailyUsage: '24' }] },
    {
      code: 'CAMION_BENNE',
      name: 'Camion benne',
      tank: 300,
      insurance: 85_000,
      dailyStop: 20_000,
      meters: [{ kind: 'KM', maxDailyUsage: '600' }, { kind: 'HOURS', maxDailyUsage: '24' }],
    },
    { code: 'GROUPE_ELEC', name: 'Groupe électrogène', tank: 250, insurance: 15_000, dailyStop: 8_000, meters: [{ kind: 'HOURS', maxDailyUsage: '24' }] },
  ],
  vehicles: [
    { code: 'DEMO-PE-01', site: 'CH-ROUTE', classCode: 'PELLE', model: 'Pelle démo 22T', year: 2020, hours: { start: 9_840, perDay: 6.5 }, consumption: 17, contract: 'DEMO-CHT-ROUTE' },
    { code: 'DEMO-PE-02', site: 'CH-ROUTE', classCode: 'PELLE', model: 'Pelle démo 22T', year: 2015, hours: { start: 17_460, perDay: 6.5 }, consumption: 19, contract: 'DEMO-CHT-ROUTE' },
    { code: 'DEMO-PE-03', site: 'CH-RESEAU', classCode: 'PELLE', model: 'Pelle démo 14T', year: 2019, hours: { start: 11_120, perDay: 6 }, consumption: 13, contract: 'DEMO-CHT-RESEAU' },
    { code: 'DEMO-CG-01', site: 'CH-ROUTE', classCode: 'CHARGEUSE', model: 'Chargeuse démo 3 m3', year: 2018, hours: { start: 12_310, perDay: 6 }, consumption: 15, contract: 'DEMO-CHT-ROUTE' },
    { code: 'DEMO-CO-01', site: 'CH-ROUTE', classCode: 'COMPACTEUR', model: 'Compacteur démo 12T', year: 2019, hours: { start: 8_180, perDay: 5 }, consumption: 11, contract: 'DEMO-CHT-ROUTE' },
    { code: 'DEMO-CB-01', site: 'CH-ROUTE', classCode: 'CAMION_BENNE', model: 'Benne démo 6x4', year: 2019, km: { start: 321_500, perDay: 160 }, hours: { start: 15_640, perDay: 8 }, consumption: 42, contract: 'DEMO-CHT-ROUTE' },
    { code: 'DEMO-CB-02', site: 'CH-ROUTE', classCode: 'CAMION_BENNE', model: 'Benne démo 6x4', year: 2019, km: { start: 316_900, perDay: 155 }, hours: { start: 15_410, perDay: 8 }, consumption: 42, contract: 'DEMO-CHT-ROUTE' },
    { code: 'DEMO-CB-03', site: 'CH-RESEAU', classCode: 'CAMION_BENNE', model: 'Benne démo 6x4', year: 2017, km: { start: 363_100, perDay: 140 }, hours: { start: 17_050, perDay: 7 }, consumption: 44, contract: 'DEMO-CHT-RESEAU' },
    { code: 'DEMO-GE-01', site: 'PARC-MAT', classCode: 'GROUPE_ELEC', model: 'Groupe démo 100 kVA', year: 2018, hours: { start: 10_270, perDay: 5 }, consumption: 14 },
    { code: 'DEMO-CG-02', site: 'PARC-MAT', classCode: 'CHARGEUSE', model: 'Chargeuse démo 2 m3', year: 2008, hours: { start: 17_900, perDay: 4 }, consumption: 16 },
  ],
  // Intervalles d'exemple, estimation à confirmer par Akram.
  services: [
    {
      classCode: 'PELLE',
      name: 'Entretien des 500 heures',
      work: 'Vidange moteur, filtres, graissage complet, contrôle des niveaux.',
      systemCode: 'ENGINE',
      criteria: [{ kind: 'HOURS', interval: '500', notice: '50', tolerance: '25' }, { kind: 'DAYS', interval: '365', notice: '15', tolerance: '15' }],
    },
    {
      classCode: 'PELLE',
      name: 'Filtres du circuit hydraulique',
      work: 'Remplacement des filtres, contrôle des flexibles.',
      systemCode: 'HYDRAULICS',
      criteria: [{ kind: 'HOURS', interval: '750', notice: '75', tolerance: '40' }],
    },
    {
      classCode: 'CHARGEUSE',
      name: 'Entretien des 500 heures',
      work: 'Vidange moteur, filtres, graissage complet, contrôle des niveaux.',
      systemCode: 'ENGINE',
      criteria: [{ kind: 'HOURS', interval: '500', notice: '50', tolerance: '25' }, { kind: 'DAYS', interval: '365', notice: '15', tolerance: '15' }],
    },
    {
      classCode: 'CAMION_BENNE',
      name: 'Vidange moteur et filtres',
      work: 'Vidange, filtres, graissage de la benne, contrôle des niveaux.',
      systemCode: 'ENGINE',
      criteria: [{ kind: 'KM', interval: '15000', notice: '1500', tolerance: '750' }, { kind: 'HOURS', interval: '800', notice: '80', tolerance: '40' }, { kind: 'DAYS', interval: '365', notice: '15', tolerance: '15' }],
    },
    {
      classCode: 'GROUPE_ELEC',
      name: 'Entretien des 250 heures',
      work: 'Vidange, filtres, contrôle de la batterie et du refroidissement.',
      systemCode: 'ENGINE',
      criteria: [{ kind: 'HOURS', interval: '250', notice: '25', tolerance: '15' }, { kind: 'DAYS', interval: '180', notice: '10', tolerance: '10' }],
    },
  ],
  usageDays: 60,
  // Points et limites d'exemple, estimation à confirmer par Akram.
  inspections: [
    {
      classCode: 'PELLE',
      systemCode: 'UNDERCARRIAGE',
      name: 'Hauteur des crampons',
      position: 'Chenille gauche',
      method: 'Jauge de profondeur, moyenne de trois patins.',
      conditions: 'Chenille nettoyée',
      unitCode: 'MILLIMETRE',
      lowLimit: '12',
      lowWarning: '15',
      readingError: '0.5',
      validityDays: 30,
      values: {
        'DEMO-PE-01': ['24', '23.4', '22.8', '22.3', '21.7', '21.1'],
        'DEMO-PE-02': ['17.4', '16.8', '16.1', '15.4', '14.7', '14'],
        'DEMO-PE-03': ['14.2', '13.6', '13', '12.3', null, null],
      },
    },
    {
      classCode: 'CHARGEUSE',
      systemCode: 'WORK_EQUIPMENT',
      name: 'Épaisseur de la lame du godet',
      position: 'Milieu de la lame',
      method: 'Pied à coulisse, au point le plus usé.',
      conditions: 'Godet posé au sol',
      unitCode: 'MILLIMETRE',
      lowLimit: '15',
      lowWarning: '20',
      validityDays: 30,
      values: { 'DEMO-CG-01': ['27', '25.2', '23', '20.6', '17.5', '14.8'] },
    },
    {
      classCode: 'CAMION_BENNE',
      systemCode: 'WHEELS_TYRES',
      name: 'Profondeur de sculpture',
      position: 'Essieu arrière, extérieur gauche',
      method: 'Jauge de profondeur, au point le plus usé.',
      conditions: null,
      unitCode: 'MILLIMETRE',
      lowLimit: '4',
      lowWarning: '6',
      validityDays: 30,
      values: {
        'DEMO-CB-01': ['13.1', '12.5', '11.9', '11.3', '10.7', '10.1'],
        'DEMO-CB-02': ['12.6', '12', '11.5', '10.9', '10.4', '9.8'],
      },
      own: { asset: 'DEMO-CB-01', lowLimit: '5', lowWarning: '7', validityDays: 15 },
      misread: { asset: 'DEMO-CB-02', typed: '98', reason: 'Virgule oubliée, relue sur la fiche papier.' },
    },
    {
      classCode: 'GROUPE_ELEC',
      systemCode: 'ELECTRICAL',
      name: 'Tension de la batterie',
      position: null,
      method: 'Voltmètre aux bornes.',
      conditions: 'Moteur arrêté depuis une heure',
      unitCode: 'VOLT',
      values: { 'DEMO-GE-01': ['12.7', '12.6', null, null, null, null] },
    },
  ],
  customers: [
    { code: 'DEMO-CL-01', name: 'Maître d’ouvrage route démo (fictif)' },
    { code: 'DEMO-CL-02', name: 'Régie des eaux démo (fictif)' },
  ],
  contracts: [
    { code: 'DEMO-CHT-ROUTE', kind: 'WORKSITE', title: 'Élargissement de route, lot terrassement (démo)', customer: 'DEMO-CL-01', site: 'CH-ROUTE', startedAgo: 260, endsIn: 60, amount: 48_000_000 },
    { code: 'DEMO-CHT-RESEAU', kind: 'WORKSITE', title: 'Réseau d’eau, tranchées et pose (démo)', customer: 'DEMO-CL-02', site: 'CH-RESEAU', startedAgo: 407, endsIn: -12, amount: 27_000_000 },
  ],
  suppliers: {
    fuel: 'Citerne chantier démo (fictif)',
    parts: 'Hydraulique démo (fictif)',
    tyres: 'Trains et pneus démo (fictif)',
    insurance: 'Assurance démo (fictif)',
    workshop: 'Atelier engins démo (fictif)',
    subcontractor: 'Terrassement démo (fictif)',
  },
  // Trente-quatre personnes, dont neuf conducteurs et douze ouvriers ; un hangar de 500 m².
  monthly: {
    payroll: 2_480_000,
    premises: 220_000,
    overhead: 320_000,
    subcontracting: 720_000,
    parts: 360_000,
    tyres: { quantity: 1, amount: 143_500 },
    lubricants: { litres: 200, amount: 159_000 },
  },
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
    fined: 'DEMO-CB-03',
  },
  systems: {
    failure: { reported: 'HYDRAULICS', repaired: 'HYDRAULICS' },
    toSign: { reported: 'WORK_EQUIPMENT', repaired: 'HYDRAULICS' },
    wear: { reported: 'UNDERCARRIAGE', repaired: 'UNDERCARRIAGE' },
    falseAlarm: 'ENGINE',
    uncertain: null,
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
    sameDefect: 'Température du moteur haute en fin de poste.',
    falseAlarm: 'Voyant de filtre à air allumé.',
    falseAlarmReason: 'Filtre propre au contrôle, connecteur remis en place.',
    uncertainDefect: 'Vibration dans la cabine sur piste, non reproduite à l’atelier.',
    contractQuestion: 'DEMO-CHT-ROUTE : finir aux conditions actuelles, ou demander un avenant ?',
    contractFact: 'Le maître d’ouvrage a demandé des travaux en plus. Le gasoil, les réparations et la sous-traitance rattachés au chantier se lisent sur sa fiche.',
    contractAct: 'Demander un avenant avant de poursuivre',
    contractActConsequences: 'Les travaux en plus sont écrits et payés. La réponse peut prendre plusieurs semaines.',
    contractStop: 'Les engins finissent le lot prévu, sans les travaux en plus.',
  },
  amounts: { part: 640_000, labour: 95_000, replacement: 22_000_000, tradeIn: 5_500_000, wear: 480_000, inspection: 12_000, serviceOil: 25, repeatStop: 42_000 },
};

export const sectors: readonly DemoSector[] = [transport, logistics, construction];
