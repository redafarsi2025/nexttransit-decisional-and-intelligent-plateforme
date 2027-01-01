# NextTransit Decision Intelligence
## Plan de développement

| Champ | Valeur |
|---|---|
| Date | 19 décembre 2026 ; révisé les 22, 23, 24, 28 et 29 décembre 2026, puis le 01/01/2027 pour la cible opérationnelle et les parcours publics |
| Référence | Document maître v1.0 – 12.2027, édition 8 |
| But | Un MVP opérationnel : une plateforme d'aide à la décision pour toute l'activité de l'entreprise, en transport, logistique et BTPH |
| État | Approuvé par le porteur le 19/12/2026. **La révision du 22/12/2026 est approuvée par la fusion de sa demande (n° 17)** ; les neuf règles croisées, acceptées par le porteur le 22/12/2026, s'y ajoutent. **Le 22/12/2026, le porteur a demandé que le MVP couvre toute l'activité de l'entreprise ; fusion de la demande 21 (missions 3.24 à 3.34).** Le même jour, il a retenu une critique en huit points sur le passage des chiffres aux décisions ; la fusion de sa révision (missions 3.35 à 3.38) vaut accord. **Le 23/12/2026, il a demandé d'ajouter Valhalla pour les cartes et le GPS ; la fusion de cette révision (missions 3.39 et 3.40) vaut accord.** **Le même jour, il a demandé de prévoir une application Android pour le chauffeur ; la fusion de cette révision (missions 3.41 et 3.42) vaut accord.** **Le même jour, il a demandé pourquoi un client nous choisirait ; fusion de la demande 33 (nouvel ordre des vagues 2 à 7).** **Le même jour, il a accepté d'ajouter quatre points (hors ligne, mesure des prédictions, restauration testée, pilote mesuré) et une feuille de route « après le MVP » ; la fusion de cette révision vaut accord, sans mission ajoutée** |
| Avancement | Étapes 0, 1 et 2 finies. Étape 3 en cours au 31/12/2026 : l'avancement détaillé et les missions fusionnées sont suivis dans `10-tableau-des-missions.md` et `docs/HANDOFF.md`. Les missions 3.46 à 3.49 et les deux parties de la 3.44 (Flespi et Traccar) sont fusionnées dans `main`. Les validations indépendantes et visuelles restantes ne sont pas assimilées à des validations acquises. Prochaine mission selon l'ordre approuvé : 3.39, essai mesuré d'abord. |

## Révision opérationnelle du 01/01/2027 — cible VPS unique et parcours publics

Le porteur confirme que la cible produit est un **MVP opérationnel**. Le VPS actuel (`https://nexttransit-decision.com/`) est l'unique serveur de validation et de déploiement en conditions réelles : aucun second VPS ni serveur de staging séparé. Le dépôt GitHub officiel reste la source de vérité ; ne pas réinitialiser les bases, volumes ou services existants. Le détail d'application et la matrice de correspondance sont dans `docs/product/MVP_OPERATIONNEL_CIBLE.md`.

Cette révision **ne crée aucune mission numérotée de l'étape 3 et ne modifie pas l'ordre approuvé**. Elle rattache les travaux aux sections existantes. Lorsqu'une exigence du porteur n'est pas explicitement couverte par le plan antérieur, elle est identifiée comme une extension de périmètre et non présentée comme une capacité déjà promise :
- Inscription, connexion et récupération : étape 1, missions 1.2, 1.3, 1.3b et 1.4, déjà fusionnées ; la fermeture Caddy actuelle et la configuration SMTP sont des écarts entre le code et la cible opérationnelle.
- Accueil et navigation : mission 3.46, fusionnée mais encore à valider en navigateur et par revue indépendante.
- Démonstration avec données fictives : section « Démonstrations possibles » (vagues 1 à 5), démonstration complète en fin de vague 5, chapitre de l'étape 4 et `docs/missions/donnees-de-demonstration.md` ; les écrans s'appuient sur 3.29 et 3.46 à 3.51. **L'accès public anonyme et en lecture seule est une exigence additionnelle demandée le 01/01/2027 ; le plan initial prévoit les données/scénarios fictifs, mais ne spécifie pas ce mode d'accès.** Il reste à concevoir et prouver sans compte partagé, écriture possible ni accès aux tenants réels.
- Rôles réglables par client : mission 3.45, encore à faire et requise par la version pilote.
- Trajets et pneus : 3.39 reste à faire avec essai mesuré de vingt trajets ; 3.10 reste requise pour la prédiction pneus du volet transport/logistique, pas pour le volet engins.
- Assemblage des trois secteurs : étape 4. Préparation avant données réelles, y compris conformité, sécurité, SMTP, sauvegardes/restauration, supervision, charge et procédure d'incident : étape 5 et `13-avant-donnees-reelles.md`.
- Les missions 3.50 et 3.51 ainsi que les autres éléments marqués « Pendant » dans le tableau 10 restent livrables pendant le pilote, conformément à `09-version-pilote.md`. Les modules et algorithmes explicitement classés « Après la première mise en service » ou dans la feuille « après le MVP » ne sont pas avancés sans leur déclencheur et un nouvel accord.

L'inscription ouverte à de vraies personnes et l'envoi de leurs e-mails restent conditionnés à la fermeture des verrous de données personnelles et d'hébergement du document 13. Les développements et tests peuvent utiliser les identités fictives existantes en attendant. Aucun refus 403 ne doit être supprimé sans validation de l'API, des protections et des obligations applicables.

---

> **Révision du 24/12/2026, demandée par le porteur après un avis d'expert.** Cinq ajouts, sans mission nouvelle et sans code :
>
> 1. une **version pilote**, première livraison du MVP : `09-version-pilote.md` ;
> 2. le **tableau des 42 missions** : état, dépendances, critères, qui valide : `10-tableau-des-missions.md` ;
> 3. le **contrat commun du dossier de décision**, sur une page : `11-dossier-de-decision.md` ;
> 4. les **seuils pour juger** les alertes et les prévisions, proposés à Akram : `12-seuils-de-validation.md` ;
> 5. la **liste à cocher avant toute donnée réelle**, loi 25-11 comprise : `13-avant-donnees-reelles.md`.
>
> L'ordre des vagues 3 à 7 change : **l'entretien et la maintenance passent devant**, base du pilote choisie par le porteur. Le MVP complet reste l'objectif : aucune mission n'est retirée. La fusion de cette révision vaut accord sur l'ordre et sur le contenu du pilote ; les seuils attendent encore Akram.

> **Révision du 28/12/2026.** Le porteur a accepté (« oui ») d'ajouter une mission, la **3.43 Budget prévisionnel d'entretien**, calculé pour chaque équipement à partir des plans d'entretien et des dépenses passées. L'étape 3 passe à 43 missions. Contenu et limites : « Le budget prévisionnel d'entretien », étape 3. La fusion de cette révision vaut accord sur le contenu et sur la place.

> **Seconde révision du 28/12/2026 : la carte passe en priorité.** Demandée et acceptée par le porteur (« ok »). Ordre : **3.40**, carte des sites et des équipements, sans boîtier, juste après la 3.29 première partie ; **3.44**, positions GPS, mission nouvelle ; puis **3.39**, distances par la route. L'étape 3 passe à 44 missions. La 3.10 (pneus), la 3.43 (budget d'entretien) et la suite reculent de trois places, jusqu'à la 3.34 ; les missions d'après, d'une seule. Contenu et limites : « Cartes, positions et distances », étape 3.

> **Troisième révision du 28/12/2026 : les rôles, réglés par chaque client.** Demandée et acceptée par le porteur (« ok »). Une mission s'ajoute, la **3.45**, après la carte et avant le premier client réel. L'étape 3 passe à 45 missions. Contenu et limites : « Les rôles, réglés par chaque client », étape 3. La fusion de cette révision vaut accord sur le contenu et sur la place.

> **Quatrième révision du 28/12/2026 : ce que nous retenons de l'avis d'un expert.** Acceptée par le porteur (« Tout inscrire »), d'après [ce rapport](https://claude.ai/artifact/MEjmTvuYmx2pGS1BmTWofw). Aucune mission ne s'ajoute, la carte garde sa priorité. Étape 3 : la page des preuves de fin, deux cas d'essai d'isolation, un critère pour les boîtiers de la 3.44. Étape 5 : cinq travaux avant le premier client réel.

