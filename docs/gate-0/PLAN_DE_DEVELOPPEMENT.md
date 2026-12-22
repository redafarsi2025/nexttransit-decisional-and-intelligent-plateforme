# NextTransit Decisional and Intelligent Plateforme
## Plan de développement

| Champ | Valeur |
|---|---|
| Date | 19 décembre 2026 ; révisé le 22 décembre 2026 (étapes 3 à 5, fonctions pour convaincre) |
| Référence | Document maître v1.0 – 12.2027, édition 7 |
| But | Un MVP opérationnel dans un nouveau dépôt, pour le transport, la logistique et le BTPH |
| État | Approuvé par le porteur le 19/12/2026. **La révision du 22/12/2026 est approuvée par la fusion de sa demande (n° 17)** ; les neuf règles croisées, acceptées par le porteur le 22/12/2026, s'y ajoutent |
| Avancement | Étapes 0 et 1 finies. Étape 2 : missions 2.1 à 2.4 fusionnées, 2.5 en cours, 2.6 ensuite |

---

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
| **3. Modules en parallèle** | G2 et G3 | Jusqu'à 4 | Le premier lot complet, puis les fonctions qui répondent à « où partent mon argent et mes jours d'arrêt ? » |
| **4. Assemblage et trois secteurs** | G3 et G5 | 1 ou 2 | Le même parcours réussi en transport, en logistique et en BTPH |
| **5. Préparer la mise en service** | G7 | 1 ou 2 | Sauvegarde restaurée, charge mesurée, MVP prêt à montrer |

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

Le produit répond d'abord à deux questions du client : **où partent mes jours d'arrêt, et où va mon argent ?** Tout ce qui suit marche sans boîtier, avec des saisies et des fichiers. Une donnée absente s'affiche « non renseignée », jamais zéro.

### Domaines réservés

| Agent | Domaine réservé | Contenu |
|---|---|---|
| **A. Actifs** | `modules/assets` et ses écrans | Registre, import complet, documents, compteurs, transferts, conducteurs affectés, dépenses par équipement, gasoil, pneus et chenilles |
| **B. Maintenance** | `modules/maintenance` et ses écrans | Plans, échéances, système touché, inspections mesurées, remplacement de pièce, récidive, garanties |
| **C. Décision** | Moteurs de règles et de calcul, indicateurs, salle de contrôle | Six règles CAE, règles du catalogue et règles croisées, alertes, indicateurs, rapports, jours d'arrêt, prix de l'attente, données qui manquent, passeport |
| **D. Terrain et interface** | `packages/ui`, saisie mobile, synchronisation | Nouveau logo « NextTransit » à faire approuver, couleurs et polices Cadran, arabe de droite à gauche, hors ligne |
| **E. Console de la plateforme** | Écrans et routes de l'administrateur du SaaS | Création et suspension des clients, abonnements, choix de la source télématique, supervision |
| **Contrôleur** | N'écrit aucun code de module | Relit, cherche à casser l'isolation et les calculs, accepte ou refuse |

Pas plus de quatre agents écrivent en même temps. Le propriétaire de la table des dépenses (Actifs, proposé) est à confirmer par Redha.

### Ordre des missions

Une mission, une branche, un contrôle séparé, une demande de fusion. Les missions d'une même vague peuvent avancer en parallèle si elles n'ont aucun fichier en commun.

