# Gate 0 — Dossier de suivi du cadrage

| Champ | Valeur |
|---|---|
| Ouvert le | 19 décembre 2026, après l'approbation du document maître (chapitre 43) |
| Référence | `NEXTTRANSIT_DOCUMENT_REFERENCE_MAITRE_v1.0_12.2027.md`, édition 8 du 23/12/2026 |
| Rôle de ce fichier | Suivre le travail du Gate 0. **Ce n'est pas une référence** : en cas d'écart, le document maître fait foi. Toute décision prise ici y est reportée |
| Porteur, métier pilote, juridique, comptable et fiscal | Farsi Mohamed Akram |
| Technique, sécurité et exploitation | Farsi Mohamed Redha |
| Fin du Gate 0 | Les livrables de la partie 2 sont approuvés et les décisions de la partie 1 sont prises. Le nouveau dépôt est créé ensuite (§1.3) |

---

# 1. Décisions à prendre

## 1.1 Dès maintenant

| ID | Question | Recommandation | Réponse |
|---|---|---|---|
| **O-01** | Secteur et client pilotes ? | Voir partie 4 | **Répondu par le porteur le 19/12/2026 :** aucun client ne signera avant d'avoir vu un MVP opérationnel ; commencer par le transport, la logistique et le BTPH |
| **O-05** | Combien de personnes, à quel temps ? | Donner le temps humain disponible chaque semaine pour relire et décider | **En partie :** le délai du document est jugé trop long ; un développement à plusieurs agents est envisagé. Temps de relecture à préciser |

## 1.2 Avant la sortie du Gate 0

**Le 19/12/2026, le porteur a accepté toutes les recommandations ci-dessous comme hypothèses de départ, sauf O-04, qui reste ouverte.**

| ID | Question | Recommandation | Décideur | Réponse |
|---|---|---|---|---|
| **O-02** | Que reprendre de l'ancien dépôt ? | Voir les trois fiches de la partie 3 | Akram et Redha | |
| **O-03** | Un arrêt planifié qui déborde devient-il non planifié ? Préavis et tolérance ? Qui remet en service ? | Oui, à partir de l'heure prévue de fin ; 10 % ou 7 jours comme départ ; chef d'atelier | Akram, avec le client pilote | |
| **O-04** | Hébergement et formalités ANPDP | Hébergement en Algérie ; démarches lancées pendant le Gate 0 | Akram, avec un professionnel du droit | |
| **O-07** | Arbre d'organisation et rôles du pilote | §6.7 et §31.5 | Akram et client pilote | |
| **O-08** | Champs obligatoires d'un actif | Identifiant interne, classe, entité juridique, dépôt, état, type de compteur | Akram et client pilote | |
| **O-09** | Conflits de la saisie hors ligne | Ajout libre pour anomalies, photos et relevés ; conflit visible pour les états ; réseau exigé pour approuver | Redha et chef d'atelier pilote | |
| **O-10** | Indicateurs AM-01, AM-04 et AM-05 | Les approuver, sans cible par défaut | Akram et client pilote | |
| **O-12** | Un cabinet comptable est-il un tenant ? | Oui ; chaque dossier client est une organisation de ce tenant | Akram et Redha | |
| **O-16** | Récupération de compte et e-mails | §35.6 ; voie de secours journalisée | Redha | |
| **O-21** | « 12.2027 » est-il l'échéance visée ? | Oui | Akram | |
| **O-25** | Priorité entre deux sources de compteur | Niveau de source le plus élevé et encore frais ; écart signalé | Redha et client pilote | |

---

# 2. Livrables de sortie

| N° | Livrable | Responsable | Dépend de | État au 19/12/2026 |
|---|---|---|---|---|
| 1 | 25 décisions d'architecture signées (§39.2) | Redha | — | **Rédigé** (`docs/adr/`), à signer |
| 2 | Schéma de données du noyau | Redha | — | **Rédigé et contrôlé** (`01-schema-noyau.md`), six questions, à signer |
| 3 | Glossaire validé | Akram | Relecteurs arabe et anglais (O-35) | **Rédigé** (`02-glossaire-fr-ar-en.md`), à relire |
| 4 | Modèle de menace | Redha | — | **Rédigé et contrôlé** (`03-modele-de-menace.md`), à signer |
| 5 | Inventaire des données traitées | Redha et Akram | — | **Rédigé** (`04-donnees-personnelles-et-matrice-legale.md`), à signer |
| 6 | Matrice légale | Akram, avec un professionnel du droit | O-04 | Préparée ; **attend le professionnel du droit** |
| 7 | Liste des dépendances et licences | Redha | — | **Rédigée et contrôlée** (`05-dependances.md`), à signer |
| 8 | Capacité et calendrier | Akram et Redha | O-05 | Bloqué |
| 9 | Qualification de la pile technique | Redha | — | **Réussie le 20/12/2026** (`07-essai-de-la-pile.md`), à signer |
| 10 | Horloges et formules du lot V1 | Akram | O-03, O-10 | Définitions au §16.4 ; valeurs à signer |
| 11 | Fiches de reprise de l'ancien dépôt | Redha | — | **Rédigées** (partie 3), à signer |

**Ordre proposé.** L'accord du §4.5 est donné ; le détail est dans `PLAN_DE_DEVELOPPEMENT.md`. Le schéma de données suit O-07, O-08 et O-12 ; le modèle de menace suit le schéma.

---

**Ancien MVP rejoué le 19/12/2026** dans les trois secteurs : voir `06-essai-ancien-mvp.md`. Il n'est pas prêt pour une démonstration tant que le blocage de fin de configuration existe.

---

# 3. Fiches de reprise de l'ancien dépôt (O-02)

**Méthode.** Lecture du code sur la branche `feature/mvp-lot1-core` et tests unitaires rejoués le 19/12/2026 : 8 suites, 117 tests, tous réussis. Les tests d'intégration avec la base et le parcours dans le navigateur n'ont **pas** été rejoués pour ces fiches. L'ancien dépôt n'a pas été modifié.

**Proposition d'ensemble.** Aucun des trois n'est repris tel quel. La logique et les cas de test des règles sont gardés, la chaîne Traccar est réécrite à partir de ce qu'elle a appris, et la marque est reprise presque entière.

## 3.1 Règles CAE v0 — reprendre la logique, réécrire l'enveloppe

| Point | Constat |
|---|---|
| Besoin couvert | Les six règles de l'annexe H |
| Code lu | `cae-rules.ts`, `cae01.ts`, `meter-plausibility.ts` |
| Points forts | Les évaluations des six règles sont des fonctions sans accès à la base. Les seuils viennent du modèle sectoriel, pas du code. Une donnée absente ne devient jamais zéro. Une médiane nulle ne produit aucune conclusion. Un ordre seulement planifié ne déclenche pas CAE-04 |

| Écart avec le document maître | Correction à prévoir |
|---|---|
| CAE-01 n'a qu'un pourcentage, utilisé comme préavis ; le retard commence dès l'échéance, sans tolérance | Deux réglages distincts (ARB-39) |
| L'ancienneté d'un relevé a un seuil unique | Seuil selon le niveau de source N0 à N3 (§7.4) |
| Les durées se comptent en jours de calendrier | Heures sur le calendrier du client (ARB-38) |
| CAE-02 range l'écart à la médiane dans une « valeur attendue » | Écart observé, jamais présenté comme un gain (annexe H) |
| Les phrases sont écrites en français dans le code | Code stable et textes en trois langues (§31.3) |
| Les montants sont des nombres flottants | Décimales exactes et devise (ADR-020) |
| Fiabilité « bonne, moyenne, faible » | Échelle et conditions du §7.5 |

