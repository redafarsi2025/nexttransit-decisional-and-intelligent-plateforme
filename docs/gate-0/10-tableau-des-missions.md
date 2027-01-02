# Tableau des 51 missions de l'étape 3

| Champ | Valeur |
|---|---|
| Date | État relevé sur GitHub le 31 décembre 2026 ; missions 3.46 à 3.49 et 3.44 seconde partie fusionnées dans `main` ; missions 3.43 à 3.45 et 3.46 à 3.51 ajoutées selon les révisions approuvées des 28 et 29 décembre 2026 |
| Rôle | Dire pour chaque mission où elle en est, ce qu'elle attend, quand elle est acceptée et par qui. Ce que le client voit reste dans `PLAN_DE_DEVELOPPEMENT.md`, qui fixe aussi l'ordre |
| Mise à jour | À chaque fusion, par la mission suivante, avec `docs/HANDOFF.md` |

## 1. Lire le tableau

**État.** Un seul mot par étape franchie :

| État | Sens |
|---|---|
| **À faire** | Rien n'est écrit |
| **Calcul fait** | Le calcul existe et ses essais passent ; ni donnée enregistrée, ni écran |
| **À fusionner** | Écrite et contrôlée ; attend le porteur |
| **Fusionnée** | Dans `main`, utilisable en démonstration |
| **Métier accepté** | Les règles et la technique sont confirmées, par Akram et Redha ou par le porteur en leur nom. Sans cette mention, des choix restent « à confirmer » dans la fiche |
| **Vérifiée sur le terrain** | Les seuils de `12-seuils-de-validation.md` sont atteints chez un vrai client. Aucune aujourd'hui |

**Pilote.** **Avant** : nécessaire au départ. **Pendant** : livrée en cours de pilote. **Selon** : seulement si le client en a besoin. **Après** : ne concerne pas le pilote. **Hors pilote** : faite avant la fin du pilote, à la demande du porteur, mais ni nécessaire ni comprise. Détail dans `09-version-pilote.md`.

**Taille.** Comparée aux missions déjà écrites, en lignes ajoutées, essais et textes compris : petite (P) jusqu'à 2 500, comme la 3.3 (1 300) ; moyenne (M) jusqu'à 5 500, comme la 3.1 (3 200) et la 3.37 (5 500) ; grande (G) au-delà, comme la 3.2 (7 100) et la 3.25 (8 800). Pour une mission à faire, c'est une **estimation**. Ce n'est pas une durée.

**Valide.** Akram : règles métier, seuils, rôles. Redha : tables, contrats, sécurité, calculs. Le porteur fusionne.

**Pour toutes les missions**, sans le répéter : `pnpm verify` réussi, isolation entre deux clients essayée, trois langues, écran de 390 pixels, chapitre de démonstration, contrôle par un agent séparé. Une donnée absente est dite « inconnue ».

## Exigence additionnelle du porteur — parcours publics

Demande du 01/01/2027, **hors des 51 numéros de mission** : la page publique doit distinguer « Accéder à NextTransit » et « Consulter la démonstration ». Cette seconde voie doit être consultable sans inscription, en lecture seule et sur les seuls jeux fictifs. Elle ne doit pas réutiliser les comptes partagés `.demo.invalid`, permettre une écriture, ni dévoiler l'existence ou les identifiants des tenants réels.

Le plan initial prévoit les démonstrations avec données fictives, les scénarios des vagues 1 à 5, le même déroulé sectoriel à l'étape 4 et le chapitre de démonstration joint aux missions. Il ne spécifiait pas explicitement l'accès anonyme public ni un mode lecture seule. Cette demande est donc tracée comme **critère additionnel** rattaché aux données de démonstration, à la navigation publique (3.46) et à l'assemblage de l'étape 4 ; elle ne modifie ni le nombre de missions ni leur ordre. La conception technique, les essais d'isolation et la validation indépendante doivent être consignés avant de qualifier la démonstration de publique et opérationnelle. Détail et correspondances : `docs/product/MVP_OPERATIONNEL_CIBLE.md`.

---

## 2. Le tableau

Les dépendances déjà fusionnées sont en italique. **Ordre en vigueur depuis le 29/12/2026 : 3.44 première partie, 3.46 à 3.49, 3.44 seconde partie, 3.39, 3.45, 3.50, 3.51, 3.10.** La 3.44 garde une seule ligne pour ses deux parties.