| Vague | Mission | Agent | Ce que le client voit | Dépend de |
|---|---|---|---|---|
| **1. Jours et argent** | 3.1 Où partent vos jours d'arrêt | Décision | Chaque arrêt découpé : signaler, trier, approuver, attendre la pièce, réparer, vérifier ; coût en dinars de chaque étape | 2.6 ; coût d'une journée d'arrêt saisi par le client |
| | 3.2 Fichier de dépenses | Socle, puis Actifs | Coût par équipement, par km ou par heure, et part de chaque poste ; à l'import, dépense peut-être saisie deux fois, dépense sur un actif sorti du parc, prix au litre anormal | Import (1.6) |
| | 3.3 Système touché | Socle, puis Maintenance | Chaque panne nomme son système | 2.5, 2.6 |
| **2. Preuves du quotidien** | 3.4 Gasoil sans boîtier | Actifs | Consommation entre deux pleins complets, plein plus grand que le réservoir, litres à expliquer ; ensuite CUSUM entre pleins, en observation | 3.2 |
| | 3.5 Plans préventifs et échéances | Maintenance | Premier seuil atteint en km, heures ou jours | 3.3 |
| | 3.6 Inspections mesurées | Maintenance | Mesure comparée à la limite du client | 3.3 |
| | 3.7 Registre complet : documents, transferts, conducteurs affectés | Actifs | Échéances d'assurance, de vignette et de contrôle technique ; qui conduit quoi, et où est l'équipement | — |
| | 3.8 Interface commune, saisie hors ligne et code QR sur l'actif | Terrain | Signaler une panne depuis le téléphone, sans réseau | Contrats de 2.3 à 3.6 |
| **3. Ce qui coûte deux fois** | 3.9 Remplacement de pièce et garantie | Maintenance | Pièce rachetée alors qu'elle était sous garantie | 3.2, 3.6 |
| | 3.10 Pneus et chenilles, un par un | Actifs | Marque la moins chère au km ou à l'heure, position qui s'use trop vite, pneu disparu ; profondeur mesurée à l'intérieur, au centre et à l'extérieur, permutations et rechapages enregistrés | 3.2, 3.6 |
| | 3.11 La réparation qui n'a pas tenu | Maintenance | Même système en panne sous 30 jours : cause, pièce, fournisseur (M-09, CAE-03) | 3.3, 3.9 |
| | 3.12 Six règles CAE, alertes et indicateurs | Décision | Ce qui demande une action, avec un responsable et un délai | 3.2 à 3.7 |
| | 3.22 Règles du catalogue déjà prévues | Décision | Onze règles de la première version, chacune avec un responsable et un délai : freins, pneus, gasoil, ordre trop long, décision en retard | 2.5, 3.2, 3.4, 3.6, 3.12 |
| | 3.23 Règles croisées | Décision | Actif à l'arrêt mais utilisé, document expiré, aucun plein, réparation sans ordre, dossier sans décideur, deux entretiens en un seul arrêt | 2.5, 3.2, 3.5, 3.7, 3.12, 3.22 |
| **4. Décider et prouver** | 3.13 Le prix de l'attente | Décision | Réparer, reporter, remplacer ou ne rien faire, chacun avec son coût ; puis « avions-nous raison ? » à 30 ou 90 jours ; alertes d'action et de revue en retard | 2.5, 3.1, 3.2, 3.12 |
| | 3.14 Ce que vous ne voyez pas encore | Décision | La prochaine donnée à saisir pour répondre à une question | 3.12 |
| | 3.15 État de santé par système | Maintenance | Critique, à surveiller, contrôlé sans anomalie ou inconnu ; aucun score | 3.5, 3.6, 3.9 |
| | 3.16 Passeport de l'équipement | Décision | Historique vérifiable par code QR, à montrer à un acheteur ou à un donneur d'ordre | 3.9 ; contrôle de sécurité de l'accès externe |
| | 3.17 Gasoil par conducteur | Actifs | Litres et consommation par conducteur | 3.4, 3.7, conditions ci-dessous |
| | 3.20 Tendance d'usure sans boîtier | Décision | Usure en mm par 1 000 km ou par 100 heures, usure irrégulière d'un pneu, et période où la limite du client serait atteinte, toujours avec une fourchette. Pneus d'abord, puis plaquettes et batterie | Calcul : aucune. Écrans : 3.6, 3.9, 3.10 |
| | 3.21 Appoints anormaux | Décision | Huile, liquide de refroidissement ou huile hydraulique ajoutés plus souvent qu'avant sur le même équipement | 3.2, 3.5 |
| **Hors vague** | 3.18 Console de la plateforme | Console | Gestion des clients et des abonnements | Socle |
| | 3.19 Rapport mensuel | Décision | Le résumé pour la direction, en trois langues | 3.12 |

**Première démonstration possible** : à la fin de la vague 1, avec des données fictives marquées comme telles. Chaque vague suivante l'enrichit. Aucune date n'est promise.

**À retirer d'abord si le délai se tend** : 3.21, puis 3.15, 3.16 et 3.14. Parmi les règles croisées : aucun plein enregistré, deux entretiens en un seul arrêt, prix au litre.

Le calcul de la 3.20 ne lit ni la base ni les écrans : il peut être écrit et testé à part, avant les missions qui lui fournissent des mesures.

### Les postes de dépense

Un seul fichier suffit pour commencer : date, équipement, poste, montant et devise, quantité, compteur, fournisseur. Pour le gasoil s'ajoutent les litres et la mention « plein complet ».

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
| Kilomètres à vide | — | Avec le module Opérations (OPS-13) |

Ce fichier n'est ni une comptabilité ni un budget : aucun écart budgétaire, aucune écriture, aucun stock.

### Règles propres à ces fonctions