**Décision proposée :** garder les algorithmes et transformer leurs tests en cas de référence du nouveau registre. Ne pas copier les fichiers.

## 3.2 Chaîne Traccar et secours Flespi — réécrire, garder les leçons

| Point | Constat |
|---|---|
| Besoin couvert | Réception, rattrapage et secours du chapitre 10 |
| Code lu | `traccar-catch-up.service.ts` en entier ; parties utiles de l'adaptateur, de la synchronisation, du traitement et du stockage ; `traccar.xml` |
| Points forts | Le rattrapage relit l'historique et n'ajoute que les positions manquantes. Il ne remonte jamais avant la pose du boîtier. Une position sans heure réelle est refusée. Un boîtier relié à plusieurs véhicules est rejeté. Flespi n'est lu qu'après 5 minutes de silence, réglable |

| Écart avec le document maître | Gravité | Correction à prévoir |
|---|---|---|
| **Un boîtier sans propriétaire est attribué à l'organisation qui lance la synchronisation** (`gateway-sync.service.ts`, Traccar et Flespi) | **Élevée : isolation des clients** | Quarantaine, puis attribution côté serveur avec preuve (§10.5, §10.8) |
| Le repère de rattrapage est gardé en mémoire ; au redémarrage, la relecture repart de la dernière activité connue ou de deux jours | Moyenne | Repère enregistré en base (§10.7) |
| Le rattrapage couvre les positions, pas les événements | Moyenne | Couvrir aussi les événements (§10.8) |
| La file d'attente est faite à la main, avec repli en mémoire ; BullMQ n'est pas installé | Moyenne | Inbox durable en base, puis BullMQ (§10.4) |
| Traccar utilise sa base embarquée H2 | Moyenne | Base séparée, sauvegardée et surveillée (§10.7) |
| Les trois modes Flespi réglés par l'administrateur SaaS n'existent pas sous cette forme | Faible | §10.9 |

**Décision proposée :** réécrire l'adaptateur au Gate 4, avec les cas de test existants comme liste de contrôle. Ne reprendre ni la synchronisation des boîtiers, ni la file d'attente.

**À savoir pour l'ancien dépôt :** le premier écart existe encore dans son code. Il ne faut pas y brancher les boîtiers de plusieurs clients réels avant de l'avoir corrigé.

## 3.3 Marque « Cadran » — reprendre

| Point | Constat |
|---|---|
| Besoin couvert | Identité du §31.6 |
| Éléments | Logo, cadran d'échéance, couleurs des thèmes clair et sombre, polices |
| Points forts | Composants courts, sans dépendance, qui suivent le thème. Polices servies localement : IBM Plex Sans **et IBM Plex Sans Arabic**, licence SIL OFL 1.1 fournie. Le nom en arabe est déjà prévu dans le logo |