| Mission | État | Dépend de | Acceptée quand | Valide | Taille | Pilote |
|---|---|---|---|---|---|---|
| **3.1** Où partent vos jours d'arrêt | Fusionnée | *2.6* | Chaque heure d'arrêt est dans une étape et une seule ; coût seulement si le client a donné le sien | Akram, Redha | M | Avant |
| **3.2** Fichier de dépenses | Fusionnée | *1.6* | Le même fichier importé deux fois ne compte pas double ; coût par km jamais calculé sur un usage inconnu | Akram, Redha | G | Avant |
| **3.24** Clients, fournisseurs, contrats et chantiers | Métier accepté | *1.6*, *2.5* | Un dossier s'ouvre depuis un contrat, sans équipement ; une autre personne confirme la fiche | Akram, Redha | G | Avant |
| **3.37** Registre des indicateurs et preuves | Métier accepté | *2.6*, *3.2* | Le chiffre du registre égale celui de l'écran et la somme de ses lignes | Akram, Redha | M | Avant |
| **3.25** Moteur d'alertes | Fusionnée | *2.5*, *2.6*, *3.37* | Un fait, une alerte, un responsable, un délai ; pas de fermeture sans verdict | Akram, Redha | G | Avant |
| **3.23** Règles croisées, première partie | Fusionnée (41) | *2.3* à *2.5*, *3.2*, *3.25* | Un camion à l'arrêt qui prend du gasoil est signalé avec ses deux preuves ; sans réglage du client, rien n'est jugé | Akram, Redha | P | Avant |
| **3.35** De la décision au résultat | Fusionnée (42) | *2.5*, *3.25* | Chaque choix d'agir a une action, une personne, une date ; résultat confirmé, non confirmé ou non mesurable | Akram, Redha | G | Avant |
| **3.13** Le prix de l'attente | Fusionnée (46) | *2.5*, *3.1*, *3.2*, *3.35* | Quatre choix côte à côte, chacun avec ses lignes de coût ; risque de panne « non chiffré » ; coût prévu et coût réel comparés à la revue | Akram | M | Avant |
| **3.3** Système touché | Fusionnée | *2.5*, *2.6* | Chaque panne nomme un système ou « je ne sais pas » ; le système réparé peut différer | Akram, Redha | P | Avant |
| **3.5** Plans préventifs et échéances | Fusionnée (44) | *3.3* | Le premier seuil atteint, en km, heures ou jours, fixe l'échéance ; relevé absent : « inconnue » ; entretien fait, l'échéance suivante repart | Akram, Redha | G | Avant |
| **3.6** Inspections mesurées | Fusionnée (48) | *3.3* | Une mesure se compare à la limite du client ; sans limite, elle se garde sans jugement ; une mesure fausse s'écarte avec son motif | Akram, Redha | M | Avant |
| **3.36** Pièces jointes et photos | Fusionnée (57) | — | Un fichier piégé est refusé ; position et appareil retirés des photos ; un autre client ne l'ouvre pas, même avec son adresse | Redha | M | Avant |
| **3.7** Documents, transferts, affectations | Fusionnée (52), sans les fichiers | 3.36 pour les fichiers | « Expiré », « bientôt » et « absent » sont trois états ; un transfert demande une arrivée confirmée ; on sait qui avait l'équipement à une date | Akram, Redha | G | Avant |
| **3.4** Gasoil sans boîtier | Fusionnée (51) | *3.2* | Consommation entre deux pleins complets seulement ; plein plus grand que le réservoir signalé ; cumul des écarts en observation | Akram, Redha | M | Avant |
| **3.12** Six règles CAE et indicateurs | Fusionnée (60) | *3.2* à 3.7, *3.25* | Cinq cas de référence par règle (§33.2) ; FL-03, 04, 07, 14 et 15 refaits à la main | Akram, Redha | G | Avant |
| **3.8** Saisie hors ligne et code QR | Fusionnée (62) | Contrats de *2.3* à 3.6 | Les neuf essais obligatoires du plan : aucune perte, aucun doublon, conflit montré | Akram, Redha | G | Avant |
| **3.29** Accueil par rôle, première partie | Fusionnée (64) | *3.1*, 3.5, 3.12, *3.25*, 3.35, *3.37* | Huit cartes au plus, dans le périmètre de la personne ; ce qui l'attend, d'abord | Akram | M | Avant |
| **3.40** Carte des sites et des équipements | Fusionnée (68) | *3.1*, *3.7*, *3.24*, *3.25* | Lisible en arabe ; rien n'est demandé à un serveur extérieur ; un site sans position est dans « à placer », jamais caché ; un équipement en transfert le dit ; un équipement hors de son périmètre n'apparaît pas | Akram, Redha | M | Hors pilote |
| **3.44** Positions GPS | Première partie (Flespi) fusionnée (69) ; seconde partie (Traccar) fusionnée (PR #78, 30/12/2026 ; CI `verify` réussie sur `e051c1c`) ; revue indépendante et validation opérationnelle Traccar 6.15.2 à consigner | 3.40 | Doublon, désordre, trou et boîtier inconnu essayés ; un boîtier passé d'un véhicule à un autre garde ses deux périodes, et une position en retard va au bon véhicule ; positions d'essai sans effet métier (S-21) ; refusées par le serveur pour un vrai client sans récépissé ; lectures au carnet | Akram, Redha | G | Hors pilote |
| **3.39** Distances par la route | Essai réalisé le 02/01/2027 ; qualification en attente (références indépendantes, mesures de ressources et validations à compléter) | *3.2*, *3.24*, 3.40, accord de Redha ; 3.26 pour les missions | Vingt trajets connus comparés selon le dossier 12 ; vingt références indépendantes, seuils confirmés, ressources documentées ; hors route : « non calculable » | Redha | M | Hors pilote |
| **3.46** Cadre et menu des nouveaux écrans | Fusionnée (PR #73, 29/12/2026) ; contrôle navigateur FR/AR/EN à 1360 px et 390 px et relecture indépendante à consigner | *3.29* première partie | Chaque page actuelle est dans l'entrée prévue et son adresse marche encore ; aucun lien ne mène à un refus ; une entrée vide n'apparaît pas ; états d'attente, d'erreur et d'accès refusé dessinés ; couleurs d'état lisibles sur toutes les cartes | Akram | M | Avant |
| **3.47** Décisions et dossier | Fusionnée (PR #74, 29/12/2026) ; contrôle navigateur FR/AR/EN et relecture indépendante à consigner | *2.5*, *3.13*, *3.35*, 3.46 | Un dossier d'équipement et un dossier de contrat vont du signal au résultat sur le même écran ; un choix sans réponse sur sa réversibilité affiche « non renseigné » ; un constat demandé a une personne, une date et une réponse | Akram, Redha | M | Avant |
| **3.48** Signaux | Fusionnée (PR #76, 29/12/2026) ; contrôle navigateur FR/AR/EN, RTL, mobile et relecture indépendante à consigner | *2.3*, *3.25*, 3.46 | Le nombre affiché égale la liste ; un même fait n'est compté qu'une fois ; une personne sans droit sur les montants n'en voit aucun | Akram, Redha | M | Avant |
| **3.49** Pilotage | Fusionnée (PR #77, 30/12/2026 ; CI #184 réussi) | *3.29* première partie, *3.35*, 3.46 à 3.48 | Chaque nombre ouvre sa liste exacte ; « rien n'a changé » n'est dit que si c'est vérifié ; les cartes suivent les droits | Akram, Redha | M | Avant |
| **3.45** Rôles réglés par le client | À faire | *1.2*, *1.3*, *3.35* | Le rôle d'un client est invisible et sans effet chez un autre ; après la reprise, chaque personne a exactement les mêmes droits ; personne ne donne plus que ce qu'il a ; le dernier administrateur reste ; un droit retiré est refusé dès la requête suivante. Ses écrans entrent dans le menu de la 3.46 | Akram, Redha | G | Avant |
| **3.50** Fiche complète | À faire | *3.24*, *3.40*, 3.46, 3.47 | Chaque point de la ligne de temps ouvre son enregistrement ; une donnée absente se voit ; rien hors du périmètre de la personne | Akram, Redha | M | Pendant |
| **3.51** Actions, résultats et recherche | À faire | *3.35*, *3.37*, 3.46 à 3.49 | La recherche ne révèle rien hors des droits ni d'un autre client, pas même un nombre de résultats ; une action n'apparaît qu'une fois | Akram, Redha | M | Pendant |
| **3.10** Pneus et chenilles, un par un | À faire | *3.2*, 3.6, calcul 3.20 | Un pneu garde son histoire en changeant de position ou de véhicule ; la période annoncée est gardée et porte sa mention (dossier 12) | Akram, Redha | G | Avant, transport et logistique |
| **3.43** Budget prévisionnel d'entretien | À faire | *3.2*, *3.5*, *3.37* | Le budget d'un équipement se refait à la main depuis ses échéances et ses dépenses ; un coût, un dernier entretien ou un réglage absent rend le total « inconnu » ; aucune dépense comptée dans les deux parts ; risque de panne « non chiffré » | Akram, Redha | M | Pendant |
| **3.9** Pièce remplacée et garantie | À faire | *3.2*, 3.6 | Une pièce rachetée sous garantie est signalée ; un remplacement ouvre une nouvelle série de mesures | Akram, Redha | M | Pendant |
| **3.20** Tendance d'usure | **Calcul fait, fusionné ; écrans absents** | 3.6, 3.9, 3.10 | Écran des pneus livré avec la 3.10 ; ici, plaquettes et batterie, avec le même calcul | Akram, Redha | P | Pendant |
| **3.11** La réparation qui n'a pas tenu | À faire | *3.3*, 3.9 | Même système en panne dans le délai réglé : reliée à la précédente, sans fusion des dossiers | Akram | P | Pendant |
| **3.21** Appoints anormaux | À faire | *3.2*, 3.5 | Comparé à l'équipement lui-même ; aucun nom de personne | Akram | P | Pendant |
| **3.22** Onze règles du catalogue | Quatre règles fusionnées (56) ; sept à faire | *2.5*, *3.2*, 3.4, 3.6, 3.12 | Cinq cas de référence par règle ; un fait vu par deux règles ne fait qu'une alerte | Akram | M | Pendant |
| **3.23** Règles croisées, seconde partie | À faire | 3.5, 3.7, 3.12, 3.22 | Utilisé avec un document expiré ; deux entretiens proposés en un seul arrêt | Akram | P | Pendant |
| **3.38** Ce que les résultats nous apprennent | À faire | *3.3*, 3.10, *3.25*, 3.35 | Taux affiché avec son nombre de cas, selon le dossier 12 ; aucun seuil ne change sans une autre personne | Akram, Redha | M | Pendant |
| **3.27** Factures clients et retards | À faire, attend O-45 | *3.24*, *3.25* | Créances refaites depuis les lignes ; deux devises jamais additionnées | Akram, Redha | G | Après |
| **3.26** Missions, tournées et rotations | À faire | *3.24*, *3.25*, 3.27 | Motif de retard saisi, jamais déduit ; travail fait et non facturé ouvrable ligne par ligne | Akram | G | Après |
| **3.28** Marge observée | À faire | *2.5*, *3.1*, *3.2*, *3.24*, 3.26, 3.27 | Dépenses non rattachées affichées à côté ; hors taxes ou toutes taxes dit à l'écran (O-46) | Akram | M | Après |
| **3.29** Page de la direction, seconde partie | À faire | 3.29 première partie, 3.26 à 3.28 | Les arbitrages en attente d'abord ; chaque chiffre s'ouvre | Akram | M | Après |
| **3.41** Application du chauffeur | À faire, attend O-36 à O-38 | 3.7, 3.8 | Essai sur trois téléphones réels : aucune perte ni doublon ; aucune position demandée | Akram, Redha | G | Selon |
| **3.30** Achats et fournisseurs | À faire | *3.2*, *3.24*, *3.25* | Facture sans réception signalée ; prix comparé à l'article lui-même | Akram | G | Après |
| **3.31** Stocks | À faire | *3.25*, 3.30 | Rupture en fourchette, jugée selon le dossier 12 ; aucune réservation, aucune commande | Akram, Redha | G | Après |
| **3.32** Budget et engagements | À faire | *3.2*, *3.25*, 3.30 | Budget, engagé et dépensé séparés ; une dépense comptée une fois | Akram | M | Après |
| **3.33** Trésorerie prévue | À faire | 3.27, 3.30 | Fourchette par semaine, jugée selon le dossier 12 ; charge fixe absente signalée | Akram, Redha | M | Après |
| **3.34** Obligations de l'entreprise | À faire, attend O-45 | *3.24*, *3.25*, 3.36 | Échéance, responsable et preuve ; aucun montant, aucun avis juridique | Akram | M | Après |
| **3.14** Ce que vous ne voyez pas encore | À faire | 3.12 | Nomme la donnée qui manque et la question qu'elle ouvrirait | Akram | P | Après |
| **3.15** État de santé par système | À faire | 3.5, 3.6, 3.9 | « Inconnu » sans contrôle récent ; aucun score, aucune note globale | Akram | M | Après |
| **3.16** Passeport de l'équipement | À faire, PROPOSÉ (ARB-75) | 3.9, contrôle de sécurité (O-43) | Un tiers lit sans compte et ne voit que ce que le client a choisi | Redha | M | Après |
| **3.17** Gasoil par conducteur | À faire, attend le juriste (O-39) | 3.4, 3.7 | Éteint sans récépissé ANPDP ; aucun classement ; lectures au carnet | Akram, Redha | P | Après |
| **3.42** Application publiée pour Android | À faire | 3.41, adresse définitive, compte Google | Même application, installée depuis le Play Store | Redha | P | Après |
| **3.18** Console de la plateforme | À faire | Socle | L'équipe NextTransit ne voit aucune donnée d'un client sans accès accordé et visible ; second facteur obligatoire | Redha | G | Après, avant le deuxième client |
| **3.19** Rapport mensuel, Excel et PDF | À faire, attend O-44 | *3.25*, 3.29, 3.35, *3.37* | Chiffres égaux à l'écran ; relu avant envoi ; formules dangereuses neutralisées dans l'export | Akram, Redha | G | Après |

**Missions prêtes à partir**, sans changer l'ordre du plan : 3.39, essai d'abord, une fois la 3.40 fusionnée ; 3.30, 3.18, 3.45 et 3.46 dès maintenant, 3.43 aussi mais sans passer devant le pilote ; 3.27 une fois son module nommé (O-45).

## 3. Les chemins qui décident de la date

- **Volet engins** : 3.5 et 3.6 ; à côté, 3.4 et 3.7 ; toutes mènent à la 3.12, puis à la 3.29 première partie, puis aux 3.46 à 3.49 et à la 3.45. La 3.12 est fusionnée et ouvre la 3.29. La 3.8 et la 3.29 première partie sont fusionnées.
- **Volet transport et logistique** : le même chemin, 3.45 comprise, plus 3.6 → 3.10. La carte (3.40, 3.44, 3.39), avancée le 28/12/2026, passe avant la 3.10 et retarde ce volet. Les missions 3.46 à 3.51, ajoutées le 29/12/2026, passent aussi avant la 3.10. Le volet engins n'a pas besoin de la carte, mais il attend les 3.46 à 3.49 et la 3.45 ; la 3.45 passe devant si une entreprise volontaire se présente.
- **Contrat expliqué** : 3.27 → 3.26 → 3.28 → 3.29 seconde partie, indépendant du pilote.
- **Les deux volets** : l'étape 5 et ses cinq travaux ajoutés le 28/12/2026 (plan, étape 5) passent avant tout client réel. Le menu est devenu la mission 3.46.
- **Hors du code** : hébergement et ANPDP (O-04), entreprise volontaire (O-01). Un retard sur l'un d'eux retarde le pilote plus sûrement qu'une mission.

La 3.7 a livré les dates d'échéance ; la 3.36 apporte les fichiers. La photo après réparation, un des cinq éléments de clôture d'un ordre (§21), est proposée mais pas exigée : la rendre obligatoire attend l'avis d'Akram (la 3.8 la propose aussi sur le téléphone).

## 4. Ce que la fiche de chaque mission doit contenir

Le tableau ne remplace pas la fiche. Avant le code, elle dit : données d'entrée ; dépendances ; règles métier, avec l'accord d'Akram ou « à confirmer » ; rôles autorisés ; résultat attendu ; cas d'erreur et données manquantes ; essais d'acceptation ; taille estimée ; qui valide. Le modèle est dans `docs/agents.md`, partie 3.

## 5. Les choix encore « à confirmer » dans ce qui est écrit

| Mission | Akram | Redha |
|---|---|---|
| 3.1 | Neuf étapes d'un arrêt, coût par classe ou par actif, rôles | Table et contrats |
| 3.2 | Rôles, seize natures de dépense, montants hors taxes ou non | Tables, droits, date de sortie |
| 3.3 | Liste des quinze systèmes | Table, migration |
| 3.4 | Qui voit la consommation, contenance, écart admis, limite | Table, contrats, unité au registre |
| 3.5 | Rôles, jour de l'entretien, états, compteur gardé à la signature | Six tables, contrats, lecture des compteurs par un déclencheur |
| 3.6 | Rôles, valeur égale à la limite, limite en vigueur à la saisie, qui écarte une mesure, huit unités, alerte à décider | Quatre tables, contrats, contenu de l'événement |
| 3.7 | Rôles, états d'un document, arrivée qui termine l'affectation, transfert entre deux entités juridiques | Six tables, trois permissions, trois événements, contrats, verrou de la loi 18-07 |
| 3.20, calcul | 4 mesures, 90 % de confiance, tolérance du compteur, batterie en stock | Méthode de calcul |
| 3.23, première partie | Codes, gravités, droits de lecture | Table des réglages |
| 3.25 | Rôles, délais, six suites à la fermeture | Tables, contrats |
| 3.35 | Rôles, plafonds, règles de revue | Tables, contrats |

Le porteur a confirmé les choix de la 3.24 et de la 3.37 le 23/12/2026, pour Akram et Redha. L'avis du juriste sur les personnes physiques de la 3.24 reste attendu. Aucun de ces points n'empêche une démonstration ; tous doivent être réglés avant le pilote.