- **Aucune valeur fournie par défaut** : coût d'une journée d'arrêt, limites, durées de garantie et capacités viennent du client. Sans réglage, l'écran dit « en attente de réglage ».
- **Des litres à expliquer ne prouvent pas un vol.** L'écran ouvre une vérification, il n'accuse personne.
- **Suivi par conducteur** (décision du porteur du 22/12/2026) : livré éteint. Le client l'active avec son récépissé ANPDP, la date d'information des conducteurs et la durée de conservation. Rôles autorisés seulement, lectures journalisées, aucune note globale, « conducteur inconnu » si le véhicule est partagé. Démonstration avec des conducteurs fictifs.
- **Le passeport prouve que l'historique n'a pas changé après la saisie**, pas que la saisie était vraie.
- **Comparer deux marques ou deux fournisseurs** demande assez de cas ; sinon « données insuffisantes ».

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

## Étape 4 — Assemblage et trois secteurs

Chaque secteur est testé avec un compte neuf, de l'inscription au pilotage, dans les trois langues. Les différences entre secteurs viennent des packs : classes d'actifs, compteurs, plans, vocabulaire et seuils. Les contenus réglementaires non relus par un professionnel restent marqués et sans effet.

Chaque pack propose les postes de dépense, les systèmes et les points de mesure de son secteur. La démonstration suit le même déroulé dans les trois secteurs : import du parc, panne signalée en arabe, réparation signée par une autre personne, coût de l'arrêt, dépenses par équipement, décision.

## Étape 5 — Préparer la mise en service

Sauvegarde et restauration chronométrées, test de charge, contrôle de sécurité, guide de démarrage, export des données d'un client. Le choix du serveur et les formalités ANPDP (O-04) doivent être réglés avant toute donnée réelle. Le déploiement demande un accord séparé.

## Après la première mise en service

| Ordre | Travail | Condition |
|---|---|---|
| 1 | Traccar, avec Flespi pour les essais et le secours | Gate G4 |
| 2 | Conduite : vitesse, freinages, accélérations, ralenti ; baisse brutale du niveau de carburant | Boîtier qui transmet ces mesures, conducteur identifié, conditions du suivi par conducteur |
| 3 | Optimisation des intervalles, analyse de survie, consommation de pièces | Assez de pannes et de remplacements enregistrés |
| 4 | Registre des modèles, puis premiers algorithmes : refroidissement et carburant | Mesures réelles d'un véhicule ; voir le tableau ci-dessous |
| 5 | Batterie, huile, freins, filtre à particules, dans l'ordre des mesures disponibles | Pannes réelles constatées dans les ordres de travail |
| 6 | Durée de vie restante et santé globale | Algorithmes précédents validés |
| 7 | Contrôle de gestion, stocks, opérations, puis les autres modules | Décision séparée |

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
- **Étapes 3 à 5 :** aucune date promise. Une estimation suit la fin de l'étape 2, à partir du temps mesuré. La révision du 22/12/2026 ajoute du travail à l'étape 3 : ses vagues permettent de montrer le produit avant la fin.
- **Ce qui décidera du délai :** votre temps de relecture, les formalités ANPDP et la relecture en arabe et en anglais. Ajouter des agents n'y change rien.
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
| Trop de fonctions avant la première démonstration | Vagues dans l'ordre ; la démonstration est possible dès la fin de la vague 1 |
| Dépenses incomplètes prises pour un coût réel | Part renseignée affichée à côté de chaque coût ; aucun total sans cette mention |
| Suivi par conducteur activé sans formalité | Fonction éteinte tant que le récépissé et l'information des conducteurs ne sont pas enregistrés ; avis d'un juriste demandé par Akram |
| Démonstration prise pour le produit final | Données marquées « démonstration » et aucun client réel sur l'ancien MVP |

---

# 6. Ce que votre accord autorise

| Action | Incluse dans l'accord |
|---|---|
| Créer le dépôt privé `nexttransit-decisional-and-intelligent-plateforme` et y envoyer les documents | Oui |
| Réaliser l'étape 0 | Oui |
| Utiliser un agent d'écriture et un agent de contrôle aux étapes 1 et 2, après signature du cadrage | Oui |
| Envoyer des branches de travail et ouvrir des demandes de fusion dans ce dépôt | Oui |
| Lancer les missions 3.1 à 3.23 une par une, après la 2.6, une fois la révision du 22/12/2026 fusionnée | Oui |
| Télécharger des images lourdes, lancer quatre agents à l'étape 3, fusionner, déployer, supprimer, payer | **Non : accord séparé** |

**Fin du plan de développement.**