> **Révision du 29/12/2026 : des écrans organisés autour des décisions.** Demandée par le porteur, qui a choisi « Quatre écrans d'abord » et « Cartes sobres » d'après [les maquettes](https://claude.ai/artifact/3CKfQPEL5b3xAB3MgxfAc8) et [l'analyse](https://claude.ai/artifact/427DyrsN1y4cU3tH8KN5Me). Six missions s'ajoutent, **3.46 à 3.51** : l'étape 3 passe à 51 missions. Les quatre premières passent devant la suite de la carte et devant la 3.45, donc devant le premier client réel. Contenu et limites : « Des écrans organisés autour des décisions », étape 3.

# 1. Le nouveau dépôt

| Sujet | Proposition |
|---|---|
| Compte GitHub | `redafarsi2025` |
| Nom | `nexttransit-decisional-and-intelligent-plateforme` (GitHub n'accepte pas les espaces) |
| Visibilité | **Privé** |
| Copie sur l'ordinateur | `E:\nexttransit-decisional`, un nom court et distinct des anciens dossiers « nexttransit », qui ne sont pas modifiés |
| Premier contenu | Document maître, dossier du Gate 0, ce plan, `CLAUDE.md`. Aucun code |
| Branches | `main` toujours utilisable ; une branche courte par tâche ; une demande de fusion par branche |
| Contrôles automatiques | Les mêmes sur l'ordinateur et sur GitHub, par une seule commande |

**Ordre par rapport au document maître.** Le §1.3 crée le dépôt après les décisions du Gate 0. Je propose de le créer dès votre accord, **avec les documents seulement**. Le code commence à l'étape 1, une fois le cadrage signé.

**Deux limites de l'offre gratuite de GitHub, vérifiées le 19/12/2026**

- Dans un dépôt privé, la protection de la branche principale demande l'offre payante Pro. Sans elle, l'interdiction de fusionner sans contrôle reste une règle suivie par les agents, pas un verrou. Rien de payant n'est nécessaire pour commencer.
- Les contrôles automatiques ont un crédit mensuel de 12 dollars, soit 2 000 minutes sur une machine Linux standard. Les contrôles tournent donc d'abord sur l'ordinateur, puis une fois sur GitHub par demande de fusion.

---

# 2. Les étapes

Chaque étape finit par une preuve et par votre accord. La suivante ne commence pas avant.

| Étape | Gate | Agents qui écrivent | Ce que vous pourrez voir |
|---|---|---|---|
| **0. Finir le cadrage** | G0 | 1 | Documents courts à signer ; démonstration de l'ancien MVP |
| **1. Socle** | G1 | 1 | Un compte créé, une langue choisie, deux clients qui ne se voient pas |
| **2. Première tranche** | G2, en partie | 1 | Un véhicule importé, une anomalie, un ordre clos, un indicateur juste |
| **3. Modules en parallèle** | G2, G3, et G4 par la 3.44 | Jusqu'à 4 | Le premier lot complet, avec une aide à la décision dans chaque domaine de l'entreprise |
| **4. Assemblage et trois secteurs** | G3 et G5 | 1 ou 2 | Le même parcours réussi en transport, en logistique et en BTPH |
| **5. Préparer la mise en service** | G7 | 1 ou 2 | Sauvegarde restaurée et chronométrée, charge mesurée, puis pilote mesuré chez un premier client |

### La version pilote, première livraison

Le premier client n'attend pas les 51 missions. Il reçoit une version plus étroite, mais finie : gestion de flotte, entretien et maintenance.

| Volet | Contenu | Prêt après |
|---|---|---|
| **Engins (BTPH)** | Gestion de flotte, entretien et maintenance, en heures moteur | La vague 3, les 3.46 à 3.49 et la 3.45 |
| **Transport et logistique** | Le même contenu, en kilomètres, **plus la prédiction** : la période d'usure des pneus, sans boîtier | La vague 3, les 3.46 à 3.49, la 3.45 et la 3.10 |

Un seul produit sert les deux volets ; seuls les réglages du secteur changent. La version pilote passe par l'étape 4 pour son seul secteur, puis par l'étape 5 en entier. Le contenu exact, les exclusions et les critères de réussite sont dans `09-version-pilote.md`. Les missions des autres vagues continuent sans attendre la fin du pilote.

## Étape 0 — Finir le cadrage

| Travail | Signature |
|---|---|
| Rejouer les trois parcours de l'ancien MVP dans le navigateur, avec des données marquées « démonstration » | Akram |
| Schéma de données du noyau | Redha |
| Glossaire français, arabe, anglais | Akram |
| Modèle de menace et inventaire des données | Redha |
| Dépendances, versions et licences | Redha |
| Essai de la pile technique : PostgreSQL 19, PostGIS, Valkey, Node 26 | Redha |
| 24 décisions d'architecture, dont l'outil de migration | Redha |
| Matrice légale : partie rédigeable sans juriste | Akram ; l'avis du professionnel du droit reste à obtenir |

L'essai de la pile demande des images Docker. Je vous donnerai la liste et la taille avant tout téléchargement. Il reste 53 Go libres sur E et 11 Go sur C.

## Étape 1 — Socle, par un seul agent

| Ordre | Livraison | Preuve |
|---|---|---|
| 1 | Structure du dépôt, contrôles automatiques, base locale | Une version vide passe tous les contrôles |
| 2 | Organisations, utilisateurs, rôles et portée ; isolation | 50 tests d'accès croisé au minimum, tous refusés |
| 3 | Inscription, connexion, invitation, récupération de compte | Parcours dans le navigateur |
| 4 | Français, arabe et anglais ; langue par défaut du client | Tests S-26 et S-27 |
| 5 | Journal des événements, preuves, outbox et inbox | Coupure simulée sans perte ni doublon |
| 6 | Import de fichiers et pièces jointes | 500 lignes importées deux fois sans doublon |
| 7 | Contrats entre modules, gelés pour l'étape 3 | Accord de Redha |

## Étape 2 — Première tranche, de bout en bout

Un véhicule importé, une anomalie avec photo, un dossier et une décision, un ordre de travail clos avec ses preuves, une remise en service signée par une autre personne, une disponibilité calculée. Cette tranche vérifie que les contrats tiennent avant d'ajouter des agents. **Sa durée réelle sert à estimer le reste.**

Missions restantes : **2.5** dossier et décision, **2.6** disponibilité calculée.

## Étape 3 — Modules en parallèle

Le produit aide à décider dans **toute l'activité de l'entreprise** : argent, clients, contrats et chantiers, opérations, achats, stocks, équipements, obligations. La maintenance est un domaine parmi d'autres. Tout ce qui suit marche sans boîtier, avec des saisies et des fichiers. Une donnée absente s'affiche « non renseignée », jamais zéro.

### Quand l'étape 3 est finie

Critère de fin, ajouté par le porteur le 28/12/2026 : **l'isolation est testée sur trois clients fictifs.** Toutes les missions de l'étape sont fusionnées, et un essai de `tests/isolation/`, lancé par `pnpm verify` sur le dernier commit de `main`, réussit ceci :

1. il démarre un vrai PostgreSQL avec Testcontainers et y charge les trois clients de `pnpm demo:load` (transport, logistique, BTPH) ;
2. il ajoute une ligne chez chacun dans toute table que la démonstration laisse vide ; puis, depuis chacun, sur chaque table d'un client, chaque route et chaque tâche de fond, il vise un enregistrement existant des deux autres, en lecture, en modification et en suppression. L'accès est refusé ou ne touche aucune ligne, aucune réponse ne contient un identifiant des deux autres, et leurs données n'ont pas changé ;
3. il échoue si une table, une route ou une tâche manque à sa liste ; il retire lui-même la règle d'isolation d'une table, dans une transaction annulée, et constate la fuite ;
4. il lance **en même temps** des tâches des trois clients, avec autant de tâches simultanées et de connexions que le produit : chacune ne lit et n'écrit que chez son client, et l'essai prouve qu'elles se sont chevauchées ;
5. il fait échouer une tâche au milieu, pendant que celles des deux autres avancent, puis la file la **relance** : elle reprend chez le même client, son effet n'est écrit qu'une fois, et rien ne reste chez les autres.

**État au 28/12/2026 : pas encore atteint.** Les attaques, table par table et route par route, se font entre deux clients (`tables.test.ts`, `http.test.ts`). `demo.test.ts` charge les trois clients fictifs, mais ne tente aucun accès de l'un à l'autre. Dans `jobs.test.ts`, les tâches passent une par une, sur une seule connexion, et aucune n'est relancée par la file. Il reste à réunir tout cela dans un seul essai. Le premier client n'attend pas la fin de l'étape 3 : cet essai s'écrit donc avant la version pilote, puis reste vert jusqu'à la fin de l'étape.

**La page des preuves.** L'étape se clôt sur cette page, relue par un agent qui n'a pas écrit le code. Chaque ligne nomme sa preuve ; une ligne sans preuve n'est pas finie. Les essais cités sont dans `tests/isolation/`.

| Capacité | Preuve | Au 28/12/2026 |
|---|---|---|
| Du signal au résultat : alerte, dossier, options, décision, action, revue | `alerts.test.ts`, `decision.test.ts`, `option-costs.test.ts`, `decision-follow-up.test.ts` | En place |
| Chaque indicateur égale la somme de ses lignes et garde sa version | `indicators.test.ts` | En place |
| Chaque règle a sa version, ses réglages datés et les faits jugés | `alerts.test.ts`, `crossed-rules.test.ts`, `cae-rules.test.ts`, `limit-alerts.test.ts` | En place pour les règles livrées |
| Un import refuse les doublons et garde sa source | `import.test.ts` | En place pour le CSV |
| Un événement n'est ni perdu, ni appliqué deux fois | `events.test.ts` | **Partiel** : coupure avant la file et double livraison essayées, avec des consommateurs d'essai. Une tâche perdue dans la file n'est pas rattrapée : étape 5, « E-mails et événements sans perte » |
| Le journal d'audit suit chaque donnée sensible et ne se réécrit pas | `journal.test.ts` | En place |
| Une saisie hors ligne n'est ni perdue, ni doublée | `field-entries.test.ts` | En place |
| Isolation sur trois clients | L'essai décrit plus haut | **À écrire** |
| Un boîtier inconnu, déplacé ou en retard ne fausse rien | Critères de la 3.44 | Première partie écrite : `tests/isolation/positions.test.ts`. Reste : retour de Flespi vers Traccar |
| Tout ensemble | `pnpm verify` sur le dernier commit de `main` | À chaque fusion |

Les droits des personnes, le suivi par client et la restauration n'y sont pas : ils relèvent de l'étape 5, choix du porteur.

### Une même méthode dans chaque domaine

Chaque domaine montre ses faits, leur coût, trois règles au plus et un dossier de décision, à partir de fichiers importés ou de saisies. Il est assez complet pour décider ; il ne remplace pas le logiciel de comptabilité ou de magasin du client.

| Domaine | Ce que le client voit | Décision aidée | Mission |
|---|---|---|---|
| **Clients, contrats et chantiers** | Recettes, dépenses rattachées, marge observée, factures en retard, contrats qui expirent | Renégocier, relancer, arrêter | 3.24, 3.27, 3.28, 3.34 |
| **Opérations** | Missions ou rotations en retard et leur motif, retours à vide, travail fait mais non facturé ; kilomètres prévus, carte et positions | Réaffecter, regrouper, refuser | 3.26, 3.39, 3.40, 3.44 |
| **Achats et fournisseurs** | Prix qui monte, livraison en retard, facture sans réception ; part de chaque fournisseur | Changer, négocier, grouper | 3.30 |
| **Stocks** | Rupture probable, article qui dort, sortie sans ordre de travail | Commander, transférer, solder | 3.31 |
| **Budget** | Dépensé et engagé, comparés au budget de chaque poste | Autoriser, reporter, réaffecter | 3.32 ; pour l'entretien, 3.43 |
| **Trésorerie** | Semaines où les paiements prévus dépassent les encaissements prévus | Avancer une relance, décaler un achat | 3.33 |
| **Obligations de l'entreprise** | Assurances, licences, cautions et déclarations à échéance, saisies par le client | Qui s'en occupe, avant quelle date | 3.34 |
| **Équipements** | Arrêts, dépenses, entretien et son budget prévisionnel, pneus, gasoil | Réparer, reporter, remplacer | 3.1 à 3.23, 3.43 |

**Le contrat ou le chantier relie les domaines.** Une dépense, une mission, une facture ou un arrêt s'y rattache quand le client le sait. Sans ce lien, le produit serait une suite de tableaux.

Pièces communes, jamais refaites par domaine : import contrôlé ligne par ligne (1.6), objet d'exploitation rattaché à un site (`org.operational_entity`), fichier de dépenses (3.2), moteur d'alertes (3.25), dossier de décision (2.5).

### Du chiffre à la décision, puis au résultat

Un outil de tableaux de bord montre ce qui s'est passé. NextTransit suit la boucle complète du chapitre 13 du document maître : donnée, preuve, signal, corrélation, dossier, décision, action, résultat, apprentissage. Le porteur a retenu huit points le 22/12/2026. Voici où ils se trouvent.

| Point | Règle | Mission |
|---|---|---|
| **Accueil par rôle** | Dépend du rôle, des droits, du périmètre et de ce qui attend la personne. La direction voit d'abord ce qu'elle doit arbitrer. Huit cartes au plus (§31.8) | 3.29 |
| **Registre des indicateurs** | Une seule définition par indicateur, versionnée, avec formule, source, période, unité, seuil et responsable (§16.1). Trois à cinq indicateurs mis en avant par domaine ; les autres, dont ceux du §16.3, restent à un clic. Aucun domaine ne garde une définition à part | 3.37 |
| **Chaque chiffre s'ouvre** | Jusqu'aux lignes comptées et écartées, avec source, date, période, version de la formule et données manquantes (§16.2). Une donnée absente reste « inconnue », jamais zéro | Panneau commun en 3.37 ; pièces jointes en 3.36 |
| **Bouton « Décider »** | Ouvre un dossier prérempli : écart, indicateurs, preuves, impacts connus, causes possibles marquées « hypothèse », validations requises. Les risques et les actions que la règle connaît y sont proposés ; la personne les complète. Un champ sans donnée le dit. Ouvrir un dossier n'autorise aucune action : une personne décide | 3.25 depuis une alerte, 3.28 depuis un contrat (ouverture simple dès la 3.24) |
| **Rapport et exports** | Indicateurs, exceptions, décisions, actions et résultats du mois, en trois langues ; export Excel ; dossier PDF traçable, avec période, date, versions et empreinte | 3.19 |
| **Registre des exceptions** | Écran à part des tableaux de bord : contrôles échoués, données incohérentes, seuils dépassés, dossiers sans suite, et l'alerte liée s'il y en a une, par domaine, site et responsable. Exception et alerte restent deux objets distincts (§13.1) | 3.25 |
| **Cycle de vie de la décision** | Une décision ne disparaît jamais après validation : voir ci-dessous | 3.35, 3.38 |
| **Mécanismes universels** | Huit mécanismes communs à tous les domaines : voir ci-dessous | Tableau ci-dessous |

**Le cycle de vie d'une décision** (exigence du porteur, 22/12/2026)

| Étape | Ce que le produit garde | Mission |
|---|---|---|
| 1. Détection | L'alerte, l'écart ou le constat d'une personne | 2.3 pour une anomalie, 3.25 pour tous les domaines |
| 2. Dossier | La question, les preuves figées, l'échéance | 2.5, puis 3.24 et 3.25 |
| 3. Analyse et autorisation | Les options, dont « ne rien faire », le décideur, le motif ; plafonds de montant réglés par le client | 2.5 ; plafonds en 3.35 |
| 4. Exécution | L'action, son responsable, son délai et la preuve qu'elle est faite | 3.35 |
| 5. Résultat | Valeur de référence, effet attendu, ce qui peut fausser la comparaison, puis : confirmé, non confirmé ou non mesurable (§13.5) | 3.35 |
| 6. Apprentissage | La leçon écrite par une personne ; ce que les résultats changent dans une règle ou un seuil | 3.35, puis 3.38 |

**Le contrat commun** à tous les domaines, champ par champ, est dans `11-dossier-de-decision.md`. La décision elle-même est figée et ne se rouvre pas (2.5) ; c'est son suivi qui reste visible jusqu'à la revue. « Ne rien faire » et l'abstention ont aussi une date de revue. Un suivi en retard apparaît dans le registre des exceptions.

**Huit mécanismes universels** (exigence d'architecture du porteur, 22/12/2026)

Aucun ne dépend de la flotte ou de la maintenance. Un nouveau domaine (finance, ressources humaines, production) s'y branche sans refaire l'architecture. Chacun est livré quand le premier domaine en a besoin, avec cette exigence dès sa première version.

| Mécanisme | Ce qui existe | Mission qui l'apporte |
|---|---|---|
| **Registre des indicateurs** | Des calculs versionnés (`packages/calculation-engine`) ; aucun registre | 3.37 |
| **Preuves** | Lignes d'import gardées avec leur fichier (1.6) ; preuves figées d'un dossier (2.5) | 3.37 pour le panneau commun, 3.36 pour les pièces jointes |
| **Règles** | Rien d'automatique | 3.25 ; règles de chaque domaine ensuite |
| **Corrélation** | Rien | 3.25 : rapprochement écrit et affiché (même contrat, site ou équipement, même période). 3.23 : règles croisées |
| **Dossiers** | Dossier sur un équipement ou un site, anomalie facultative (2.5) | 3.24 et 3.25 pour les autres origines |
| **Décisions** | Options, motif, décideur séparé, abstention (2.5) | 3.35 pour les plafonds et la solidité |
| **Actions** | L'ordre de travail seulement (2.4) | 3.35 : action de tout domaine ; un ordre de travail en est un cas |
| **Résultats et apprentissage** | Effet attendu et date de revue (2.5) | 3.35 pour le résultat, 3.38 pour l'apprentissage |

**Comment on le vérifie, à chaque livraison d'un mécanisme :**

- un essai le fait marcher sur un enregistrement qui n'est pas un équipement, par exemple un contrat ;
- aucun équipement, anomalie ou ordre de travail n'est obligatoire dans ses tables ;
- le contrôle des frontières refuse qu'il importe le code d'un module métier ;
- aucun mot de la flotte dans ses noms de tables et de champs, sauf dans les liens facultatifs vers un module.

**Deux choix à confirmer**

- **Corrélation** : par règles écrites seulement. Une corrélation statistique demande beaucoup d'historique et peut inventer des liens ; elle vient après la mise en service.
- **Apprentissage** : le produit montre quelles règles avaient raison et propose un changement. Une personne l'approuve, comme nouvelle version. Aucun seuil ne change seul (§13.3, §13.6).

**Deux confiances, jamais mélangées**

- **Fiabilité de la preuve** : haute, moyenne ou basse, selon le §7.5. Elle qualifie les données et plafonne ce qui peut être proposé.
- **Solidité de la décision** : faible, moyenne ou forte, choisie et motivée par la personne qui soumet le dossier. Elle ne dépasse pas la fiabilité de la preuve ; « forte » demande donc une preuve « haute », que la 2.5 n'offre pas encore. Aucun pourcentage, aucun calcul automatique. Un dossier antérieur à la 3.35 affiche « non renseignée ». Niveaux à confirmer par Akram.

**Une cause est une hypothèse** tant qu'une preuve directe ne l'étaie pas. Une règle ne dépasse jamais « possible » (ARB-53).

**« Traçable », pas « opposable ».** Le PDF prouve ce qui était dans NextTransit à cette date. Sa valeur devant un juge ou une administration demande l'avis d'un juriste.

**Hors du MVP** : créateur libre de tableaux de bord, connecteur Power BI, ressources humaines. Le produit garde ses contrats d'API et ses exports ; ouvrir l'API à un outil extérieur demande d'abord un contrôle de sécurité.

### Domaines réservés

| Agent | Domaine réservé | Contenu |
|---|---|---|
| **A. Actifs** | `modules/assets` et ses écrans | Registre, import complet, documents, compteurs, transferts, conducteurs affectés, dépenses par équipement, gasoil, pneus et chenilles |
| **B. Maintenance** | `modules/maintenance` et ses écrans | Plans, échéances, système touché, inspections mesurées, remplacement de pièce, récidive, garanties ; table et écran des jours d'arrêt |
| **C. Décision** | Moteurs de règles et de calcul, indicateurs, salle de contrôle | Six règles CAE, règles du catalogue et règles croisées, alertes, indicateurs, rapports, calcul des jours d'arrêt, prix de l'attente, données qui manquent, passeport |
| **D. Terrain et interface** | `packages/ui`, saisie mobile, synchronisation | Nouveau logo « NextTransit » à faire approuver, couleurs et polices Cadran, arabe de droite à gauche, hors ligne, application du chauffeur |
| **E. Console de la plateforme** | Écrans et routes de l'administrateur du SaaS | Création et suspension des clients, abonnements, choix de la source télématique, supervision |
| **F. Opérations** | `modules/operations` et ses écrans | Missions, tournées et rotations ; carte, positions et distances |
| **G. Gestion** | `modules/inventory` (achats, stocks), `modules/management-control` (marge, budget, trésorerie) ; module des factures clients et des obligations à nommer avec Redha | Factures et retards de paiement, marge observée, achats, stocks, budget, trésorerie, obligations |
| **Contrôleur** | N'écrit aucun code de module | Relit, cherche à casser l'isolation et les calculs, accepte ou refuse |

Pas plus de quatre agents écrivent en même temps. Les définitions des agents sont dans `.claude/agents/`, celles de E, F et G comprises (`console.md`, `operations.md`, `gestion.md`). Le propriétaire de la table des dépenses (Actifs, proposé) est à confirmer par Redha.

### Ce qui nous distingue passe devant

Comparaison du 23/12/2026, avec les pages lues et ce qui n'a pas pu être vérifié : [Pourquoi un client nous choisirait](https://claude.ai/artifact/TRY6nFYsbFsM9vfWg4fE6h).

Parc, entretiens, dépenses, stock et coût par chantier existent déjà, y compris chez des éditeurs algériens. Aucune de nos fonctions n'est unique prise seule : l'usure des pneus et le choix entre réparer et remplacer existent à l'étranger. Ce que les pages lues ne montrent pas ensemble, c'est la chaîne complète, sans boîtier : un fait contradictoire signalé avec ses preuves, quatre choix chiffrés dont « reporter » et « ne rien faire », puis le résultat réel comparé à ce qui était prévu. La vague 2 livre cette chaîne ; les suivantes l'enrichissent. Ne pas écrire « seuls en Algérie » : les produits n'ont pas été essayés.

| Promesse | Rang avant le 23/12 | Rang du 23/12 | Rang du 24/12 |
|---|---|---|---|
| « Déclaré à l'arrêt, mais il roule » (3.23, première partie) | 33e | 6e | 6e |
| « Avions-nous raison ? » (3.35) | 10e | 7e | 7e |
| « Réparer, reporter, remplacer ou ne rien faire » (3.13) | 34e | 8e | 8e |
| « Cet entretien arrive à échéance » (3.5) | — | 17e | **10e** |
| « Ce pneu atteindra sa limite entre… et… » (3.10, avec le calcul de la 3.20) | 39e | 11e | 18e |
| « Ce contrat perd de l'argent, voici pourquoi » (3.28) | 8e | 14e | **28e** |

**Ce que coûte l'ordre du 24/12.** Les entretiens, les documents, les pièces jointes, le hors ligne et les six règles CAE avancent de quatre à sept places, la garantie des pièces et les pannes répétées de treize à quatorze. En échange, l'usure des pneus recule de sept places, et les factures, les missions et la marge de quatorze ; les achats, les stocks, le budget, la trésorerie, les obligations et l'application du chauffeur de six ; les distances et la carte de cinq ; l'accueil et la 3.22 de deux. Pour ne pas les faire attendre, la 3.10 peut avancer dès la fin de la 3.6, et la vague 5 en même temps que les vagues 3 et 4, avec l'accord séparé pour plusieurs agents.

**La 3.13 avant la 3.12.** Sa première version n'attend pas les six règles CAE. Elle compare ce que le client saisit (devis, prix de remplacement, valeur de reprise, jours d'arrêt prévus) et ce que le produit sait déjà (coût d'une journée d'arrêt, dépenses passées). Pour un équipement déjà à l'arrêt, reporter coûte ses journées d'arrêt. Pour un équipement qui roule encore, le risque de panne s'affiche « non chiffré » : aucune probabilité n'est inventée. La période d'usure s'y ajoute après la 3.10, les alertes de coût et de panne répétée après la 3.12. Méthode à confirmer par Akram.

**La 3.29 en deux parties.** La première donne l'accueil de chaque rôle avec ce qui existe pour le pilote : alertes, entretiens dus, ordres, actions et revues. Elle répond au critère « une salle de contrôle utilisée par des rôles réels » (§38.5). La seconde ajoute la page de la direction avec l'argent, l'activité et les clients, après la 3.28.

**La 3.23 en deux parties.** Les règles 1, 3, 4 et 5 lisent des données qui existent déjà : immobilisations, compteurs, dépenses, ordres et dossiers. Les règles 2 et 6 attendent les documents (3.7) et les échéances (3.5). La jonction de la règle 1 avec DQ-ODO-01 vient avec la 3.22.

**La carte avant les pneus (28/12/2026).** Les rangs du tableau datent du 24/12 : depuis, la 3.43 et la carte ont changé les places. Le volet « engins » du pilote ne dépend pas de ces trois missions : il lui faut la 3.29 première partie, puis la 3.45. Mais une seule mission avance à la fois : si une entreprise volontaire se présente, la 3.45 et l'étape 4 de ce volet passent devant la carte, avec l'accord du porteur. Depuis le 29/12/2026, les missions 3.46 à 3.49 s'intercalent entre les deux parties de la 3.44 ; ce volet les attend aussi. Si une entreprise se présente, seule la 3.46 précède alors la 3.45, dont les écrans ont besoin du menu ; PROPOSÉ, à confirmer par le porteur ce jour-là. **Le volet « transport et logistique » l'est** : il part après la 3.10.

### Ordre des missions

Ordre en vigueur depuis le 29/12/2026 : 3.44 première partie, 3.46 à 3.49, 3.44 seconde partie, 3.39, 3.45, 3.50, 3.51, 3.10.

Une mission, une branche, un contrôle séparé, une demande de fusion. Les missions d'une même vague peuvent avancer en parallèle si elles n'ont aucun fichier en commun.

| Vague | Mission | Agent | Ce que le client voit | Dépend de |
|---|---|---|---|---|
| **1. Argent et arrêts** | 3.1 Où partent vos jours d'arrêt | Décision | Chaque arrêt découpé : signaler, trier, approuver, attendre la pièce, réparer, vérifier ; coût en dinars de chaque étape | 2.6 ; coût d'une journée d'arrêt saisi par le client |
| | 3.2 Fichier de dépenses | Socle, puis Actifs | Coût par équipement, par km ou par heure, et part de chaque poste ; dépense rattachée aussi, si le client le sait, à un site, un contrat ou un chantier ; à l'import, dépense peut-être saisie deux fois, dépense sur un actif sorti du parc, prix au litre anormal | Import (1.6) |
| | 3.24 Clients, fournisseurs, contrats et chantiers | Socle | Les fiches communes, saisies ou importées ; dépenses et recettes s'y rattachent ; un dossier de décision s'ouvre depuis un contrat ou un chantier | Import (1.6), 2.5 |
| | 3.37 Registre des indicateurs et panneau de preuves | Socle, puis Décision | Une définition par indicateur, versionnée ; un résultat figé quand un rapport ou un dossier s'en sert ; le panneau commun qui ouvre un chiffre sur ses lignes, comptées et écartées | 2.6, 3.2 |
| **2. Le moteur parle, et répond de ses décisions** | 3.25 Moteur d'alertes commun | Décision | Une alerte, un responsable, un délai, une suite, pour tous les domaines ; registre des exceptions ; bouton « Décider » qui ouvre un dossier prérempli ; rapprochement écrit et affiché de plusieurs alertes ; issue de chaque alerte notée à sa fermeture : confirmée, non confirmée ou inconnue | 2.5, 2.6, 3.37 |
| | 3.23 Règles croisées, première partie | Décision | Actif à l'arrêt mais utilisé, aucun plein, réparation sans ordre, dossier sans décideur (règles 1, 3, 4 et 5) | 2.3 à 2.5, 3.2, 3.25 |
| | 3.35 De la décision au résultat | Décision | Action, responsable et délai ; preuve d'exécution (un enregistrement ; un fichier après la 3.36) ; revue à la date dite avec valeur de référence : confirmé, non confirmé ou non mesurable ; leçon écrite ; plafonds de montant ; solidité de la décision ; alertes d'action et de revue en retard | 2.5, 3.25 |
| | 3.13 Le prix de l'attente | Décision | Réparer, reporter, remplacer ou ne rien faire, chacun avec son coût calculé ; à la revue, coût prévu comparé au coût réel | 2.5, 3.1, 3.2, 3.35 ; voir « La 3.13 avant la 3.12 » |
| **3. L'entretien d'abord : la base du pilote** | 3.3 Système touché | Socle, puis Maintenance | Chaque panne nomme son système | 2.5, 2.6 |
| | 3.5 Plans préventifs et échéances | Maintenance | Premier seuil atteint en km, heures ou jours | 3.3 |
| | 3.6 Inspections mesurées | Maintenance | Mesure comparée à la limite du client | 3.3 |
| | 3.36 Pièces jointes et photos | Socle | Facture scannée, contrat signé ou photo joints à un enregistrement et servant de preuve ; position et appareil retirés des photos | ADR-009 (stockage) et antivirus, à choisir avec Redha |
| | 3.7 Registre complet : documents, transferts, conducteurs affectés | Actifs | Échéances d'assurance, de vignette et de contrôle technique ; qui conduit quoi, et où est l'équipement | 3.36 pour les fichiers |
| | 3.4 Gasoil sans boîtier | Actifs | Consommation entre deux pleins complets, plein plus grand que le réservoir, litres à expliquer ; ensuite CUSUM entre pleins, en observation | 3.2 |
| | 3.12 Six règles CAE et indicateurs | Décision | Les six règles et les indicateurs du premier lot, posés sur le moteur d'alertes | 3.2 à 3.7, 3.25 |
| | 3.8 Interface commune, saisie hors ligne et code QR sur l'actif | Terrain | Signaler une panne depuis le téléphone, sans réseau ; aucun doublon, conflit montré, reprise après coupure (voir « Saisie hors ligne ») | Contrats de 2.3 à 3.6 |
| | 3.29 Accueil par rôle, première partie | Décision | Ce que chacun doit traiter dans son périmètre : alertes, entretiens dus, ordres, actions et revues ; chaque chiffre s'ouvre sur ses preuves | 3.1, 3.5, 3.12, 3.25, 3.35, 3.37 |
| **3 bis. La carte, demandée en priorité** | 3.40 Carte des sites et des équipements, sans boîtier | Opérations, avec Socle pour la position des sites | Une carte de l'Algérie hébergée chez nous, en trois langues : chaque équipement sur son site, avec ses alertes et ses arrêts ; un clic ouvre sa fiche ; une personne place les sites à la main | 3.1, 3.7, 3.24, 3.25 ; fond de carte à télécharger |
| | 3.44 Positions GPS | Socle pour la réception, puis Opérations pour l'écran | Dernière position, heure du dernier signal, source et trajet du jour ; sans boîtier, la carte de la 3.40 continue. Essais avec des positions fictives | 3.40 ; compte et jeton Flespi ; image de Traccar |
| | 3.39 Distances par la route (Valhalla) | Opérations | Distance entre deux sites et coût estimé d'un trajet ; commence par un essai mesuré. Les kilomètres à vide et l'écart avec le compteur d'une mission s'y ajoutent avec la 3.26 | 3.2, 3.24, 3.40 ; accord de Redha |
| **Les écrans autour des décisions, après la première partie de la 3.44** | 3.46 Cadre et menu | Terrain | Sept entrées au plus, selon ses droits : Pilotage, Signaux, Décisions, Actions, Résultats, Registre, Données et réglages ; périmètre et période toujours visibles ; cartes sobres ; menu en bas au téléphone | 3.29 première partie |
| | 3.47 Décisions et dossier | Décision, avec Socle pour les contrats | Du signal au résultat sur un seul écran ; les choix côte à côte dès la liste, avec ce qui est réversible ou non ; demander un constat à une personne avant de décider | 2.5, 3.13, 3.35, 3.46 |
| | 3.48 Signaux | Décision | Alertes, exceptions et anomalies à trier dans une seule liste, filtrée par domaine, le détail à côté | 2.3, 3.25, 3.46 |
| | 3.49 Pilotage | Décision | La chaîne en tête, ce qui est à trancher, ce qui a changé depuis hier, ce que les décisions ont donné | 3.29 première partie, 3.35, 3.46 à 3.48 |
| **3 ter. Les rôles, avant le premier client réel** | 3.45 Rôles réglés par le client | Socle, puis Terrain pour les écrans | Inviter une personne et lui donner un rôle ; des rôles proposés pour chaque activité, que le client copie, renomme et règle : voir, saisir, décider, voir les montants | 1.2, 1.3, 3.35 ; voir « Les rôles, réglés par chaque client » |
| **Les écrans autour des décisions, suite** | 3.50 Fiche complète | Actifs, avec Socle pour les sites et les contrats | Équipement, site ou contrat : la question ouverte, les chiffres, une ligne de temps commune | 3.24, 3.40, 3.46, 3.47 |
| | 3.51 Actions, résultats et recherche | Décision, avec Terrain | Une entrée commune pour ce qui est à faire, une pour ce qui a été obtenu, et la recherche rapide (Ctrl K) | 3.35, 3.37, 3.46 à 3.49 |
| **4. Prédire et apprendre de l'atelier** | 3.10 Pneus et chenilles, un par un | Actifs | Marque la moins chère au km ou à l'heure, position qui s'use trop vite, pneu disparu ; profondeur mesurée à l'intérieur, au centre et à l'extérieur, permutations et rechapages enregistrés ; **écran de tendance d'usure du pneu**, avec le calcul de la 3.20 ; chaque période annoncée est gardée pour être comparée au remplacement réel | 3.2, 3.6, calcul 3.20 |
| | 3.43 Budget prévisionnel d'entretien | Gestion | Ce que l'entretien de chaque équipement devrait coûter sur la période choisie, puis ce qu'il a coûté ; ce qui n'est pas chiffré est dit | 3.2, 3.5, 3.37 |
| | 3.9 Remplacement de pièce et garantie | Maintenance | Pièce rachetée alors qu'elle était sous garantie | 3.2, 3.6 |
| | 3.20 Tendance d'usure, suite | Décision | La même tendance pour les plaquettes et la batterie ; l'écran des pneus est livré avec la 3.10 | 3.6, 3.9, 3.10 |
| | 3.11 La réparation qui n'a pas tenu | Maintenance | Même système en panne sous 30 jours : cause, pièce, fournisseur (M-09, CAE-03) | 3.3, 3.9 |
| | 3.21 Appoints anormaux | Décision | Huile, liquide de refroidissement ou huile hydraulique ajoutés plus souvent qu'avant sur le même équipement | 3.2, 3.5 |
| | 3.22 Règles du catalogue déjà prévues | Décision | Onze règles de la première version, chacune avec un responsable et un délai : freins, pneus, gasoil, ordre trop long, décision en retard | 2.5, 3.2, 3.4, 3.6, 3.12 |
| | 3.23 Règles croisées, seconde partie | Décision | Utilisé avec un document expiré, deux entretiens en un seul arrêt (règles 2 et 6) | 3.5, 3.7, 3.12, 3.22 |
| | 3.38 Ce que les résultats nous apprennent | Décision | Par règle : alertes confirmées, fausses alertes, pannes manquées et issues inconnues ; usure annoncée comparée à l'usure constatée ; changement de seuil proposé, approuvé par une autre personne, gardé comme nouvelle version | 3.3, 3.10, 3.25, 3.35 |
| **5. Le contrat expliqué** | 3.27 Factures clients et retards de paiement | Gestion | Recettes, créances et retards par client et par contrat | 3.24, 3.25 |
| | 3.26 Missions, tournées et rotations | Opérations | Prévu et réel, motif de retard saisi, part à vide, travail fait mais non facturé | 3.24, 3.25, 3.27 |
| | 3.28 Marge observée par contrat ou chantier | Gestion | Recettes moins dépenses rattachées ; dépenses non rattachées affichées à part ; arrêts des équipements affectés à ses missions ; dossier ouvert depuis le contrat, avec des options chiffrées par le client et prérempli avec la marge et ses preuves | 2.5, 3.1, 3.2, 3.24, 3.26, 3.27 |
| | 3.29 Page de la direction, seconde partie | Décision | Les arbitrages en attente, puis argent, activité, équipements et clients | 3.29 première partie, 3.26 à 3.28 |
| | 3.41 Application du chauffeur | Terrain, avec Socle pour les comptes | Installée sur le téléphone, en trois langues : son véhicule, puis compteur, panne, plein, contrôle avant départ et mission, saisis même sans réseau ; ses envois en attente, reçus ou refusés | 3.7, 3.8 ; chaque bouton attend sa mission : 3.4, 3.6, 3.26, 3.36 pour les photos |
| **6. Acheter, stocker, prévoir** | 3.30 Achats et fournisseurs | Gestion | Commandes, réceptions et factures fournisseurs importées, avec leur échéance ; prix qui monte, livraison en retard, facture sans réception ; part de chaque fournisseur | 3.2, 3.24, 3.25 |
| | 3.31 Stocks | Gestion | Rupture probable avec une fourchette, article qui dort, sortie sans ordre de travail | 3.25, 3.30 |
| | 3.32 Budget et engagements | Gestion | Budget, dépensé et engagé, par poste et par mois | 3.2, 3.25, 3.30 ; 3.43 facultative |
| | 3.33 Trésorerie prévue | Gestion | Encaissements et paiements attendus, par semaine, avec une fourchette : factures, et charges fixes saisies par le client (salaires en montant global, loyers, crédits, impôts). Une charge fixe non renseignée est signalée, car la prévision serait trop favorable | 3.27, 3.30 |
| | 3.34 Obligations de l'entreprise | Gestion | Assurances, licences, cautions, déclarations et contrats qui expirent : échéance, responsable et preuve ; aucun montant calculé | 3.24, 3.25, 3.36 |
| **7. Aller plus loin** | 3.14 Ce que vous ne voyez pas encore | Décision | La prochaine donnée à saisir pour répondre à une question | 3.12 |
| | 3.15 État de santé par système | Maintenance | Critique, à surveiller, contrôlé sans anomalie ou inconnu ; aucun score | 3.5, 3.6, 3.9 |
| | 3.16 Passeport de l'équipement | Décision | Historique vérifiable par code QR, à montrer à un acheteur ou à un donneur d'ordre | 3.9 ; contrôle de sécurité de l'accès externe |
| | 3.17 Gasoil par conducteur | Actifs | Litres et consommation par conducteur | 3.4, 3.7, conditions ci-dessous |
| | 3.42 Application publiée pour Android | Terrain | La même application, trouvée et mise à jour par le Play Store | 3.41 ; adresse Internet définitive du produit ; compte Google au nom de l'entreprise, accord séparé |
| **Hors vague** | 3.18 Console de la plateforme | Console | Gestion des clients et des abonnements | Socle |
| | 3.19 Rapport mensuel, export Excel et dossier PDF | Décision | Indicateurs, exceptions, décisions, actions et résultats du mois, en trois langues, relus et approuvés avant envoi (§16.8) ; dossier de décision en PDF traçable | 3.25, 3.29, 3.35, 3.37 ; complété après la 3.12 ; outils PDF et Excel à choisir avec Redha |

**Démonstrations possibles**, avec des données fictives marquées comme telles. Aucune date n'est promise.

- **Fin de la vague 1** : équipements, arrêts, dépenses et contrats, chaque chiffre ouvert sur ses lignes.
- **Fin de la vague 2, première démonstration qui nous distingue** : un camion déclaré à l'arrêt a pris du gasoil ; l'alerte montre les deux preuves ; « Décider » ouvre un dossier avec quatre choix chiffrés ; un dossier plus ancien montre le coût prévu à côté du coût réel. Le même dossier, de la décision au résultat, s'ouvre aussi depuis un contrat, avec des coûts saisis par le client.
- **Fin de la vague 3** : l'entretien complet, d'une échéance ou d'une panne signalée sans réseau jusqu'à la remise en service signée. **La version pilote « engins » est prête**, une fois faites les 3.46 à 3.49, la 3.45, l'étape 4 pour ce secteur, l'étape 5 et les formalités ANPDP.
- **Vague 3 bis** : après la 3.40, le parc sur la carte de l'Algérie, sans boîtier. Après la 3.44, un véhicule fictif se déplace sur cette carte.
- **Après la 3.49** : le directeur arrive sur ce qu'il doit trancher, ouvre un dossier, compare les choix, décide, puis voit ce que ses décisions passées ont donné. Le même parcours s'ouvre depuis un contrat.
- **Vague 3 ter** : l'administrateur part du modèle « chef de chantier », lui retire les montants, invite une personne ; elle ne voit que son chantier.
- **Vague 4** : après la 3.10, l'usure d'un pneu mesurée à la main et la période où il atteindrait la limite du client. **La version pilote « transport et logistique » est prête**, aux mêmes conditions. Ensuite, le budget prévisionnel d'entretien, les pièces sous garantie, les pannes qui reviennent et ce que les alertes valaient.
- **Fin de la vague 5, démonstration complète** : « pourquoi ce contrat perd de l'argent ». Un seul dossier réunit recettes, factures en retard, dépenses, retours à vide et arrêts, puis place côte à côte renégocier, réorganiser, remplacer l'équipement ou ne rien faire. Le coût de l'équipement vient de la 3.13, les autres sont saisis par le client. En BTPH, le contrat devient un chantier.

La vague 5 n'écrit pas dans les mêmes modules que les vagues 3 et 4 et n'en dépend pas, sauf la première partie de la 3.29 et l'application du chauffeur (3.41) : elle peut avancer en parallèle, avec l'accord séparé pour plusieurs agents. La 3.41 remonte avant le pilote si les conducteurs du client saisissent eux-mêmes ; sinon la saisie par l'atelier et le responsable de parc suffit (3.8).

**À retirer d'abord si le délai se tend** : 3.42, puis 3.39, puis 3.15, 3.16 et 3.14, puis 3.21. Parmi les règles croisées : aucun plein enregistré, deux entretiens en un seul arrêt, prix au litre.

Le calcul de la 3.20 ne lit ni la base ni les écrans : il peut être écrit et testé à part, avant les missions qui lui fournissent des mesures.

### Les postes de dépense

Un seul fichier suffit pour commencer : date, équipement ou site, contrat ou chantier s'il est connu, poste, montant et devise, quantité, compteur, fournisseur. Pour le gasoil s'ajoutent les litres et la mention « plein complet ».

| Poste | Avec le fichier de dépenses (3.2) | Suivi plus fin |
|---|---|---|
| Gasoil | Montant par km ou par heure | 3.4, puis 3.17 |
| Pneus, trains de chenilles | Montant par km ou par heure | 3.10 |
| Pièces, ateliers extérieurs | Montant par équipement | 3.9 et 3.11 |
| Huile et appoints | Montant et litres | 3.21 |
| Assurance, vignette, contrôle technique | Montant | Échéances, 3.7 |
| Accidents, amendes | Montant | Prise en charge par l'assurance, après la mise en service |
| Location d'engins | Montant | Engin loué alors qu'un engin à soi est libre, après la mise en service |
| Équipement qui dort | — | Jours payés sans travail, après la mise en service : demande des relevés réguliers |
| Kilomètres à vide | — | 3.26 (OPS-13), avec le calcul de la 3.39 |
| Salaires | Montant global par site, contrat ou chantier, jamais par personne | — |
| Sous-traitance, loyers, frais généraux | Montant par site, contrat ou chantier | 3.28, 3.32 |

Ce fichier n'est pas une comptabilité : aucune écriture. Le budget (3.32) et le stock (3.31) le lisent sans le modifier.

### Un dossier ouvert depuis un autre domaine

Avec la 2.5, un dossier s'ouvre à l'écran depuis une anomalie seulement, et sans origine confirmée sa fiabilité reste « basse » : on ne peut alors qu'inspecter ou s'abstenir. Chaque domaine qui ouvre un dossier apporte donc trois choses :

- son origine : une colonne facultative et sa clé étrangère, posées avec l'agent Décision ;
- la route et le bouton qui ouvrent le dossier ;
- **ce qui confirme ses enregistrements**, par exemple un contrat signé ou une facture vérifiée par une autre personne. À fixer par Akram dans la fiche de mission.

La 3.24 le fait la première, pour le contrat et le chantier. Sans elle, la démonstration de la vague 5 ne peut pas aller jusqu'à la décision.

### Le budget prévisionnel d'entretien (3.43)

La question du client : « combien l'entretien de cet équipement va-t-il me coûter dans les prochains mois ? » Aujourd'hui, le produit connaît la prochaine échéance de chaque entretien (3.5) et les dépenses (3.2), sans les relier. Le calcul des échéances suivantes, jusqu'à la fin de la période, est à écrire.

**Deux parts, jamais mélangées**

| Part | Calcul | Ce que le client donne |
|---|---|---|
| **Entretiens prévus** | Chaque échéance du plan qui tombe dans la période, multipliée par le coût de cet entretien. Un entretien en retard compte au début de la période et se voit à part | Le coût de chaque entretien, avec sa devise, sa date et son origine : devis, facture ou estimation d'une personne |
| **Autres dépenses d'entretien** | Les réparations, pièces et huiles déjà payées sur une période passée, ramenées au km ou à l'heure, puis appliquées à l'usage prévu | Les postes qui comptent comme entretien, et la période passée à reprendre. Sans ces deux réglages, le passé est montré, pas reconduit |

L'usage prévu est l'usage moyen déjà mesuré (3.5), ou celui que le client saisit s'il connaît son prochain chantier ou contrat. Le résultat se lit par équipement, puis par classe, par site et pour le parc. Chaque montant s'ouvre sur ses échéances et ses dépenses.

**Règles**

- **Aucun coût inventé.** Ni prix de constructeur, ni moyenne du marché, ni hausse des prix ajoutée. Un entretien sans coût est « non chiffré ».
- **L'inconnu reste inconnu.** Le total d'un équipement n'existe que si les deux parts sont connues. Un entretien non chiffré, un dernier entretien ou un usage inconnu, ou un passé pas encore réglé, et le total est « inconnu » ; la partie connue s'affiche avec ce qui manque. Le total du parc dit combien d'équipements sont chiffrés.
- **Rien n'est compté deux fois.** Une dépense passée peut avoir payé un entretien prévu, et rien ne le dit aujourd'hui. Le client la rattache à son ordre de travail, ou dit s'il s'agissait d'un entretien prévu. Tant que ce tri n'est pas fini, les deux parts restent côte à côte, sans total. Une dépense exceptionnelle s'écarte avec un motif.
- **Le risque de panne n'est pas chiffré.** Aucune probabilité, aucune provision. L'écran le dit. Le coût des jours d'arrêt (3.1) reste à part.
- **Une prévision, pas un budget approuvé.** Elle se recalcule. Une personne peut en retenir une version : datée et figée, elle est comparée à ce qui a été dépensé, sans décomposer l'écart (O-11). La 3.32 pourra la proposer pour le poste entretien ; une personne l'approuve alors, et ce budget est un autre enregistrement, que la prévision ne modifie plus.
- **Un montant, pas une fourchette**, avec la mention « estimation, pas encore vérifiée » tant que le seuil du dossier 12, ouvert, n'est pas fixé et atteint.
- Deux devises ne s'additionnent jamais. Les montants demandent le droit de lire les dépenses : l'atelier voit les échéances, pas les coûts.

**Place : deuxième de la vague 4, juste après la 3.10, pendant le pilote ; les vagues 3 bis et 3 ter passent avant.** Tout ce qu'elle attend est déjà fusionné : elle peut remonter si un client la demande avant, avec l'accord du porteur. La mettre plus haut retarderait le départ du pilote ; après la 3.32, elle attendrait les achats, dont elle n'a pas besoin. Les missions suivantes reculent d'une place.

**À confirmer dans la fiche** : par Akram, les postes d'entretien, la reprise du passé au km ou à l'heure et qui retient une version ; par Redha, le module `modules/management-control`, à créer, l'endroit où vit le coût d'un entretien (plans du module Maintenance) et la forme du lien entre une dépense et son ordre de travail (module Actifs ; une dépense enregistrée ne se modifie pas). En attendant, ces choix sont pris par Claude, sur délégation du porteur du 27/12/2026, et se modifient.

### Limites des nouveaux domaines

- **Comptabilité et fiscalité** : aucune écriture, aucun bilan, aucun impôt calculé, aucun avis juridique. Le logiciel du client reste la source légale.
- **Stocks et achats** : lecture et décision. Aucune réservation de pièce, aucune commande envoyée.
- **Opérations** : import, saisie et constat. Une distance par la route peut être calculée (3.39). Aucun calcul de tournée, aucune heure d'arrivée prédite, aucune performance individuelle. Un motif de retard est saisi, jamais déduit.
- **Budget** : comparaison budget, dépensé, engagé (3.32) ; pour l'entretien seulement, une prévision par équipement (3.43). La décomposition des écarts reste au lot V1B, avec sa condition (O-11).
- **Marge observée** : une dépense commune n'est pas répartie. Le montant non rattaché s'affiche à côté de la marge ; sans clé approuvée par le client, aucune marge complète.
- **Trésorerie et rupture** : une fourchette, ou « données insuffisantes ».
- **Personnel** : ni paie, ni dossier d'employé, ni classement.
- **Droits séparés par domaine**, réglés par le client avec la 3.45 : un magasinier ne voit ni la trésorerie ni les marges. Un client ou un fournisseur peut être une personne physique : ses factures sont alors des données personnelles (loi 18-07).

Les règles de chaque domaine se choisissent dans la réserve de `08-regles-du-moteur.md` (règles 22 à 24, 27, 28, 32 et 33). Celles qui n'y sont pas (retour à vide, prix qui monte, livraison en retard, article qui dort, contrat qui expire) s'y ajoutent avec leur mission. Aucune ne se code avant l'accord d'Akram dans la fiche de sa mission.

### Règles propres à ces fonctions

- **Aucune valeur fournie par défaut** : coût d'une journée d'arrêt, limites, durées de garantie et capacités viennent du client. Sans réglage, l'écran dit « en attente de réglage ».
- **Des litres à expliquer ne prouvent pas un vol.** L'écran ouvre une vérification, il n'accuse personne.
- **Suivi par conducteur** (décision du porteur du 22/12/2026) : livré éteint. Le client l'active avec son récépissé ANPDP, la date d'information des conducteurs et la durée de conservation. Rôles autorisés seulement, lectures journalisées, aucune note globale, « conducteur inconnu » si le véhicule est partagé. Démonstration avec des conducteurs fictifs.
- **Le passeport prouve que l'historique n'a pas changé après la saisie**, pas que la saisie était vraie.
- **Comparer deux marques ou deux fournisseurs** demande assez de cas ; sinon « données insuffisantes ».

### Les rôles, réglés par chaque client (3.45)

Demandée par le porteur le 28/12/2026 : chaque client gère ses rôles à sa façon, à partir de rôles proposés pour son activité.

**Ce qui existe, vérifié dans le code le 28/12/2026.** Neuf rôles, les mêmes pour tous les clients, donnés sur tout le client ou sur un site, avec une date de fin si besoin. Le serveur contrôle 45 droits, un par un. **Aucun écran** ne permet d'inviter une personne, de lui donner un rôle ou de le retirer : seules les routes du serveur existent. Un premier client en a besoin, même sans rôle à lui.

**Ce que le client voit**

| Écran | Contenu |
|---|---|
| **Personnes** | Inviter, donner un rôle sur un site ou sur tout le client, avec une date de fin si besoin, suspendre, retirer ; voir ce que chaque personne peut faire, et par quel rôle |
| **Rôles** | Partir d'un modèle ou d'un de ses rôles, le renommer, cocher ses droits, le retirer |
| **Droits d'un rôle** | Une ligne par domaine, quatre colonnes : voir, saisir, décider, voir les montants. Les droits plus fins, comme remettre en service ou confirmer un contrat, s'ouvrent dans le détail. Un droit dont l'écran n'existe pas encore n'est pas proposé. « Voir les montants » demande de séparer des droits aujourd'hui réunis : qui lit un contrat ou un dossier en lit aussi les montants |
| **Avant d'enregistrer** | Combien de personnes sont touchées, ce qu'elles gagnent et ce qu'elles perdent |

**Modèles proposés**, PROPOSÉS à Akram dans la fiche. Un modèle est une liste de droits, rangée comme une donnée ; aucun code ne dépend du secteur. Une entreprise qui a plusieurs activités prend des modèles de chacune ; une personne qui porte deux rôles cumule leurs droits.

| Activité | Rôles proposés |
|---|---|
| **Toutes** | Administrateur, direction, direction financière, contrôleur de gestion, responsable de parc, chef d'atelier, technicien, auditeur en lecture |
| **Transport** | Responsable d'exploitation, chauffeur |
| **Logistique** | Responsable de site, cariste |
| **BTPH** | Chef de chantier, conducteur d'engins |
| **Distribution** | Responsable des livraisons, chauffeur-livreur |

La distribution a ses modèles de rôles, pas un quatrième pack sectoriel : les packs restent transport, logistique et BTPH. Magasinier et acheteur arrivent avec les achats et les stocks (3.30, 3.31).

**Garde-fous**, tenus par le serveur et la base, pas seulement par l'écran

- **Chacun chez soi.** Les rôles d'un client sont isolés comme ses autres données. Aucun droit n'ouvre un autre client ni la console de la plateforme.
- **Toujours un administrateur.** Le rôle administrateur ne se modifie pas et garde tous les droits ; le dernier administrateur ne peut pas être retiré.
- **Personne ne donne plus que ce qu'il a**, ni un rôle dont le plafond dépasse le sien, ni ne modifie un rôle qu'il porte. Créer ou modifier un rôle demande un droit sur tout le client, et tous les droits du rôle, avant et après : un administrateur limité à un site n'y touche pas.
- **Aucune case ne supprime une double signature** : celui qui répare ne signe pas la remise en service, celui qui prépare un dossier ne le décide pas. L'exception d'une petite entreprise reste celle d'aujourd'hui : motivée et visible en audit.
- **Aucune case ne remplace une formalité.** Affectation d'une personne, gasoil par conducteur et positions GPS restent éteints sans ce que la loi 18-07 demande.
- **Un droit d'administration demande le second facteur**, quel que soit le nom du rôle : organisation, membres, attribution des rôles, réglages, accès du support, comme aujourd'hui, et la gestion des rôles.
- **Montant maximum.** Il reste celui des plafonds déjà livrés (3.35) : un par rôle, tous domaines confondus, montré à côté du droit de décider. Si le client a fixé des plafonds, un rôle qui n'a pas encore le sien n'engage aucune dépense. Il reste toujours un rôle sans plafond, porté par une personne active, sinon un coût non estimé ne pourrait plus être décidé.
- **Tout est au journal** : qui, quand, avant, après. Un droit retiré cesse dès la requête suivante. Un rôle encore porté par quelqu'un, ou promis par une invitation, ne se retire pas ; un rôle retiré reste lisible dans l'historique.
- **Un modèle qui change ne modifie pas les rôles d'un client.** Un nouveau droit arrive éteint, sauf pour l'administrateur, qui en est prévenu et choisit. Quand un ancien droit est divisé en deux, chacun garde les deux moitiés : personne ne perd une fonction.

**En deux demandes de fusion.** 1. Le serveur : rôles rangés par client, et reprise de l'existant ; personne ne gagne ni ne perd un droit, comparé avant et après. 2. Les écrans et les modèles, en trois langues. Le nom d'un rôle créé par le client reste dans la langue où il l'a écrit.

**Place : après la carte, avant le premier client réel.** Le volet « engins » du pilote l'attend donc aussi. Si une entreprise volontaire se présente plus tôt, la 3.45 passe devant la carte, avec l'accord du porteur. La 3.10 et les missions suivantes reculent d'une place. **Depuis le 29/12/2026**, elle vient aussi après les 3.46 à 3.49, et ses écrans entrent directement dans le nouveau menu. Dès maintenant, un écran nouveau se règle sur les droits de la personne, jamais sur le nom de son rôle : l'accueil (3.29) le premier.

**Exclus** : droits donnés à une personne hors de tout rôle, droit champ par champ, droit selon l'heure, plafond par domaine, connexion unique de l'entreprise.

**À confirmer dans la fiche** : par Akram, les modèles, leurs droits et leurs noms en trois langues ; par Redha, les tables, la reprise des rôles existants, des invitations et des plafonds, y compris pour les dossiers déjà ouverts, le cas d'une personne qui relève le plafond de son propre rôle (possible aujourd'hui pour la direction), et le droit de déplacer un site, qui change qui a des droits dessus (`docs/security/matrice-isolation.md`, « Limites connues »). En attendant, ces choix sont pris par Claude, sur délégation du porteur du 27/12/2026, et se modifient.

### Des écrans organisés autour des décisions (3.46 à 3.51)

Demandé par le porteur le 29/12/2026 : une interface centrée sur les situations à décider, pas un menu classique. Maquettes cliquables, données fictives : [les écrans](https://claude.ai/artifact/3CKfQPEL5b3xAB3MgxfAc8). Comparaison avec l'existant : [l'analyse](https://claude.ai/artifact/427DyrsN1y4cU3tH8KN5Me).

**Ce qui change et ce qui ne change pas.** Le moteur ne change pas : alertes, dossiers, choix chiffrés, plafonds, actions, revue et indicateurs existent. Ces missions refont le cadre et la présentation, avec trois ajouts qui demandent un contrat : dire si un choix est réversible, demander un constat à une personne, et lister ce qui a changé depuis la veille.

**Où va chaque page du menu actuel.** Aucune page n'est supprimée ; son adresse reste valable.

| Entrée | Pages d'aujourd'hui |
|---|---|
| **Pilotage** | Accueil |
| **Signaux** | Alertes, exceptions, et l'onglet des anomalies à trier, aujourd'hui dans « Ordres de travail » |
| **Décisions** | Dossiers de décision, plafonds |
| **Actions** | Ordres de travail, entretiens dus, inspections, saisie terrain, suivi des actions |
| **Résultats** | Indicateurs, disponibilité, jours d'arrêt, dépenses, carburant, résultats des décisions |
| **Registre** | Parc, carte, contrats, clients et fournisseurs, affectations, documents |
| **Données et réglages** | Import, réglages du parc, règles, postes de dépense, coût d'une journée d'arrêt, plans d'entretien, points de mesure, genres de documents, étiquettes QR ; ensuite les rôles (3.45) |

« Mon compte » s'ouvre par le nom de la personne. Les domaines (équipements, entretien, carburant, contrats, puis achats, stocks, trésorerie) sont des filtres communs, pas des menus : un domaine nouveau n'ajoute pas d'entrée.

**Règles**

- **Le menu suit les droits**, jamais le nom du rôle. Une entrée vide n'apparaît pas ; aucun lien ne mène à un refus.
- **Aucune confiance en pourcentage.** L'écran dit pourquoi une donnée est fiable et ce qui manque. « Traçable », jamais « opposable », tant qu'un juriste ne l'a pas confirmé.
- **Cartes sobres.** Cartes blanches, petite icône à la couleur du sujet. Ce choix du porteur remplace les bandeaux vifs du 23/12/2026, sur tous les écrans, avec la 3.46 : l'urgence, avec son mot et son icône, ressort mieux.
- **Pages courtes, trois langues, 390 pixels** : rien ne change à ces règles. Police conservée : IBM Plex Sans, qui couvre l'arabe.
- **Un atelier ne voit aucun montant** auquel il n'a pas droit, ni dans un signal, ni dans un dossier, ni par la recherche.

**Place.** Après la première partie de la 3.44 (demande 69), dont la 3.46 ne dépend pas techniquement ; elles se suivent pour ne pas écrire dans les mêmes fichiers. Dans l'ordre : 3.46, 3.47, 3.48, 3.49. Puis 3.44 seconde partie et 3.39, puis 3.45, puis 3.50 et 3.51, puis 3.10. Coût accepté : la suite de la carte et les rôles attendent quatre missions, l'usure des pneus en attend six ; en échange, les écrans suivants naissent dans le nouveau cadre au lieu d'être repris.

**Reportés, sans mission** : assistant IA, graphe de corrélation, liaison avec les ERP, mode sombre, vue Kanban. L'écart entre budget et réel attend la 3.32 ; l'apprentissage par règle reste la 3.38.

**À confirmer dans les fiches** : par Akram, la page de chaque entrée, les mots des écrans et de l'arabe, et ce qui compte comme « a changé depuis hier » ; par Redha, les trois ajouts aux contrats. En attendant, ces choix sont pris par Claude, sur délégation du porteur du 27/12/2026, et se modifient.

### Cartes, positions et distances

**La carte des sites et des équipements (3.40)**

- **Pourquoi elle peut partir maintenant.** Le plan la faisait attendre la 3.39, donc la 3.26 et les factures (3.27). Elle n'en a pas besoin : le site de chaque équipement, ses arrêts et ses alertes existent déjà. Il lui manque deux choses : la position des sites et le fond de carte. Les missions s'y afficheront avec la 3.26.
- **Position d'un site** : facultative, posée ou corrigée à la main sur la carte, avec auteur et date. Table commune, donc écrite par Socle ; choix pris par Claude sur délégation du porteur du 27/12/2026, modifiable par Redha.
- **La carte dit « sur le site », jamais « ici ».** Sans boîtier, l'équipement est montré sur son site enregistré. Un site sans position reste dans une liste « à placer », avec ses équipements ; il n'est ni caché, ni placé au hasard.
- Un équipement en transfert s'affiche « en transfert vers… », pas « sur le site ».
- Chacun ne voit que son périmètre. L'atelier ne voit aucun montant.
- **Fond de carte** : un extrait de l'Algérie du fond [Protomaps](https://docs.protomaps.com/basemaps/downloads), tiré d'OpenStreetMap, dans un seul fichier sur notre serveur. Le navigateur n'appelle aucun service extérieur, polices comprises. Tracé des frontières et noms arabes relus par le porteur avant toute démonstration.

**Les positions GPS (3.44)**, en deux demandes de fusion

1. **Réception et essai par Flespi.** Boîte de réception commune, rattachement d'un boîtier à un équipement, quarantaine d'un boîtier inconnu, puis affichage. Les positions fictives viennent de [TrackBox](https://flespi.com/blog/trackbox-gps-tracking-device-emulator), l'émulateur gratuit de Flespi. **La plateforme va chercher les positions chez Flespi** : aucun accès de plus n'est ouvert sur le serveur.
2. **Traccar, source principale**, sur notre serveur, avec sa propre base ; rattrapage des trous ; Flespi en secours. Essais avec des trames fictives envoyées par nos tests.

- **À l'écran** : dernière position, heure du dernier signal, source, trajet du jour. Un signal ancien montre son âge. Aucune position reçue : l'équipement reste montré sur son site. Voir les positions demande un droit à part, et chaque lecture est inscrite au carnet de la loi 18-07.
- **Modes de Flespi (§10.9)** : éteint au départ. En mode essai, les positions portent la marque « essai », dans un client de démonstration ; elles ne changent ni alerte, ni indicateur, ni compteur. L'administrateur du SaaS choisit le mode ; en attendant la console (3.18), par une commande sur le serveur, inscrite au journal avec auteur, date, motif et ancienne valeur.
- **Offre gratuite de Flespi** ([limites](https://flespi.com/en/docs/restrictions), lues le 28/12/2026) : deux appareils, donc deux véhicules fictifs au plus ; compte supprimé après 60 jours sans activité.
- **Jeton Flespi** : à droits limités, lecture seule des messages, distinct de celui que TrackBox utilise. Il se saisit sur le serveur, jamais dans le dépôt, ni dans une conversation. Les essais automatiques n'en ont pas besoin.
- **Acceptée quand** les essais du Gate G4 et S-21 passent : doublon, désordre, trou, boîtier inconnu, deux clients isolés, retour de Flespi à Traccar sans doublon. **Boîtier déplacé** : posé sur un autre véhicule, il garde deux périodes datées ; une position mesurée avant le changement et reçue après va à l'ancien véhicule.
- **Exclus** : zones et alertes d'entrée ou de sortie, vitesse, suivi, note ou classement des conducteurs. La vitesse n'est jamais affichée ni reprise dans nos positions ; le contenu brut reçu, qui peut la contenir, s'efface après 30 jours (§37.1), et la base de Traccar suit la même règle.

**Loi 18-07 : les positions restent éteintes pour un vrai client.** Une position dit où se trouve la personne qui conduit. Pour les allumer, il faut le récépissé ANPDP, l'information des conducteurs et la durée de conservation (90 jours proposés, §37.1) ; pour Flespi, service tiers dont le lieu d'hébergement reste à établir, aussi l'analyse de transfert (O-34). **Le verrou** se construit avec la 3.44 : le serveur refuse toute position tant que ces éléments ne sont pas enregistrés, et seul l'administrateur du SaaS l'ouvre, client par client. Tout client est réel par défaut ; seul un client déclaré fictif reçoit des positions d'essai. Choix de Claude sur délégation, à revoir par Redha. La carte de la 3.40, elle, ne montre aucune position de personne.

**Les distances (3.39)**

Demandées par le porteur le 23/12/2026. Étude, sources et essai : [Valhalla dans NextTransit](https://claude.ai/artifact/WQfXSPGdbJ7XW6aGKSsLcr).

- **Valhalla calcule** les distances ; **MapLibre affiche** la carte. Les deux tournent sur notre serveur, avec les données OpenStreetMap de l'Algérie. Aucune position ne part chez un tiers, et le serveur public de Valhalla ne reçoit aucune donnée de client.
- **L'essai passe avant le code** : mémoire, disque et temps mesurés dans le cloud ; vingt trajets connus comparés, pistes et chantiers compris ; carte lisible en arabe. S'il échoue, les distances restent saisies.
- **La source reste visible** : distance saisie, calculée ou mesurée. Une distance calculée ne remplace jamais un compteur. Version du moteur, date de la carte et type de véhicule sont gardés avec elle.
- **Lieu sans position ou loin de toute route connue** : « non calculable », jamais zéro.
- **Aucun itinéraire « autorisé aux poids lourds »** : les limites de poids et de hauteur manquent presque partout en Algérie dans OpenStreetMap.
- **Un écart avec le compteur est à expliquer**, il n'accuse personne. Sa limite est réglée par le client.
- Valhalla n'est pas ouvert sur Internet, ne reçoit aucun nom de client ou de conducteur, et ne garde aucune position dans ses journaux. S'il s'arrête, les missions continuent.
- **Sans la 3.26**, la 3.39 compare un trajet entre deux sites ; le calcul propre à une mission attend la 3.26.
- La mention « © OpenStreetMap », avec son lien, s'affiche sur chaque carte et dans chaque rapport qui en montre une.

### Saisie hors ligne

Point retenu par le porteur le 23/12/2026. Ces règles précisent le §9.6 du document maître. La 3.8 les construit, la 3.41 les utilise. Elles suivent O-09, adopté comme HYPOTHÈSE et à confirmer par le premier client.

| Situation | Règle |
|---|---|
| **Même saisie envoyée deux fois** | Le téléphone crée l'identifiant de la saisie. Le serveur le reconnaît et répond « déjà reçue », sans rien créer |
| **Même fait saisi par deux personnes** | Les deux saisies sont gardées et signalées « peut-être en double ». Une personne tranche ; rien n'est fusionné seul |
| **Ajout** : panne, relevé, inspection, photo, plein déclaré | Toujours reçu. Un relevé impossible part en quarantaine, un plein reste « à vérifier » |
| **Changement d'état** : ordre de travail, immobilisation | Le téléphone envoie la version qu'il avait vue. Si elle a changé, les deux versions sont montrées et une personne choisit. Jamais de « dernier écrit gagne » |
| **Décision, signature, approbation, remise en service, mouvement de stock définitif** | Réseau obligatoire |
| **Envoi coupé** | Il reprend là où il s'est arrêté, photos comprises, dans l'ordre des saisies. Une saisie refusée reste visible avec son motif ; elle ne bloque que celles qui en dépendent |
| **Droit retiré ou téléphone perdu** | Le serveur refuse l'envoi. Les données locales sont effacées à la prochaine connexion |

**Essais obligatoires** : double envoi, envois dans le désordre, coupure au milieu d'une photo, application fermée pendant l'envoi, deux téléphones sur le même ordre, horloge fausse, session expirée, droit retiré, serveur qui répond après l'abandon du téléphone. Critère : aucune perte et aucun doublon.

La 3.8 est écrite : `docs/missions/3.8-saisie-hors-ligne.md`. La protection contre les doublons vaut maintenant pour les fichiers importés (1.6) et pour les treize saisies nommées dans cette fiche ; les autres formulaires, qui demandent le réseau, ne l'ont pas encore.

### Application Android du chauffeur

Demandée par le porteur le 23/12/2026 : le chauffeur transmet les données à la main quand c'est nécessaire, faute de boîtier ou quand le boîtier ne répond plus.

**Ce qui existe et ce qui s'ajoute**

| Besoin | Aujourd'hui | Ajout |
|---|---|---|
| Relevé de compteur, en km ou en heures | Oui, dans la fiche de l'actif (2.2) | Un écran court, sans la fiche complète |
| Signaler une panne, immobiliser le véhicule | Oui (2.3) | Le même écran court ; photo après la 3.36 |
| Saisie sans réseau, code QR sur le véhicule | Oui (3.8) | La 3.41 s'appuie dessus |
| Le chauffeur trouve son véhicule | Non : il voit tous les actifs de son site | Le sien d'abord (affectation, 3.7), sinon par le code QR ou la liste du site |
| Plein : litres, montant, plein complet | Le conducteur n'a aucun droit sur les dépenses (3.2) | Plein déclaré, à vérifier par le responsable de parc |
| Contrôle avant départ ; départ, arrivée et motif de retard | Prévus en 3.6 et 3.26, sans écran propre au chauffeur | Un bouton chacun |
| Compte du chauffeur | Une adresse e-mail est obligatoire | Compte ouvert par le responsable et activé par un code QR, sans e-mail |

**Quelle forme**

| Forme | Pour | Contre |
|---|---|---|
| Application web installable (ADR-019) | Un seul code, trois langues et arabe déjà en place, mise à jour immédiate, aucun magasin, marche aussi sur iPhone | Installation depuis le navigateur, peu connue des chauffeurs |
| **Enveloppe Android de cette application** (Trusted Web Activity), recommandée en second temps | Même code, vraie application du Play Store | Compte Google et règles du magasin ; [Chrome ou un navigateur compatible](https://developer.chrome.com/docs/android/trusted-web-activity) reste nécessaire |
| Application native | Position suivie en continu, téléphone éteint ou application fermée ; Bluetooth | Un second produit à écrire, traduire, sécuriser et corriger, pour des formulaires que le web sait faire |

**Recommandation : l'application web installable d'abord (3.41), la même dans une enveloppe Android ensuite (3.42), pas d'application native.** Le seul vrai avantage du natif, la position en continu, revient aux boîtiers et à Traccar. Une enveloppe qui embarque nos écrans (Capacitor) est écartée : elle demanderait une autre façon de se connecter, car la session actuelle est liée à l'adresse du site.

**Sans réseau**

- La première ouverture et la connexion demandent le réseau. Ensuite, les écrans et la liste des véhicules restent sur le téléphone.
- Chaque saisie porte un identifiant créé par le téléphone : un double envoi ne crée pas de doublon. L'heure de saisie et l'heure de réception sont gardées toutes les deux, car l'horloge d'un téléphone peut être fausse.
- L'envoi part au retour du réseau. Android peut le retarder si l'application est fermée : le nombre d'envois en attente reste affiché, et rouvrir l'application les envoie.
- Une session expirée ne supprime rien : les saisies attendent que la même personne se reconnecte. Se déconnecter avec des envois en attente demande une confirmation, car cela les efface (§9.6).
- Le navigateur peut effacer ses données si le téléphone manque de place, [sauf stockage dit « persistant »](https://web.dev/articles/persistent-storage?hl=en), que Chrome accorde ou non. L'application le demande et prévient si elle ne l'obtient pas.
- **La 3.41 commence par un essai** sur au moins trois téléphones courants chez les chauffeurs : mode avion, application fermée de force, téléphone redémarré, mémoire presque pleine, un jour sans réseau. Aucune perte ni doublon (M-11).

**Avec ou sans boîtier**

- Le client choisit les boutons affichés. Aucun n'est obligatoire par défaut.
- La source reste visible : saisie du chauffeur ou mesure du boîtier. Une saisie n'écrase jamais une mesure ; l'écart est montré (O-25).
- Un compteur en baisse ou impossible part en quarantaine, comme aujourd'hui. Le chauffeur voit pourquoi un envoi est refusé.

**Loi 18-07**

- **Aucune position dans cette application** : elle n'en demande pas l'autorisation, et la position cachée dans une photo est retirée. Utiliser le téléphone comme GPS serait une autre décision, avec les conditions du suivi par conducteur.
- Même sans position, une panne ou un plein signé par un chauffeur est une donnée personnelle, avec un profilage possible (D-04, D-05). Avant tout vrai chauffeur : formalité ANPDP du client, information du chauffeur dans sa langue, durée de conservation.
- Aucun classement, aucun calcul du temps de travail. Le chauffeur voit ses propres saisies.
- Pas de notification poussée dans la première version : elle passerait par les serveurs de Google, hors d'Algérie. Les données transmises à Google par une publication sur le Play Store sont à examiner par le juriste avant la 3.42.

**Publier sur Android (3.42), vérifié le 23/12/2026**

- L'[Algérie est acceptée](https://support.google.com/googleplay/android-developer/answer/9306917) pour ouvrir un compte de développeur. L'inscription se paie une fois.
- Un compte d'entreprise [exige un numéro D-U-N-S](https://support.google.com/googleplay/android-developer/answer/13628312) et affiche le nom et l'adresse légale. Un compte personnel récent [exige un essai fermé de 14 jours avec 12 testeurs](https://support.google.com/googleplay/android-developer/answer/14151465?hl=en).
- Envoyer le fichier de l'application sans passer par le Play Store n'évite pas Google : la vérification des développeurs s'étend [à tous les pays à partir de janvier 2027, puis à toutes les sources d'installation](https://developer.android.com/blog/posts/android-developer-verification-2027). La 3.41, installée depuis le navigateur, ne demande pas de compte de développeur.

**À trancher avant la 3.41**

| Question | Proposition | Qui |
|---|---|---|
| Compte sans e-mail | Identifiant donné par le client, activation par code QR valable une fois, code personnel ensuite, blocage à distance d'un téléphone perdu ; aucun droit privilégié | Redha |
| Un plein déclaré compte-t-il tout de suite dans les coûts ? | Non : seulement après accord du responsable de parc ; affiché « à vérifier » en attendant | Akram |
| Panne déclarée sans réseau : quand commence l'arrêt ? Aujourd'hui, à l'envoi | À l'heure où le chauffeur a validé sur son téléphone, avec l'heure de réception à côté ; une grande différence est à vérifier | Akram |
| Quels téléphones et quelles versions d'Android ont les chauffeurs ? | Liste à demander à un premier client | Akram |

**Pour la montrer plus tôt.** Les boutons « Compteur » et « Panne » ne dépendent que des missions 2.2 et 2.3, déjà livrées. La 3.8 et la 3.41 peuvent commencer par eux, avant la démonstration complète, si le porteur le demande.

### Règles du moteur

Le détail des missions 3.22 et 3.23, les doublons du catalogue et la réserve de règles sont dans `08-regles-du-moteur.md`. Trois principes : un fait ne lève qu'une alerte ; une règle dont le seuil n'est pas confirmé reste en observation, sauf les exceptions de sécurité (ARB-57) ; une règle signale un fait à vérifier, jamais une faute.

### Calculs de tendance sans boîtier

Demandés par le porteur le 22/12/2026, à partir d'une recherche sur vingt algorithmes. **Un seul calcul partagé**, dans `packages/calculation-engine`, sert à toutes les pièces mesurées ; aucune pièce n'a son propre moteur.

- **La projection est une fourchette, jamais un seul chiffre**, et n'est jamais appelée « durée de vie restante ». L'erreur de lecture de l'instrument compte dans la fourchette.
- **L'usage compté est celui de la pièce**, pas celui du véhicule : un pneu change de position ou de véhicule. Km ou heures selon l'équipement.
- **Un remplacement ou un rechapage ouvre une nouvelle série.** Une mesure qui remonte sans remplacement enregistré est à vérifier, elle n'entre pas dans le calcul.
- **Trop peu de mesures ou un usage trop court** : « données insuffisantes ». Le nombre minimal est un réglage proposé à Akram.
- La limite vient du client. Sans limite, la vitesse d'usure s'affiche seule.
- Une usure irrégulière propose un contrôle (pression, géométrie, suspension) ; elle ne nomme pas la cause.
- Chaque résultat garde ses mesures, sa formule et sa version. Il propose une vérification et ne crée pas seul un ordre de travail.

| Algorithmes de la recherche | Place dans le plan |
|---|---|
| Consommation de référence, CUSUM du gasoil | 3.4 |
| Suivi des filtres et des courroies | 3.5 (échéances) et 3.6 (contrôle visuel) |
| Pannes et défauts répétés | 3.11 |
| Temps moyen entre pannes, temps moyen de réparation | 3.12 (FL-15 et FL-14, déjà au document maître) |
| Usure des pneus, usure irrégulière, plaquettes, batterie, autre pièce mesurée | 3.20 |
| Appoints d'huile, de liquide de refroidissement, d'huile hydraulique | 3.21 |
| Optimisation des intervalles, analyse de survie, consommation de pièces, corrosion par photos, vibrations | Après la mise en service, avec assez d'historique |
| Page-Hinkley, rupture de tendance | Écartés pour l'instant : même usage que le CUSUM |

Détail des missions 3.3, 3.6, 3.9 et 3.15 (tables, fichiers, essais) : [plan de modification](https://claude.ai/artifact/3PPdwAqnnjaJWtLogreUVv). Il sera repris dans leurs fiches de mission.

### Mesurer les alertes et les prédictions

Point retenu par le porteur le 23/12/2026. Il complète le §14.12 du document maître, qui mesure déjà les fausses alertes mais pas les pannes manquées.

| Mesure | Définition | Mission |
|---|---|---|
| **Précision vérifiée** | Alertes confirmées ÷ (confirmées + non confirmées), par règle. Les issues inconnues sont comptées à part | Issue notée en 3.25, calcul en 3.38 |
| **Pannes manquées** | Pannes confirmées sur un système suivi par une règle active, sans alerte dans le délai fixé avant la panne | 3.38, avec le système touché (3.3) |
| **Usure annoncée, usure constatée** | Part des pièces dont la limite a été atteinte dans la période annoncée | Période gardée en 3.10, calcul en 3.38 |
| **Coût prévu, coût réel** | Écart sur les décisions arrivées à leur revue | 3.13 et 3.35 |

- Le nombre de cas s'affiche toujours à côté du taux. Trop peu de cas : « données insuffisantes ». Le nombre minimal, le délai et le seuil de revue sont des réglages à confirmer par Akram.
- Une panne qu'aucune règle ne pouvait voir, faute de données, est « non mesurable », pas « manquée ».
- **Aucune promesse prédictive** à l'écran, dans un rapport ou en vente tant que la précision vérifiée n'existe pas (§14.12). Les données de démonstration ne comptent jamais.
- Les seuils chiffrés, stocks et trésorerie compris, sont proposés dans `12-seuils-de-validation.md`.
- Une règle sous son seuil part en revue ; une personne décide de la corriger ou de la retirer.

## Étape 4 — Assemblage et trois secteurs

Chaque secteur est testé avec un compte neuf, de l'inscription au pilotage, dans les trois langues. Les différences entre secteurs viennent des packs : classes d'actifs, compteurs, plans, vocabulaire, modèles de rôles et seuils. Les contenus réglementaires non relus par un professionnel restent marqués et sans effet.

Chaque pack propose les postes de dépense, les systèmes et les points de mesure de son secteur. La démonstration suit le même déroulé dans les trois secteurs : import du parc et des contrats, panne signalée en arabe, réparation signée par une autre personne, coût de l'arrêt, dépenses, missions et factures du contrat, décision de la direction.

## Étape 5 — Préparer la mise en service

La liste complète, à cocher avant toute donnée réelle, est dans `13-avant-donnees-reelles.md`. Elle ajoute à cette étape des travaux absents du code au 24/12/2026 : registres et désignations exigés par les lois 18-07 et 25-11, verrou des formalités (S-08), effacement à l'échéance, surveillance et procédure d'incident.

Sauvegarde et restauration chronométrées, test de charge, contrôle de sécurité, guide de démarrage, export des données d'un client. Le choix du serveur et les formalités ANPDP (O-04) doivent être réglés avant toute donnée réelle. Le déploiement demande un accord séparé.

### Avant le premier client réel : trois points vérifiés dans le code

Demandés par le porteur le 28/12/2026, vérifiés le même jour sur `main` à `6d07d81`, en lisant le code, en lançant les essais et en provoquant des pannes sur un serveur local avec les trois clients fictifs. Les points 1 et 2 ne sont **pas** dans l'étape 3 et ne retardent pas la carte. Leurs cases sont dans `13-avant-donnees-reelles.md`.

| Point | Verdict |
|---|---|
| 1. Demandes d'accès, de rectification et d'effacement | **Partiel** : une partie de la rectification existe, le reste est absent |
| 2. Suivi par client : erreurs, charge, stockage | **Absent**, sauf une trace d'erreur en base |
| 3. Critère de fin de l'étape 3 | **Était absent**, écrit le 28/12/2026 : « Quand l'étape 3 est finie » |

**1. Droits des personnes** (loi 18-07, art. 34 à 36)

| Maillon | Verdict | Preuve |
|---|---|---|
| Recevoir une demande liée à un client et à une personne | Absent | Aucune route ni écran ; table `privacy.data_subject_request` prévue au dossier 01, dans aucune migration |
| Accès : rendre à une personne tout ce qui la concerne | Absent | Aucun export, aucune recherche par personne |
| Rectification | Partiel | Fait pour une personne à qui l'on confie un équipement (`correctPerson`, `modules/organization/src/people.ts`) et pour un tiers (`POST /third-parties/:id/details`). Absent pour le nom et l'adresse e-mail d'un utilisateur |
| Effacement ou anonymisation | Absent | L'application n'a le droit de supprimer ni fiche de personne, ni compte, ni membre, ni invitation (`database/isolation.json` ; refus constaté dans la base pour une fiche) |
| Opposition | Absent | Aucune route, aucun réglage par personne. Le client peut seulement interdire de nommer toute personne (`org.person_policy`) |
| Essai : une demande chez A ne touche pas B | Fait pour ces deux rectifications ; aucun pour l'effacement, qui n'existe pas | `tests/isolation/http.test.ts`, « la session d'un autre client n'atteint rien, route par route » |
| Trace : qui, quand, sur quoi, résultat | Partiel | La correction est au journal d'audit, sans le nom (`custody.test.ts`, `contracts.test.ts`), en ajout seul (`journal.test.ts`). Celle d'une personne est aussi inscrite au carnet, lu dans le code mais sans essai. La demande, sa date et son résultat ne sont écrits nulle part, et aucun écran ne lit ces journaux |

À construire : le registre des demandes avec leur échéance, l'extrait d'une personne, la correction d'un compte, l'opposition, l'anonymisation, et l'essai de A vers B pour chacun. Deux points à trancher d'abord :

- **Délai.** L'article 35 donne dix jours pour rectifier ou effacer, sans frais. Sa portée après la loi 25-11 est à confirmer par le juriste.
- **Données qui ne s'effacent pas.** Le journal d'audit copie des lignes entières, et la base y refuse toute modification. Il garde ainsi l'adresse e-mail de chaque invitation, des textes libres qui peuvent citer quelqu'un (description d'une anomalie, motif) et les identifiants fiscaux d'une entreprise. C'est contraire au dossier 04, partie 2, qui veut des données effaçables sans casser l'historique ; la limite est déjà notée dans `docs/security/matrice-isolation.md`. À corriger avant la première donnée réelle : ensuite, ces lignes ne pourront plus être nettoyées. Choix à faire par Redha.

**2. Suivi par client**

| Maillon | Verdict | Preuve |
|---|---|---|
| Client dans les journaux | Absent | La même panne provoquée chez deux clients écrit deux fois la même ligne : `Erreur interne : error 42501`, puis la pile, sans client, route ni numéro de requête. Même chose dans le service de fond : `Règle CAE-01 non vérifiée : error, 42501`. Le client en est retiré exprès (`apps/workers/src/alerts.ts`, `events.ts`). Une requête réussie ou refusée n'écrit rien |
| Requêtes et erreurs comptées par client | Absent | Aucun compteur de requêtes ni d'erreurs, même global ; seulement des limites de tentatives par réseau et par personne (`apps/api/src/limits.ts`). Seule trace par client, en base : `decision.rule_run`, qui dit quelle règle n'a pas été vérifiée. `events.dead_letter` est prête, mais aucun consommateur n'est encore branché |
| Stockage par client | Absent | Aucune requête de taille, même globale. La base étant commune, `pg_total_relation_size` donne la taille d'une table, pas celle d'un client. `evidence.attachment.size_bytes` permettrait déjà la somme des fichiers |
| Client qui ralentit les autres | Absent | Ni seuil ni alerte ; `statement_timeout` vaut 0, une requête peut durer sans fin. Seul plafond par client : 1 Gio de photos en cours d'envoi (`pendingTenantMebibytes`) |

À construire : une ligne de journal structurée avec l'identifiant du client, jamais son nom ; requêtes, erreurs et durée comptées par client ; lignes et fichiers par client, mesurés chaque jour ; une alerte au-delà d'un seuil réglable, à fixer par Redha ; une durée maximale par requête, des limites par client et des files équitables (menace T-27, dossier 03).

### Avant le premier client réel : cinq travaux tirés de l'avis d'un expert

Acceptés par le porteur le 28/12/2026. Ils ne retardent pas la carte et ne comptent pas parmi les missions de l'étape 3. Chacun aura sa fiche, sa branche et ses essais, sauf le menu, devenu la mission 3.46 le 29/12/2026. Tailles estimées comme dans `10-tableau-des-missions.md`.

| Travail | Contenu | Accepté quand | Taille | Valide |
|---|---|---|---|---|
| **Journaux complets** | Au carnet : destinataire, e-mails, et les opérations de l'article 41 bis 3 qui manquent. Un journal de sécurité : connexions, échecs, changements de droits. Un écran pour lire les trois journaux, selon les droits | Chaque lecture ou envoi d'une donnée de personne d'un client est au carnet ; un échec de connexion est au journal de sécurité, qui a une durée de garde et s'efface ; aucune colonne retenue par le choix écrit de Redha n'est plus copiée dans `ops.audit_log`, l'adresse invitée d'abord | M | Redha, juriste |
| **E-mails et événements sans perte** | L'e-mail est écrit dans la même transaction que le changement, puis envoyé et relancé par la file. Une tâche périodique compare ce qui est écrit et ce qui est livré, e-mails et événements, et relance ce qui est resté bloqué | Valkey coupé juste après l'écriture : l'e-mail part au retour, l'événement est livré. Serveur d'e-mails arrêté plus longtemps que les relances : l'envoi reprend, ou l'échec est visible. Un lien secret n'est jamais gardé en clair | P | Redha |
| **Menu** | Les quatre groupes acceptés le 28/12/2026 (Décider, Agir, Analyser, Régler) sont remplacés le 29/12/2026 par les sept entrées de la 3.46. Remplace le menu du §31.6 | Critères de la 3.46 | M, comptée à l'étape 3 | Akram |
| **Import direct d'un fichier Excel** | Le fichier `.xlsx` suit le même chemin que le CSV : original gardé, contrôle, doublons refusés | Mêmes essais que le CSV ; formule, date, feuille multiple, fichier trop gros ou piégé traités | M avec le suivant | Redha (O-44) |
| **Rapport de préparation** | Après l'import : données présentes, absentes ou douteuses, et ce qu'on peut déjà décider ou pas encore. Une donnée absente n'est jamais zéro | Refait à la main sur les trois clients fictifs ; aucun score ni pourcentage inventé | M avec le précédent | Akram |

**Le carnet a un usage fermé.** L'article 41 bis 3 (loi 25-11) le réserve au contrôle de la légalité, au contrôle interne, à la sécurité et aux procédures pénales. Il ne sert donc jamais au suivi par client, ni à la facturation. Lecture à confirmer par le juriste.

**À trancher d'abord** : par Redha, où ranger les envois et les connexions sans client (inscription, récupération, adresse inconnue) et qui les lit ; ce que le journal d'audit ne doit plus copier (plus haut, « Données qui ne s'effacent pas ») et le lecteur de fichiers Excel, `exceljs` étant écarté (`05-dependances.md`). La mission 3.14, après le pilote, garde les questions que chaque donnée absente ouvrirait.

**Après le pilote, avec la 3.18** : coût estimé par client, quotas et tarif (O-14, O-15, O-27). Le tarif attend des coûts mesurés et ne dépend pas du seul nombre de véhicules. Ensuite seulement, rejouer un ancien cas avec les règles du jour, sans toucher à la décision d'origine.

### Avant le premier client réel : un contrôle de sécurité complet

Accepté par le porteur le 28/12/2026 (« bien sûr »). Un seul contrôle, fait par nous sur la version et le serveur du premier client, avec un compte rendu. Il ne compte pas parmi les 45 missions.

| Partie | Contenu | Accepté quand |
|---|---|---|
| **Tentatives d'intrusion, application** | Connexion, session, droits, passage d'un client à l'autre, fichiers piégés, texte injecté, appels directs à l'API. Avec des clients fictifs seulement | Chaque essai est écrit avec son résultat ; aucun défaut critique ou élevé ouvert ; un défaut corrigé a son essai dans `pnpm verify` |
| **Tentatives d'intrusion, serveur** | Ports, accès à distance, relais, certificat, services internes, mises à jour du système | Vu de l'extérieur, seuls 80 et 443 et l'accès d'administration répondent |
| **Bibliothèques et images** | Dépendances et images des services comparées aux failles publiées, puis mises à jour | Aucune faille critique ou élevée connue sans correction ou raison écrite |
| **Mots de passe et clés** | Inventaire de ce qui ouvre le serveur, la base, les fichiers et les sauvegardes ; valeurs d'essai remplacées ; remplacement répété une fois | Aucun secret d'essai sur le serveur réel ; chaque clé a un responsable et une marche à suivre pour la remplacer |
| **Sauvegarde** | Rien de plus : la restauration réelle est décrite ci-dessous, son compte rendu est joint | Restauration réussie |

Ses cases sont les lignes « Contrôle de sécurité complet » et « Restauration réussie » de `13-avant-donnees-reelles.md`. Il ne remplace pas le **test d'intrusion par un tiers indépendant**, payant, prévu avant le deuxième client : celui qui écrit le code ne voit pas toutes ses erreurs. Une tentative d'intrusion ne vise que nos serveurs, avec l'accord écrit de Redha sur la date et la portée.

### Restauration testée avant le premier client

Aucune donnée réelle n'entre avant une restauration réussie. Une sauvegarde jamais restaurée ne compte pas comme une sauvegarde (§33.11).

1. **Répétition**, dès la fin de la vague 3, dans le cloud et avec les clients fictifs : base et fichiers restaurés dans un environnement vide.
2. **Essai réel**, sur le serveur choisi, avant le premier client : même contrôle, chronométré.
3. **Ensuite**, au moins une fois par trimestre.

Chaque essai vérifie le nombre de lignes, un échantillon d'empreintes, les documents joints, l'isolation entre clients et la connexion d'un utilisateur. Le compte rendu donne la durée et les données perdues. Objectifs de départ, HYPOTHÈSE à confirmer par Redha selon le serveur : 15 minutes de données perdues au plus, service prioritaire rétabli en 4 heures.

### Le pilote mesuré

Le contenu livré et les critères proposés sont dans `09-version-pilote.md`. Un vrai client, sa vraie activité, 60 jours, sans boîtier obligatoire (§38.6). C'est la première preuve commerciale. Le pilote suit la mise en service ; il ne retarde pas la démonstration.

**Avant le premier jour**, écrit et accepté par le client (O-24) : le périmètre, le responsable de son côté, la personne qui mesure, la situation de départ et le seuil de réussite. La situation de départ vient de ses propres fichiers. Sans données fiables, la mesure est « non mesurable » ; elle n'est jamais estimée.

| Comparé avant et après | Source |
|---|---|
| Équipements complets et vérifiés dans le registre | §38.6 |
| Entretiens faits à temps, et retards | §38.6 |
| Temps d'arrêt non prévu, et son coût | §38.6, 3.1 |
| Ordres de travail clos avec leurs preuves | §38.6 |
| Part des coûts rattachés à un équipement, un contrat ou un chantier | §38.6, 3.2, 3.24 |
| Temps entre un fait et la décision | 2.5, 3.25 ; ajouté à la liste du §38.6 |
| Coût prévu et coût réel des décisions | 3.13, 3.35 ; ajouté à la liste du §38.6 |

À 60 jours, un bilan court dit ce qui a changé, ce qui n'a pas changé et ce qui n'est pas mesurable. Le client le signe et décide de continuer ou non. Son nom et ses chiffres ne sont publiés qu'avec son accord écrit.

**Conditions** : les neuf points du §29.9, dont le contrat de sous-traitance des données et les formalités ANPDP. Il manque aujourd'hui une entreprise volontaire (O-01) : c'est au porteur de la trouver.

## Après la première mise en service

| Ordre | Travail | Condition |
|---|---|---|
| 1 | Positions GPS chez un vrai client : Traccar, avec Flespi en secours | Construites par la 3.44 ; formalités ANPDP, et O-34 pour Flespi |
| 2 | Trajets GPS replacés sur les routes par Valhalla, kilomètres mesurés, part de piste là où la surface est connue | Traccar ; un point toutes les 1 à 10 secondes ; missions 3.39, 3.40 et 3.44 ; conditions du suivi par conducteur |
| 3 | Conduite : vitesse, freinages, accélérations, ralenti ; baisse brutale du niveau de carburant | Boîtier qui transmet ces mesures, conducteur identifié, conditions du suivi par conducteur |
| 4 | Optimisation des intervalles, analyse de survie, consommation de pièces | Assez de pannes et de remplacements enregistrés |
| 5 | Registre des modèles, puis premiers algorithmes : refroidissement et carburant | Mesures réelles d'un véhicule ; voir le tableau ci-dessous |
| 6 | Batterie, huile, freins, filtre à particules, dans l'ordre des mesures disponibles | Pannes réelles constatées dans les ordres de travail |
| 7 | Durée de vie restante et santé globale | Algorithmes précédents validés |
| 8 | Accès d'un outil extérieur à l'API, par exemple Power BI | Demande d'un client et contrôle de sécurité ; voir la feuille de route |
| 9 | Versions complètes des modules : contrôle de gestion (écarts, prévisions), stocks (réservation, commandes), planification des opérations, tests comptables, audit, fiscalité | Décision séparée pour chacun |

### Les six algorithmes de maintenance intelligente

Ce sont les modèles M1 à M6 du chapitre 17 du document maître. Chacun a une version utile sans boîtier dès l'étape 3, qui prépare aussi ses données. L'algorithme complet attend les mesures indiquées.

| Algorithme | Sans boîtier, à l'étape 3 | Algorithme complet : mesures exigées | Ordre |
|---|---|---|---|
| **Refroidissement** (EWMA, moyenne qui suit une dérive lente) | Anomalie et contrôle à l'inspection (3.3, 3.6) | Température du liquide, régime, charge, température ambiante | 1 |
| **Carburant** (CUSUM, cumul des écarts) | Règles sur les pleins (3.4), puis CUSUM entre deux pleins complets, d'abord en observation | Niveau de cuve étalonné, consommation du moteur | 2 |
| **Batterie** (tension au démarrage) | Test d'atelier comparé à la limite du client, puis tendance (3.6, 3.20) | Tension et courant pendant le démarrage, mesurés très rapidement | Selon les mesures |
| **Huile** (Arrhenius) | Échéance en km, heures ou jours (3.5) | Température d'huile, référence de l'huile, analyses | Selon les mesures |
| **Freins** (Archard) | Épaisseur mesurée, puis tendance d'usure (3.6, 3.9, 3.20) | Masse, freinages, matériaux, épaisseurs mesurées pour calibrer | Selon les mesures |
| **Filtre à particules** (suie et cendres) | Anomalie et panne répétée (3.3, 3.11) | Pression différentielle, températures d'échappement, régénérations | Selon les mesures |

Règles communes :

- Un algorithme tourne d'abord en observation, sans alerte au client. Il devient actif après comparaison avec de vraies pannes, avec l'accord d'Akram et de Redha.
- Sans mesure suffisante, il répond « données insuffisantes » ; sur un équipement non prévu, « hors domaine ».
- Il propose une vérification. Il n'immobilise pas un équipement et n'accuse personne.
- Des données fictives testent le code et la démonstration, jamais la précision.

Examen complet du cahier technique, avec les corrections à y faire : [examen et adaptation](https://claude.ai/artifact/LYWmjuVKCt4ShV4nUAm1n7).

## Feuille de route « après le MVP »

Demandée par le porteur le 23/12/2026, après une analyse de ce qui sépare NextTransit des plateformes internationales. **Rien n'est à coder ici sans nouvel accord**, et aucune ligne ne retarde le MVP.

| Quand | Travail | Ce qui le déclenche |
|---|---|---|
| **Après le pilote, avant le deuxième client** | Test d'intrusion par un tiers indépendant, et correction de ce qu'il trouve | Bilan du pilote ; payant, accord séparé |
| **Après les premiers clients** | API publique documentée, puis un premier connecteur : Sage ou Odoo, ou une carte carburant | Le logiciel réellement utilisé par un client |
| | Connexion unique de l'entreprise (SSO) | Un client qui gère déjà ses comptes ailleurs |
| | Application publiée pour iPhone | Des utilisateurs sur iPhone ; l'application web y marche déjà en principe, à vérifier en 3.41 |
| | Facturation des abonnements dans le produit | Trop de clients pour facturer à la main ; la 3.18 gère déjà les abonnements |
| | Engagements de service écrits (disponibilité, délai de réponse) et page d'état | Plusieurs mois de mesures réelles et une astreinte organisée |
| **Quand un marché le demande** | ISO 27001, puis SOC 2 | Un appel d'offres ou un client qui l'exige |
| | RGPD et hébergement dans un autre pays | Un premier client hors d'Algérie |
| | Cartes, documents et obligations d'un autre pays, conversion entre devises | Le même premier client |
| | Partenaires, revendeurs, place de marché | Des clients qui le demandent et une API stable |

**Ce que nous ne referons pas** : la comptabilité, la paie et les ressources humaines. Un connecteur ou un export suffit.

**Déjà construit**, vérifié dans le dépôt le 23/12/2026 : isolation des clients, rôles et portée, second facteur, journal d'audit, contrôles automatiques sur chaque demande de fusion, trois langues, pays, fuseau et devise choisis à l'inscription. Deux devises ne s'additionnent jamais ; aucune conversion n'existe.

**Avant le premier client, et non après** : le contrat de sous-traitance des données, exigé par la loi 18-07 (article 39, §29.9).

**Ce qui ne dépend pas du code** : trouver l'entreprise pilote, fixer le prix, le budget et qui répond aux clients.

---

# 3. Le contrôle de chaque livraison

1. L'agent écrit le test et le code dans sa branche.
2. La commande unique vérifie les types, les tests, l'isolation, les frontières entre modules, les traductions et l'absence de secret.
3. Un autre agent relit et essaie de mettre la livraison en défaut.
4. Vous recevez un compte rendu court : ce qui marche, la preuve, ce qui reste.
5. Akram accepte les règles métier, Redha la technique et la sécurité. La fusion se fait ensuite.

Pour ne pas vous ralentir, les petites livraisons sont regroupées. Vous relisez un ensemble, pas chaque fichier.

---

# 4. Délai et coût

- **Étape 0 :** quelques heures de travail de ma part, hors téléchargements, avis juridique et vos relectures.
- **Étapes 3 à 5 :** aucune date promise. Une estimation suit la fin de l'étape 2, à partir du temps mesuré. Les révisions du 22/12/2026 et du 23/12/2026 portent l'étape 3 à 42 missions, celles du 28/12/2026 à 45 : ses vagues permettent de montrer le produit avant la fin.
- **Ce qui décidera du délai :** votre temps de relecture, les formalités ANPDP et la relecture en arabe et en anglais. Ajouter des agents n'y change rien.
- **Taille de chaque mission** : petite, moyenne ou grande, dans `10-tableau-des-missions.md`, comparée aux missions déjà écrites. Ce n'est pas une durée.
- **Coût :** aucun logiciel payant n'est prévu. Les agents consomment l'usage de votre abonnement Claude, davantage à l'étape 3.

---

# 5. Risques du plan

| Risque | Réponse |
|---|---|
| Un socle fait trop vite, que tous les modules subissent | Un seul agent et la première tranche avant tout travail en parallèle |
| Deux agents modifient la même chose | Domaines réservés et contrats gelés |
| Du code nombreux que personne ne relit | Contrôleur séparé et pause si les relectures s'accumulent |
| Trois secteurs qui deviennent trois produits | Aucun code propre à un secteur, vérifié au contrôle |
| PostgreSQL 19 trop récent | Essai à l'étape 0 ; repli sur la version 18 |
| L'ancien MVP porte encore le nom « DocteurFlotte » | À dire pendant la démonstration ; l'ancien dépôt n'est pas renommé sans votre demande |
| Trop de fonctions avant la première démonstration | Vagues dans l'ordre ; ce qui nous distingue dès la fin de la vague 2, version pilote à la fin de la vague 3, démonstration complète à la fin de la vague 5 |
| Un client prend le produit pour un logiciel de maintenance, car le pilote porte sur la flotte et l'entretien | Le pilote montre la chaîne entière, du fait contradictoire au résultat, et pas seulement des entretiens ; dossier et décision montrés aussi sur un contrat dès la vague 2 ; vague 5 en parallèle si le porteur l'accorde |
| Le pilote grossit jusqu'à redevenir le MVP complet | Contenu et exclusions écrits dans `09-version-pilote.md` ; un ajout attend un accord écrit |
| Huit domaines qui deviennent huit logiciels | Trois règles au plus par domaine, pièces communes, limites écrites ci-dessus ; un ajout attend un nouvel accord |
| Le client n'a pas de fichier de contrats, de factures ou de missions | Chaque domaine marche seul ; un domaine sans donnée affiche « non renseigné » et n'entre pas dans les calculs |
| Une marge ou une trésorerie prise pour un résultat comptable | Mot « observée » ou « prévue » à l'écran, part non rattachée affichée |
| Dépenses incomplètes prises pour un coût réel | Part renseignée affichée à côté de chaque coût ; aucun total sans cette mention |
| Un client se trompe en réglant ses rôles et ouvre trop, ou bloque son équipe | Modèles prêts à l'emploi, effet montré avant d'enregistrer, rôle administrateur protégé, chaque changement au journal (3.45) |
| Suivi par conducteur activé sans formalité | Fonction éteinte tant que le récépissé et l'information des conducteurs ne sont pas enregistrés ; avis d'un juriste demandé par Akram |
| Saisie perdue sur le téléphone du chauffeur avant l'envoi | Nombre d'envois en attente toujours visible ; essai sur de vrais téléphones avant de généraliser (3.41) |
| Sauvegarde qui ne se restaure pas le jour d'une panne | Restauration réussie et chronométrée avant toute donnée réelle, puis chaque trimestre |
| Prédictions vendues avant d'être vérifiées | Fausses alertes et pannes manquées mesurées ; aucune promesse prédictive avant |
| Aucune entreprise pilote | Le porteur la cherche dès la démonstration de la vague 2, sans attendre la fin du MVP |
| Feuille de route qui grossit le MVP | Chaque ligne attend son déclencheur et un nouvel accord |
| Démonstration prise pour le produit final | Données marquées « démonstration » et aucun client réel sur l'ancien MVP |

---

# 6. Ce que votre accord autorise

| Action | Incluse dans l'accord |
|---|---|
| Créer le dépôt privé `nexttransit-decisional-and-intelligent-plateforme` et y envoyer les documents | Oui |
| Réaliser l'étape 0 | Oui |
| Utiliser un agent d'écriture et un agent de contrôle aux étapes 1 et 2, après signature du cadrage | Oui |
| Envoyer des branches de travail et ouvrir des demandes de fusion dans ce dépôt | Oui |
| Lancer les missions 3.1 à 3.51 une par une, dans l'ordre du 24/12/2026 modifié les 28 et 29/12/2026, une fois cette révision fusionnée | Oui |
| Télécharger dans le cloud le fond de carte (3.40), puis la carte de l'Algérie et l'image de Valhalla pour l'essai de la 3.39 (environ 1,2 Go en tout) | Oui |
| Télécharger dans le cloud l'image de Traccar pour la 3.44 (216 Mo) | Oui |
| Recevoir la position d'un vrai véhicule, ou payer une offre Flespi | **Non : accord séparé, après les formalités** |
| Commencer un travail de la feuille de route « après le MVP », dont le test d'intrusion, ou un pilote avec des données réelles | **Non : accord séparé** |
| Ouvrir un compte de développeur Google, payer son inscription et publier l'application (3.42) | **Non : accord séparé** |
| Télécharger d'autres images lourdes, lancer quatre agents à l'étape 3, fusionner, déployer, supprimer, payer | **Non : accord séparé** |

**Fin du plan de développement.**