| Écart | Correction à prévoir |
|---|---|
| Les couleurs existent en double (`tokens.json` et `tokens/tokens.json`, identiques aujourd'hui), avec deux scripts de génération | Une seule source et un seul script |
| Les contrastes et l'affichage de droite à gauche n'ont pas été mesurés pour cette fiche | Contrôle WCAG AA et essai en arabe au Gate 1 |
| Le logo porte l'ancien nom, en français et en arabe | Nouveau logo « NextTransit » à dessiner et à faire approuver ; nom en arabe à choisir |

**Décision proposée :** reprendre le cadran, les couleurs et les polices ; redessiner le logo. Retenir IBM Plex Sans Arabic comme police arabe, ce qui répond au point laissé ouvert au §31.6.

## 3.4 Signature des fiches

| Fiche | Décision proposée | Accord d'Akram | Accord de Redha | Date |
|---|---|---|---|---|
| 3.1 Règles CAE | Logique et tests gardés, code réécrit | Accepté | Accepté | 19/12/2026 |
| 3.2 Traccar et Flespi | Réécriture au Gate 4 | Accepté | Accepté | 19/12/2026 |
| 3.3 Marque | Reprise, sauf le logo | Accepté | Accepté | 19/12/2026 |

---

# 4. Plan accéléré, accepté le 19/12/2026

**Contraintes données par le porteur.** Pas de client signé avant un MVP opérationnel. Trois secteurs de départ. Un délai plus court que les 9 à 14 mois du document, avec un développement à plusieurs agents.

## 4.1 Ce que change la réponse O-01

| Sujet | Avant | Maintenant |
|---|---|---|
| Client pilote | Nommé avant d'ouvrir le lot V1 | Recherché avec le MVP en démonstration ; nommé avant le pilote de 60 jours |
| Secteurs | Un seul pack sectoriel certifié en premier | Un seul parcours commun et trois packs de configuration : transport, logistique, BTPH. Aucun code propre à un secteur |
| Décisions attendues du client pilote (O-03, O-07 à O-10, O-25) | Prises avec lui | Prises par Akram, responsable métier, et marquées HYPOTHÈSE jusqu'au premier client |
| Preuve de valeur | Pilote de 60 jours | Inchangée : une démonstration ne la remplace pas |

## 4.2 Deux voies en parallèle

| Voie | But | Contenu |
|---|---|---|
| **A. Montrer** | Trouver le client pilote sans attendre | Le MVP de l'ancien dépôt existe déjà, avec des modèles transport, logistique et BTPH : import du parc, préventif, ordres de travail, saisie terrain, pilotage, rapport de valeur. Il sert de démonstration, avec des données marquées « démonstration ». Aucune donnée de client réel |
| **B. Construire** | Le produit vendu | Le nouveau dépôt, selon le document maître, avec plusieurs agents |

Avant la première démonstration : parcours complet rejoué dans le navigateur pour les trois secteurs, et GPS laissé hors de la démonstration. La voie A ne reçoit aucune nouvelle fonction, pour ne pas construire deux produits.

## 4.3 Premier lot réduit de la voie B

| Compris | Reporté après la première mise en service |
|---|---|
| Comptes, rôles, isolation des clients, trois langues | Traccar et Flespi (G4) |
| Registre des actifs et import | Contrôle de gestion léger (V1B) |
| Compteurs, plans préventifs, échéances | Fonctions avancées de la salle de contrôle, passation de quart |
| Anomalies, ordres de travail, remise en service | Stocks, Opérations, Comptabilité, Audit, Fiscalité |
| Saisie terrain hors ligne | Modèles physiques et agents IA dans le produit |
| Six règles CAE, dossiers de décision, résultat mesuré | |
| Indicateurs du §16.3 dont la définition est signée | |
| Trois packs sectoriels | |

Jamais réduits (§38.4) : isolation, sauvegarde et restauration, données personnelles, preuve et traçabilité, parcours complet sans GPS.

## 4.4 Développement à plusieurs agents

| Étape | Travail | Agents en parallèle |
|---|---|---|
| 1. Fondation | Schéma, contrats entre modules, isolation, tests bloquants | **Un seul.** Tout le reste en dépend |
| 2. Première tranche | Un actif importé, une anomalie, un ordre clos, un indicateur, de bout en bout | Un ou deux |
| 3. Modules | Actifs et import ; maintenance ; règles et indicateurs ; interface, langues et terrain | Jusqu'à quatre, un par module |
| 4. Assemblage | Parcours complets des trois secteurs, dans le navigateur | Un pour assembler, un pour contrôler |

**Règles**

1. Un agent par module et par copie de travail. Deux agents n'écrivent jamais les mêmes fichiers.
2. Les contrats entre modules sont fixés à l'étape 1. Les changer demande l'accord de Redha.
3. L'agent qui contrôle n'est jamais celui qui a écrit.
4. Rien n'est fusionné si un test d'isolation, de calcul ou de parcours échoue.
5. Aucun envoi sur GitHub, aucun déploiement et aucune suppression sans accord.
6. Akram valide les règles métier, Redha la technique et la sécurité.

**Ce que les agents ne raccourcissent pas :** les formalités ANPDP, les avis de professionnels, la relecture en arabe et en anglais, le pilote de 60 jours et vos propres relectures. Ces relectures deviennent le point le plus lent.

**Délai.** Aucune date n'est promise ici, car rien n'a encore été mesuré. La durée réelle de l'étape 2 servira à estimer la suite.

**Coût.** Plusieurs agents consomment plus d'usage de votre abonnement qu'un seul. Le nombre d'agents se décide à chaque étape.

## 4.5 Accord donné

| Point | Accord | Date |
|---|---|---|
| Deux voies en parallèle | Accepté par le porteur | 19/12/2026 |
| Premier lot réduit du §4.3 | Accepté par le porteur | 19/12/2026 |
| Développement à plusieurs agents selon le §4.4 | Accepté par le porteur | 19/12/2026 |
| Recommandations de la partie 1.2 adoptées comme hypothèses de départ, et fiches de la partie 3 signées | Accepté par le porteur | 19/12/2026 |

O-04 reste à traiter à part : ses formalités doivent être terminées avant toute donnée réelle, mais ne retardent pas le début du développement.

## 4.6 Premier lot élargi, demandé le 22/12/2026

Le porteur veut un MVP opérationnel qui convainque les clients, avec des fonctions innovantes, les pneus et les autres postes de dépense, sans date fixe. Le détail et l'ordre sont à l'étape 3 de `PLAN_DE_DEVELOPPEMENT.md`. Écarts au document maître :

| Passage | Écart | Accord |
|---|---|---|
| Principe 16, §29.7 ; `04-donnees-personnelles-et-matrice-legale.md`, D-04 et D-05 | Le carburant par conducteur et, après Traccar, le suivi de la conduite sont retenus. Fonction éteinte par défaut, activée avec récépissé ANPDP, information des conducteurs et durée de conservation. Toujours aucune note globale ni aucune accusation tirée d'un calcul | Demandé par le porteur le 22/12/2026. Régime ANPDP (déclaration ou autorisation) et texte d'information : juriste, par Akram, avant toute donnée réelle |
| §4.3 de ce dossier ; FL-08 à FL-11, FL-20 | Un fichier de dépenses par équipement (gasoil, pneus, pièces, huile, assurance, amendes, location) entre dans le premier lot. Le contrôle de gestion, les stocks et la comptabilité restent exclus | Demandé par le porteur le 22/12/2026. Propriétaire de la table (Actifs, proposé) : Redha. Postes et formules : Akram |
| §21, annexe B (FL-11) | Pneus et trains de chenilles suivis un par un : numéro, position, pose, dépose, profondeur, rechapage. Le document maître ne prévoit que leur coût au km | Demandé par le porteur le 22/12/2026. Règles : Akram |
| ARB-15, SD-13 | Passeport de l'équipement : historique vérifiable par un tiers, par code QR | Proposé au porteur le 22/12/2026. Accès externe : contrôle de sécurité et accord de Redha |
| Chapitre 17 | Aucun modèle physique avancé. Liste des systèmes, inspections mesurées, remplacement de pièce et état de santé sans score préparent leurs données | Proposé au porteur le 22/12/2026. Liste des systèmes : Akram ; schéma : Redha |
| §17.1, §17.4, §17.5 | Tendance d'usure par mesures manuelles (pneus, plaquettes, batterie) et appoints anormaux entrent à l'étape 3 : calcul statistique, avec fourchette, sans modèle physique ni « durée de vie restante » | Demandé par le porteur le 22/12/2026. Nombre minimal de mesures et règles : Akram ; calcul : Redha |
| §4.3 de ce dossier ; annexes H et J | Le premier lot ne compte plus seulement six règles CAE. S'y ajoutent treize règles du catalogue déjà rattachées à V1 et neuf règles croisées, absentes du catalogue : `08-regles-du-moteur.md` | Accepté par le porteur le 22/12/2026. Gravités, responsables, délais et fusion des doublons : Akram. Date de sortie et valeur de remplacement d'un actif, numéro de facture, lecture des droits par le moteur : Redha |
| §3.3, §19.1, chapitres 22 à 26 ; O-11 ; ARB-28 ; §4.3 de ce dossier | Le MVP aide à décider dans toute l'activité de l'entreprise. Clients, contrats et chantiers, opérations, achats, stocks, budget, trésorerie et obligations entrent à l'étape 3 (missions 3.24 à 3.34), en lecture de fichiers et en aide à la décision, au lieu d'attendre V2 à V4. La marge par contrat est seulement observée. Le budget compare sans attendre les trois mois de données de l'O-11 ; la décomposition des écarts, elle, garde cette condition. Les missions entrent sans la confirmation d'un client pilote que demande le chapitre 23. La fiche fournisseur est commune et créée par Socle, alors que le §19.1 la donne à Stocks. Les versions complètes de ces modules, l'écriture comptable, le calcul fiscal et la paie restent hors du premier lot. Remplace, pour ces domaines, l'exclusion écrite plus haut | Demandé par le porteur le 22/12/2026 (« une plateforme d'aide à la décision intelligente pour toute l'activité de l'entreprise »), principe accepté le même jour. Règles et marge observée : Akram. Modules, droits et rattachement des dépenses : Redha. Clients et fournisseurs personnes physiques : juriste, par Akram |
| §7.5, §13.5, §16.8 | Une « solidité de la décision », choisie et motivée par une personne, s'ajoute à la fiabilité de la preuve et à la confiance causale. Le §14.13 prévoit seulement une « force de recommandation plafonnée par la fiabilité ». Elle ne dépasse jamais la fiabilité de la preuve et n'est jamais calculée. Le reste des points retenus (accueil par rôle, registre des indicateurs et des exceptions, cycle de vie de la décision, rapport, huit mécanismes universels) y figure déjà | Demandé par le porteur le 22/12/2026. Corrélation par règles écrites et apprentissage approuvé par une personne : porteur, par la fusion. Niveaux : Akram. Stockage des pièces jointes, antivirus, outils PDF et Excel : Redha. Valeur juridique d'un PDF : juriste, par Akram |
| §9.6, §35.6 ; ADR-019 | L'application web du chauffeur est aussi publiée pour Android (missions 3.41 et 3.42), alors que l'ADR-019 écartait tout magasin. Le chauffeur a un compte sans adresse e-mail et peut déclarer un plein. Aucune position n'est enregistrée | Application demandée par le porteur le 23/12/2026 ; forme et place dans le plan : porteur, par la fusion. Compte sans e-mail : Redha. Plein déclaré et heure de début d'un arrêt : Akram. Loi 18-07 : juriste, par Akram |

## 4.7 Version pilote et corrections du plan, demandées le 24/12/2026

Après un avis d'expert sur le plan, le porteur a demandé de préparer les corrections, avec l'entretien et la maintenance comme base du pilote. Les écarts au document maître restent ici jusqu'à la prochaine édition.

| Passage | Écart | Accord |
|---|---|---|
| §38.3, §38.6 | Le pilote reçoit une version définie du MVP, avant les 42 missions : gestion de flotte, entretien et maintenance pour les engins ; le même contenu et la tendance d'usure pour le transport et la logistique. Contenu et exclusions : `09-version-pilote.md`. Le MVP complet reste l'objectif | Secteurs et base demandés par le porteur le 24/12/2026 ; contenu : porteur, par la fusion. Cibles de réussite (O-24) : porteur et client pilote |
| Ordre des missions (plan) | L'entretien passe en vague 3, la prédiction et l'apprentissage en vague 4, le contrat expliqué en vague 5. La 3.29 se fait en deux parties. Remplace l'ordre du 23/12/2026 | Porteur, par la fusion |
| §14.12, §17.10, annexe P | Nombre minimal de cas et seuils pour dire « vérifiée » une alerte ou une prévision, stocks, trésorerie et distances compris : `12-seuils-de-validation.md` | PROPOSÉ. Akram pour les seuils, Redha pour les calculs |
| §38.8 | Le test d'intrusion par un tiers passe de « avant un grand compte » à « après le pilote, avant le deuxième client » | Porteur, par la fusion ; la dépense reste un accord séparé |
| §29.4, S-08 | Pour un client unique, registres, désignations et récépissés peuvent être tenus hors du produit ; le verrou S-08 vient avant le deuxième client | PROPOSÉ. Redha et juriste, par Akram |

## 4.8 Budget prévisionnel d'entretien, demandé le 28/12/2026

| Passage | Écart | Accord |
|---|---|---|
| §3.4 ; chapitre 26 (« Exclu, réservé à V3 : prévision ») ; annexe N.3 (prévision glissante exclue du premier lot) | Une prévision du coût d'entretien par équipement entre à l'étape 3 (mission 3.43), sans attendre le contrôle de gestion complet. Elle additionne des échéances et des coûts donnés par le client, et des dépenses passées. Une projection simple et transparente, comme le chapitre 18 la permet : ni modèle, ni probabilité, ni scénario, ni enveloppe, ni décomposition d'écart, ni risque de panne chiffré | Ajout au plan : porteur, le 28/12/2026 (« oui »). Contenu et place : porteur, par la fusion. À confirmer : méthode, par Akram ; module, place du coût d'un entretien et lien entre dépense et ordre de travail, par Redha |

## 4.9 Carte et positions GPS avancées, demandées le 28/12/2026

| Passage | Écart | Accord |
|---|---|---|
| §1.7 (G4 après la première mise en service), §38.2, ARB-22 ; §4.3 de ce dossier | Le Gate G4 passe avant la mise en service, par la mission 3.44. Il s'appuie sur les fondations du G1, livrées à l'étape 1 ; pour l'affichage, la carte de la 3.40 précède la fin du G3. Le parcours sans GPS reste complet. Les positions restent éteintes pour un vrai client | Porteur, le 28/12/2026 (« ok ») ; texte : porteur, par la fusion |
| §10.9, S-21 | Aucun changement de règle. Lecture retenue : une position en `TEST_ONLY` peut s'afficher sur la carte, marquée « essai », sans aucun effet métier. En attendant la console (3.18), le mode se règle par une commande sur le serveur, inscrite au journal | Décidé par Claude sur délégation du 27/12/2026 ; à revoir par Redha |
| §32.9 | La carte (3.40) n'attend plus l'essai de Valhalla, qui garde sa place avant le code de la 3.39. Chaque site peut porter une position, posée à la main | Ordre : porteur, le 28/12/2026. Colonne commune : décidé par Claude sur délégation ; à revoir par Redha |

## 4.10 Rôles réglés par chaque client, demandés le 28/12/2026

| Passage | Écart | Accord |
|---|---|---|
| §31.5, O-07 ; schéma du noyau (`iam.role`, `iam.role_permission`, communs à tous) | Les rôles du §31.5 deviennent des modèles, rangés par activité. Chaque client copie, renomme et règle les siens (mission 3.45) ; le rôle administrateur reste fixe. Le détail des tables s'ajoutera à la partie 5 avec la mission | Porteur, le 28/12/2026 (« ok ») ; contenu et place : porteur, par la fusion. Modèles à confirmer par Akram, tables par Redha |
| ARB-21, §1.7, §6.6 : trois packs sectoriels | Les modèles de rôles accompagnent les packs, et existent aussi pour la distribution, qui n'a pas de pack. Aucun quatrième pack | Porteur, le 28/12/2026 (« ok ») |
| §14.10 : limites selon le montant, la criticité, la sécurité ou l'obligation | Aucun changement : un seul montant maximum par rôle (3.35), tous domaines confondus. La 3.45 le montre avec les droits, sans ajouter d'autre limite | PROPOSÉ, à confirmer par Akram |

## 4.11 Ajouts tirés de l'avis d'un expert, acceptés le 28/12/2026

| Passage | Écart | Accord |
|---|---|---|
| §31.6 : menu « Accueil, Parc, Préventif, Ordres de travail, Pilotage », regroupement final avec l'accueil par rôle | L'accueil reste en tête, puis quatre groupes : Décider, Agir, Analyser, Régler. **Remplacé le 29/12/2026 : voir 4.12** | Porteur, le 28/12/2026 (« Tout inscrire »). Pages de chaque groupe à confirmer par Akram |
| §9.1, O-44 : lecture des fichiers XLSX | Placée à l'étape 5, avant le premier client réel, au lieu de l'étape 3 | Porteur, le même jour. Lecteur à choisir par Redha |

## 4.12 Écrans organisés autour des décisions, demandés le 29/12/2026

| Passage | Écart | Accord |
|---|---|---|
| §31.6 : menu « Accueil, Parc, Préventif, Ordres de travail, Pilotage » ; 4.11 de ce dossier | Sept entrées selon les droits : Pilotage, Signaux, Décisions, Actions, Résultats, Registre, Données et réglages. Les domaines deviennent des filtres. Remplace aussi les quatre groupes du 28/12/2026 | Porteur, le 29/12/2026 (« Quatre écrans d'abord », dont la carte de décision citait ce menu). Page de chaque entrée à confirmer par Akram |
| Ordre des missions (plan) | Six missions s'ajoutent, 3.46 à 3.51. Les quatre premières passent devant la 3.44 seconde partie, la 3.39 et la 3.45 | Porteur, le 29/12/2026 ; place des 3.50 et 3.51 : porteur, par la fusion |
| §31.2 : chaque section porte un bandeau de couleur ; choix du porteur du 23/12/2026 (`docs/interface-cartes.md`) | Cartes blanches avec une icône à la couleur du sujet, sur tous les écrans, avec la 3.46 | Porteur, le 29/12/2026 (« Cartes sobres ») |
| §31.2 : thème clair et sombre | Seul le thème clair est fait. Le thème sombre est reporté, sans mission | PROPOSÉ : porteur, par la fusion |
| Contrats (`11-dossier-de-decision.md` pour les deux premiers) | Trois ajouts : la réversibilité d'un choix et la demande de constat, avec la 3.47 ; ce qui a changé depuis la veille, avec la 3.49. Chaque contrat ne change qu'avec sa mission | PROPOSÉ. Akram pour la règle, Redha pour le contrat |

---

# 5. Corrections à reporter dans le document maître

Le document est approuvé : une correction passe par une nouvelle édition datée (§1.2), pas par une retouche silencieuse.

| N° | Passage | Correction | Accord |
|---|---|---|---|
| 1 | Annexe B, FL-14 : formule encore écrite depuis « entrée atelier » | Aligner sur ARB-41 : depuis le premier passage de l'ordre à « En cours ». En attendant, ARB-41 s'applique | |
| 2 | §31.6 : police arabe « à choisir au Gate 0 » | IBM Plex Sans Arabic, si la fiche 3.3 est signée | |
| 3 | ARB-21, §1.7, §3.3, §38.2 (G5), chapitre 43 : un seul pack sectoriel | Trois packs : transport, logistique, BTPH | Réponse du porteur du 19/12/2026 ; texte à approuver |
| 4 | §38.3 : V1 ouvert seulement avec un pilote nommé | Pilote nommé avant le pilote de 60 jours (G7) | Réponse du porteur du 19/12/2026 ; texte à approuver |
| 5 | §38.4 : calendrier pour 4 à 6 personnes | Développement à plusieurs agents, durée estimée après la première tranche | Si la partie 4 est acceptée |

Les cinq corrections sont faites dans l'édition 6.

**Entre l'édition 7 et l'édition 8**, les écarts se sont ajoutés ici, sans nouvelle édition (règle d'économie du 20/12/2026). L'édition 8, demandée par le porteur le 23/12/2026, reporte les écarts n° 6 à 17 et la partie 4.6 (décisions ARB-59 à ARB-77). Le détail technique reste ici. **Un écart apparu ensuite s'ajoute ici, à partir du n° 18.**

| N° | Passage | Écart | Accord |
|---|---|---|---|
| 6 | Tables partitionnées par date | PostgreSQL interdit `UNIQUE (tenant_id, id)` sur une table partitionnée par date, et cette contrainte protège les clés entre tables d'un client. Aucune table n'est donc partitionnée dans le premier lot. À revoir avec un volume mesuré, avant la télématique (G4) | Choix technique réversible, à confirmer par Redha |
| 7 | Nœud d'organisation terminé | Un dépôt, un chantier ou toute autre partie fermée de l'organisation reste lisible par ceux qui y ont un droit de lecture, et ne se modifie plus | Demandé par le porteur dans le fil du projet le 20/12/2026 |
| 8 | Schéma du noyau, `ingest.ingestion_batch.file_id` ; §9.7 | L'original d'un fichier importé est gardé dans le lot lui-même (`original`, immuable, avec son empreinte), et non dans `evidence.file_object`, tant que le stockage des fichiers (ADR-009) et l'antivirus ne sont pas choisis. Il sera déplacé par une migration quand ils le seront. Seul le CSV est lu ; XLSX attend le choix d'un lecteur (partie 4 de `05-dependances.md`) | Choix technique réversible de la mission 1.6, à confirmer par Redha |
| 9 | Schéma du noyau, parties 3.2 et 4 (`assets.*`) | Mission 2.1 : `asset_class.primary_meter`, `required_documents`, `asset_meter.active`, `meter_reading.corrects_id` et `evidence_id`, et la table `meter_reading_review` sont reportés au module Actifs (étape 3) ; un relevé en quarantaine y reste jusque-là. L'unité d'un compteur est un code en majuscules posé par la base selon son type (`KM`, `H`, `CYCLE`), car le contrat `MeterReadingRecorded` n'accepte que des codes en majuscules. Les entités opérationnelles sont écrites par `packages/database` (`createOperationalEntity`), commun à tous les modules, et non par `organization` | Choix de la mission 2.1, pris à la place du porteur (règle du 21/12/2026), à confirmer par Redha |
| 10 | Schéma du noyau, partie 3.2 (`maintenance.defect`, `maintenance.downtime_event`) ; annexe C | Mission 2.3 : l'anomalie garde sa gravité déclarée (`reported_severity`) à côté de celle du tri ; un historique du tri (`maintenance.defect_transition`, ajout seul) s'ajoute ; l'immobilisation porte la cause (`BREAKDOWN`, `WORKSHOP_SLOT`, `LEGAL_INSPECTION`), son anomalie et son motif. Quatre événements PROPOSÉS : `DefectTriaged`, `DefectRejected`, `DowntimeStarted`, `DowntimeEnded`. Photo, compteur, lieu et système au signalement reportés | Choix de la mission 2.3, pris à la place du porteur (règle du 21/12/2026), à confirmer par Redha (contrats) et Akram (règles) |
| 11 | Schéma du noyau, partie 3.2 (`maintenance.work_order`, `technical_release`) ; annexes C, D et E | Mission 2.4 : l'ordre de travail porte un numéro par client et un historique d'états (`work_order_transition`, ajout seul) ; temps (`labour_entry`), pièces saisies à la main sans prix (`part_requirement`), constat avec cause (`repair_finding`) et signature (`technical_release`, une par ordre) sont des tables à part ; une anomalie porte son ordre (`defect.work_order_id`). Le technicien de M-10 est celui qui a noté du temps. Six événements PROPOSÉS : `WorkOrderProposed`, `WorkOrderApproved`, `WorkStarted`, `WorkPaused`, `WorkSubmittedForVerification`, `WorkOrderCancelled`. Coûts, technicien assigné, priorité, photo et M-09 reportés | Choix de la mission 2.4, pris à la place du porteur (règle du 21/12/2026), à confirmer par Redha (contrats) et Akram (règles) |
| 12 | Schéma du noyau, partie 3.2 (`decision.control_case`, `case_item`, `decision`) ; annexe D (« Dossier de décision ») ; §13.5, §14.9, §14.10 | Mission 2.5 : un dossier vise un actif, ou un nœud de l'organisation (`org_node_id`, à la place de `legal_entity_id` et `entity_id`) quand la question ne porte pas sur un actif ; l'anomalie d'origine est facultative, et les écrans n'ouvrent encore qu'à partir d'elle ; le dossier porte un numéro par client et un historique d'états (`case_transition`, ajout seul) ; les options ont leur table (`decision_option`) ; la décision est un choix ou une abstention, avec les données d'entrée figées et leur empreinte SHA-256. La fiabilité « haute » n'existe pas encore : aucune source N2 ou N3 (ARB-56). Aucun nouvel événement : `DecisionCaseOpened` et `DecisionApproved` v1 sont émis. États « En action », « À revoir », « Clos », valeur de référence (§13.5), actions, résultat mesuré et droits par montant (S-17) reportés à l'étape 3 | Choix de la mission 2.5, pris à la place du porteur (règle du 21/12/2026), à confirmer par Redha (contrats) et Akram (règles) |
| 13 | Schéma du noyau, partie 3.2 (`assets.asset`, `kpi.*`, `ops.asset_state_*`) ; §11.6, §16.1, §16.2 | Mission 2.6 : `assets.asset` porte l'heure de l'activation et de la sortie (`activated_at`, `retired_at`), posées par la base. FL-01 et FL-02 se calculent à la lecture, sans les tables `kpi_*` ni la projection d'état : le chiffre n'est pas figé. « Inconnu » se juge sur l'absence de tout fait dans la période, sans seuil de fraîcheur. Tendance, comparaison et cible attendent le registre des indicateurs |
| 14 | Schéma du noyau (module Actifs) ; annexe D (« Actif ») ; règles 7 à 9 | Mission 3.2 : les dépenses de l'entreprise vivent dans le schéma `assets` (`expense_category`, `expense_reference_price`, `expense_setting`, `expense`), avec leurs permissions `expense.read` et `expense.manage` ; une dépense ne se modifie pas, elle s'annule ; le contrat ou le chantier est un code libre jusqu'à la 3.24 ; l'actif garde son jour de sortie (`exited_on`), qui peut rester inconnu | Choix de la mission 3.2, pris à la place du porteur (règle du 21/12/2026), à confirmer par Redha (tables, contrats) et Akram (rôles, natures) |
| 15 | Schéma du noyau (`decision.control_case`, `case_item`) ; §32.7 (modules) ; annexe D (« Dossier de décision ») | Mission 3.24 : schéma et module `commercial` ajoutés, avec `third_party` et `contract` (contrat ou chantier, même table, entité opérationnelle `CONTRACT`) et leurs permissions `contract.read`, `contract.manage` et `contract.confirm` ; un dossier vise un actif, un nœud ou un contrat (`contract_id`) ; une preuve peut être la fiche du contrat ; données figées en forme `case_inputs/2` ; une dépense rejoint la fiche par le code. Aucun nouvel événement | Choix de la mission 3.24, confirmés par Redha (module, contrats) et Akram (rôles, confirmation) le 23/12/2026 |
| 16 | Schéma du noyau (module Maintenance) ; §16.5, §21, annexe B (FL-20) | Mission 3.1 : le coût d'une journée d'arrêt vit dans `maintenance.downtime_rate` (par classe ou par actif, daté, ajout seul), avec ses permissions `downtime_cost.read` et `downtime_cost.manage`. L'arrêt est découpé en neuf étapes déduites des historiques, au lieu des six du plan : « rien de signalé », « attendre un ordre » et « remettre en service » s'y ajoutent pour qu'aucun temps ne soit caché. Seul le temps non planifié est chiffré (FL-20). Calcul à la lecture, non figé, en attendant le registre des indicateurs (3.37) | Choix de la mission 3.1, pris à la place du porteur (règle du 21/12/2026), à confirmer par Redha (table, contrats) et Akram (étapes, rôles) |
| 17 | Schéma du noyau (`kpi.*`) ; §16.1, §16.2, annexe B | Mission 3.37 : le registre porte `kpi_definition`, `kpi_version`, `kpi_setting` (cible et responsable, ajout seul), `kpi_result` et `kpi_input_link` ; le calcul (`kpi_run`) et son résultat sont une seule ligne. Un code s'ajoute à l'annexe B : DP-01, « Dépenses renseignées », qui se lit aussi sur un lieu ou un contrat sans équipement. Une preuve de dossier peut être un indicateur figé ; données figées en forme `case_inputs/3`. Cible sur FL-01 seulement. Comparaison, tendance et couleurs d'état reportées | Choix de la mission 3.37, confirmés par le porteur le 23/12/2026 (« Ok pour tout ») : tables et contrats (Redha), DP-01, rôles et cible (Akram) |
| 18 | Schéma du noyau (`decision.*`) ; §13.1, §14.8, §14.11, §14.12, annexes H, J et P (SD-07) | Mission 3.25 : catalogue `rule` et `rule_version` commun ; par client, `alert_policy`, `rule_setting`, `rule_run`, `rule_exception`, `rule_evaluation`, `alert`, `alert_event`, `alert_link` et `case_hypothesis`. Trois codes s'ajoutent à l'annexe J : KP-TGT-01 (indicateur sous sa cible), DQ-IMP-01 (import bloqué) et DQ-RDG-01 (relevés en quarantaine), plus HU-OBS-01 (constat d'une personne) et CN-END-01 (contrat ouvert après sa fin), acceptée par le porteur le 23/12/2026 (§3.4). Un dossier peut naître d'une alerte ; données figées en forme `case_inputs/4`. Délai critique en heures continues, au lieu d'heures ouvrées. Aucun envoi hors de l'application | Choix de la mission 3.25, pris à la place du porteur (règle du 21/12/2026), à confirmer par Redha (tables, contrats) et Akram (règles, délais, rôles) |
| 19 | Schéma du noyau, parties 3.1 et 3.2 (`packs.taxonomy_item`, `maintenance.defect`, `maintenance.repair_finding`) ; §11.6 | Mission 3.3 : la liste des systèmes de l'équipement (`ASSET_SYSTEM`, quinze codes) est la première liste commune ; elle porte aussi un ordre, des exemples et une date de retrait. L'historique du tri garde l'ancien système et le nouveau. « Je ne sais pas » est une réponse permise partout. Aucun événement changé | Choix de la mission 3.3, pris à la place du porteur (règle du 21/12/2026), à confirmer par Akram (liste, noms, règles) et Redha (table, contrats, migration) |
| 20 | Schéma du noyau (`decision.*`) ; annexe J ; `08-regles-du-moteur.md`, lot 1 | Mission 3.23, première partie : quatre codes s'ajoutent à l'annexe J, CX-STP-01 (à l'arrêt mais utilisé), CX-FUL-01 (roule sans plein enregistré), CX-WKO-01 (réparation sans ordre) et CX-DEC-01 (dossier sans décideur possible), pour les règles 1, 3, 4 et 5 acceptées le 22/12/2026. Catalogue commun `rule_parameter` et valeurs du client dans `rule_setting.parameters`, sans valeur proposée | Choix de la mission 3.23, pris à la place du porteur (règle du 21/12/2026), à confirmer par Redha (table, contrats) et Akram (codes, gravités, droits de lecture) |
| 21 | Schéma du noyau, partie 3.2 (`decision.*`) ; annexes C, D et J ; §13.5, §14.10, S-17 | Mission 3.35 : une action de décision a sa table (`decision.action`), avec un historique en ajout seul (`action_event`) ; un ordre de travail en est la preuve, pas une copie. Le résultat (`outcome`) peut se répéter : une autre revue est possible. Les états « En action », « À revoir » et « Clos » de l'annexe D se lisent des actions et des résultats ; le dossier reste « Décidé » et figé. Les plafonds (`approval_policy`) sont fixés par rôle, versionnés, et ceux du jour d'ouverture valent pour le dossier, pour décider puis pour changer ou clore ; aucune validation en deux temps. Deux événements PROPOSÉS : `ActionValidated` et `OutcomeRecorded`. Fichier de preuve reporté à la 3.36 | Choix de la mission 3.35, pris à la place du porteur (règle du 21/12/2026), à confirmer par Redha (tables, contrats) et Akram (rôles, plafonds, revue) |
| 22 | Schéma du noyau, partie 3.2 (`maintenance.service_plan` et suivantes) ; §21, CAE-01, SD-12 | Mission 3.5 : deux tables s'ajoutent, `work_order_service` (entretiens d'un ordre) et `service_setting` (jours de relevés pour mesurer l'usage moyen) ; permission `service_plan.manage`. L'échéance ouverte n'est jamais rangée : `due_item` ne garde que l'entretien fait. Les marges proposées par SD-12 ne sont ni écrites ni suggérées, à la demande du porteur (24/12/2026) : tout vient du client. `MaintenanceDue` n'est pas encore émis (3.12) | Choix de la mission 3.5, pris à la place du porteur (règle du 21/12/2026), à confirmer par Redha (tables, contrats, lecture des compteurs) et Akram (rôles, jour de l'entretien, états, marges) |
| 23 | Schéma du noyau, partie 3.2 (`decision.decision_option`, `decision.outcome`) ; annexe D ; §13.7, §14.9, §14.13 | Mission 3.13 : une option porte ses lignes de coût (dépense, journées d'arrêt, reprise), réécrites et additionnées par la base ; elle dit si elle répare, reporte ou remplace. `estimated_cost` devient l'argent à engager, que le plafond compare ; le total, arrêts compris et reprise déduite, est à part (`net_cost`). Une option se corrige par une nouvelle option. Une revue peut relever le coût réel, ligne par ligne. Aucune probabilité de panne : le risque s'affiche « non chiffré ». Données figées `case_inputs/6` | Choix de la mission 3.13, pris à la place du porteur (règle du 21/12/2026), à confirmer par Akram (méthode) et Redha (colonnes, contrats) |
| 24 | Schéma du noyau, partie 3.2 (`maintenance.inspection`, `inspection_result`) ; §21 « Limites d'inspection », ARB-34 | Mission 3.6 : quatre tables au lieu de deux (`measurement_point`, `inspection_limit`, `inspection`, `inspection_measurement`) ; liste commune `MEASUREMENT_UNIT` ; permissions `inspection.record` et `inspection_limit.manage`. La base juge à la saisie et fige ce jugement ; la liste compare la dernière mesure aux limites d'aujourd'hui ; une valeur égale à la limite l'atteint. L'alerte critique du §21 n'est pas émise : la règle attend l'accord d'Akram (3.12) | Choix de la mission 3.6, pris à la place du porteur (règle du 21/12/2026), à confirmer par Akram (règles, rôles, unités) et Redha (tables, contrats) |
| 25 | Schéma du noyau, partie des dépenses ; §9.9, §17.2 M1 ; registre des indicateurs | Mission 3.4 : `assets.fuel_setting` s'ajoute (contenance du réservoir, consommation attendue, écart admis et limite du cumul, par équipement, ajout seul). FL-10 (consommation entre deux pleins complets) entre au registre, avec l'unité `LITRES_PER_USE`. Le CUSUM se calcule entre pleins, faute de niveau de cuve, en observation : aucune alerte avant la 3.22, aucun seuil proposé, aucun chiffre par conducteur | Choix de la mission 3.4, pris à la place du porteur (règle du 21/12/2026), à confirmer par Akram (droits, réglages) et Redha (table, contrats) |
| 26 | Schéma du noyau, partie des actifs (`asset_assignment`, `asset_movement`, `asset_document`) ; annexe D « En transfert » ; dossier 04, D-04 | Mission 3.7 : six tables. Sortes de documents et exigences par classe appartiennent au client (`document_type`, `document_requirement`) ; `asset_document` n'a pas encore de `file_id` (3.36). Un transfert porte un départ, puis une arrivée confirmée ou une annulation, au lieu d'une date et d'un approbateur ; l'état « En transfert » n'entre pas dans le cycle de vie, il se lit du transfert ouvert. Une affectation vise une personne ou une équipe. Nommer une personne reste interdit tant que l'administrateur n'a pas écrit la référence de la formalité ANPDP (`org.person_policy`). Permissions `assignment.read`, `assignment.manage` et `assignment.authorize` ; événements sans nom | Choix de la mission 3.7, pris à la place du porteur (règle du 21/12/2026), à confirmer par Akram (droits, états) et Redha (tables, contrats, verrou) |
| 27 | §11.6, §16.3, §16.5, annexe B (FL-01, FL-02, FL-20) ; registre des indicateurs | Mission 3.7b : le temps suivi et les arrêts comptent sur le site où était l'équipement, plus sur son site actuel. Un arrêt à cheval sur un transfert se partage à l'arrivée confirmée. Une arrivée et un départ sont des faits connus, comme un relevé. FL-01 et FL-02 passent en version 3, FL-20 en version 2 ; vue `assets.asset_stay` | Décidé par le porteur le 27/12/2026 (« oui » à la question posée pour Akram et Redha). À confirmer : le transfert compté comme fait (Akram), la vue et les contrats (Redha) |
| 28 | Annexe J (P0-INS-02, P0-INS-03, P0-FUL-01, P0-FUL-02) ; annexe des rôles ; registre des indicateurs | Mission 3.22, première partie : règle P0-INS-04 ajoutée pour les points mesurés hors freins et pneus. Permission `fuel.read` ajoutée ; FL-10 se lit avec elle, les montants gardent `expense.read`. Colonne `decision.rule_run.awaiting`. P0-FUL-02 ne juge pas encore deux pleins trop rapprochés | Alertes et accès de l'atelier acceptés par le porteur, avec l'accord d'Akram, le 27/12/2026. Le détail est décidé par Claude sur délégation, à revoir par Akram (règles, rôles) et Redha (permission, colonne, contrats) |
| 29 | Schéma du noyau, `evidence.file_object`, `evidence.evidence`, `evidence.evidence_link` ; §21 (photo après réparation) ; ADR-009 ; O-44 | Mission 3.36 : une seule table, `evidence.attachment`, avec une clé étrangère par enregistrement au lieu d'un lien générique. Pas de `scan_status` : un fichier non contrôlé n'est jamais gardé. `case_inputs/7` porte l'empreinte des fichiers du dossier ; un fichier peut prouver une action. La photo après réparation est proposée, pas exigée. L'original d'un import reste dans son lot (écart n° 8) | Stockage privé, ClamAV et service séparé acceptés par le porteur, avec l'accord d'Akram, le 27/12/2026. Le détail est décidé par Claude sur délégation, à revoir par Akram (natures, photo, clôture) et Redha (table, contrats, versions) |
| 30 | Annexes B, H et J ; §16.3 ; SD-15, SD-18, SD-29, SD-30 ; registre des indicateurs | Mission 3.12 : les six règles CAE sont éteintes au départ et sans valeur proposée : aucun paramètre de départ n'est écrit, ni SD-30, ni les 30 jours de SD-15 (réparations répétées) et de SD-29 (documents) ; le client fixe les siens. CAE-02 compare dans une même entité juridique et ne se lit qu'avec les dépenses de toute l'entité : `rule_exception` et `alert` acceptent une entité et un lieu de lecture ensemble. DQ-RDG-01 (3.25) devient CAE-06, registre et réglages compris. FL-03, 04, 07, 14 et 15 au registre, avec les unités `SHARE`, `COUNT` et `USE_PER_FAILURE` ; FL-15 se compte en km ou en heures par panne, sur la classe, et rien sous cinq pannes (SD-18, HYPOTHÈSE, réglage de la plateforme). La durée courte entre pannes de P2-REP-01 n'est pas une alerte | Décidé par Claude sur délégation du porteur, à revoir par Akram (règles, gravités, formules) et Redha (migration, contrats, unités) |
| 31 | Schéma du noyau, `ops.device_client`, `ops.sync_operation` ; §9.6 ; O-09 ; ADR-009 | Mission 3.8 : `ops.sync_operation` range chaque saisie reçue avec sa réponse ; l'identifiant du téléphone est une colonne, `ops.device_client` attend la 3.41. Trois tables s'ajoutent : `ops.sync_upload_part` (morceaux de photo, avant contrôle, 7 jours au plus, HYPOTHÈSE), `maintenance.field_conflict` et `maintenance.defect_double`. Un ordre avancé sans réseau prend l'heure de sa réception, l'heure du geste reste dans le registre des saisies. Aucune permission nouvelle | Décidé par Claude sur délégation, à revoir par Akram (règle du double, qui tranche, heure d'un arrêt) et Redha (tables, contrats, morceaux gardés avant contrôle) |
| 32 | §31.8, question du conducteur ; §31.6, menu (PROPOSÉ) | Mission 3.29, première partie : l'accueil du conducteur demande « Quel équipement est à l'arrêt, et que dois-je signaler ? », car aucun compte n'est relié à un véhicule avant la 3.41 et l'absence d'arrêt ne prouve pas l'aptitude. La question et les cartes viennent des droits, pas du nom du rôle. Le menu gagne « Accueil » et « Ordres de travail » ; son regroupement en sections est réglé depuis par la partie 4.12. Aucune table, aucune permission nouvelle | Décidé par Claude sur délégation, à revoir par Akram (questions, ordre des cartes) et Redha (contrats) |
| 33 | Schéma du noyau, `org.org_node` ; plan, « Carte et positions » | Mission 3.40 : quatre colonnes facultatives sur un site : latitude, longitude, date et auteur de la pose. Rien d'autre qu'un site n'en porte. Un équipement n'a pas de position : la carte le montre sur le site où il est rattaché, et l'écran dit que sa position réelle n'est pas suivie. Poser, corriger ou retirer demande `asset.manage` sur ce site ; aucune permission nouvelle. Le fond de carte est un fichier hors du dépôt, servi par l'API aux seules personnes connectées ; `map.tileDays`, 30 jours, est un réglage de la plateforme | Décidé par Claude sur délégation, à revoir par Akram (qui place un site) et Redha (colonnes, contrats, trois dépendances) |
| 34 | Schéma du noyau, partie télématique (`device`, `device_mapping`, `telemetry_inbox`, `gps_position`, `telemetry_measurement`, `telemetry_gap`) ; §10.9 ; SD-42 | Mission 3.44, première partie. Ajoutés : `platform_setting` et `tenant_setting` (mode et client fictif, en ajout seul) et `unknown_device` (numéro vu, sans position). Absents : `telemetry_measurement`, car aucune mesure de capteur n'est reçue, et `telemetry_gap`, car un trou se calcule à la lecture. La plateforme va chercher les messages chez Flespi ; aucun webhook. Colonne `covered_day` ajoutée à `privacy.processing_activity_log` : le jour du trajet lu. `device_mapping` vise l'actif, pas l'entité opérationnelle. Permissions `position.read` et `device.manage`. Un client réel est toujours refusé dans cette partie | Décidé par Claude sur délégation, à revoir par Redha (schéma, attribution des boîtiers) et Akram (qui voit les positions, 90 jours) |

---

# 6. Journal

| Date | Fait |
|---|---|
| 19/12/2026 | Document maître approuvé. Gate 0 ouvert. 24 anciens documents de référence déplacés dans les archives, sans suppression |
| 19/12/2026 | Trois fiches de reprise rédigées pour O-02 |
| 19/12/2026 | O-01 répondu par le porteur ; plan accéléré proposé (partie 4) |
| 19/12/2026 | Plan accéléré accepté. Édition 6 du document maître. Plan de développement soumis ; dépôt GitHub demandé, non créé avant son accord |
| 19/12/2026 | Nom du produit fixé par le porteur : NextTransit Decisional and Intelligent Plateforme. Édition 7 du document maître |
| 20/12/2026 | Essai de la pile réussi. Documents envoyés sur le dépôt privé |
| 20/12/2026 | **Cadrage accepté** : « Accordé », écrit par Reda Farsi dans le fil du projet, en réponse à la question « Akram et Redha acceptent-ils le cadrage avec mes propositions, pour que je lance l'étape 1 […] ? ». Les livrables 1 à 5, 7, 9 et 11 sont acceptés, ainsi que les propositions de la partie 6 du schéma. Étape 1 ouverte |
| 20/12/2026 | Mission 1.1 livrée, puis contrôlée par un agent séparé : 5 trous d'isolation et 10 défauts mineurs. Mission 1.1b : tous fermés. Les attaques du contrôleur ont été rejouées par l'orchestrateur sur une base neuve : toutes refusées |
| 20/12/2026 | Demande de fusion 1 (missions 1.1 et 1.1b) fusionnée par le porteur |
| 20/12/2026 | Mission 1.2 livrée, puis contrôlée par un agent séparé : aucune fuite entre clients ; un défaut important (droit vérifié avant le verrou dans l'arbre d'organisation) et des défauts latents ou mineurs. Corrigés ; ce qui reste est écrit dans `docs/security/matrice-isolation.md`, « Limites connues ». Les attaques du contrôleur ont été rejouées par l'orchestrateur |
| 23/12/2026 | Édition 8 du document maître, demandée par le porteur (« Mettez à jour voir enrichissez le document de référence avec les nouveautés inscrites ainsi que l'amélioration des agents de code »). Consignes des agents de développement revues. Contrôle séparé : 24 points, dont 3 bloquants ; corrigés, sauf le calendrier du §38.4 et les textes signés du chapitre 43, laissés tels quels. La fusion vaut accord sur le report ; ce qui est marqué PROPOSÉ ou « à confirmer » le reste |
| 28/12/2026 | Le produit s'appelle désormais « NextTransit Decision Intelligence », abrégé en « NextTransit ». Le porteur a délégué le choix (« prenez le nom qu'il convient le mieux meme s'il faut le changer et relancer ») ; nom décidé par Claude sur délégation, modifiable. Écart avec le document maître, ARB-01, qui garde l'ancien nom jusqu'à sa prochaine édition. Le dépôt, les paquets et les identifiants techniques ne changent pas |

**Restent ouverts après cet accord :** O-04 et la matrice légale (professionnel du droit), O-35 (relecteurs arabe et anglais), O-05 (temps de relecture). ADR-009 a été acceptée le 27/12/2026 (mission 3.36). Aucun ne bloque l'étape 1 ; les deux premiers bloquent toute donnée réelle.

**Fin du dossier de suivi du Gate 0.**
