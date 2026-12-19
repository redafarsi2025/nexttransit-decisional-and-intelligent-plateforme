# NextTransit Decisional and Intelligent Plateforme
## Plan de développement — à approuver

| Champ | Valeur |
|---|---|
| Date | 19 décembre 2026 |
| Référence | Document maître v1.0 – 12.2027, édition 7 |
| But | Un MVP opérationnel dans un nouveau dépôt, pour le transport, la logistique et le BTPH |
| État | **Soumis au porteur. Rien n'est créé ni codé avant son accord** |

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
| **3. Modules en parallèle** | G2 et G3 | Jusqu'à 4 | Le premier lot complet, module par module |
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

## Étape 3 — Modules en parallèle

| Agent | Domaine réservé | Contenu |
|---|---|---|
| **A. Actifs** | `modules/assets` et ses écrans | Registre, import complet, documents, compteurs, transferts |
| **B. Maintenance** | `modules/maintenance` et ses écrans | Plans, échéances, inspections, anomalies, ordres, remise en service |
| **C. Décision** | Moteurs de règles et de calcul, indicateurs, salle de contrôle | Six règles CAE, dossiers, alertes, indicateurs, rapports |
| **D. Terrain et interface** | `packages/ui`, saisie mobile, synchronisation | Nouveau logo « NextTransit » à faire approuver, couleurs et polices Cadran, arabe de droite à gauche, hors ligne |
| **Contrôleur** | N'écrit aucun code de module | Relit, cherche à casser l'isolation et les calculs, accepte ou refuse |

A et B commencent en premier. C et D suivent dès que leurs données existent. Je réduis le nombre d'agents si les relectures s'accumulent.

## Étape 4 — Assemblage et trois secteurs

Chaque secteur est testé avec un compte neuf, de l'inscription au pilotage, dans les trois langues. Les différences entre secteurs viennent des packs : classes d'actifs, compteurs, plans, vocabulaire et seuils. Les contenus réglementaires non relus par un professionnel restent marqués et sans effet.

## Étape 5 — Préparer la mise en service

Sauvegarde et restauration chronométrées, test de charge, contrôle de sécurité, guide de démarrage, export des données d'un client. Le choix du serveur et les formalités ANPDP (O-04) doivent être réglés avant toute donnée réelle. Le déploiement demande un accord séparé.

**Après le premier lot :** Traccar et Flespi, puis les autres modules.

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
- **Étapes 1 à 5 :** aucune date promise aujourd'hui. Je vous donne une estimation après l'étape 2, à partir du temps mesuré.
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
| Démonstration prise pour le produit final | Données marquées « démonstration » et aucun client réel sur l'ancien MVP |

---

# 6. Ce que votre accord autorise

| Action | Incluse dans l'accord |
|---|---|
| Créer le dépôt privé `nexttransit-decisional-and-intelligent-plateforme` et y envoyer les documents | Oui |
| Réaliser l'étape 0 | Oui |
| Utiliser un agent d'écriture et un agent de contrôle aux étapes 1 et 2, après signature du cadrage | Oui |
| Envoyer des branches de travail et ouvrir des demandes de fusion dans ce dépôt | Oui |
| Télécharger des images lourdes, lancer quatre agents à l'étape 3, fusionner, déployer, supprimer, payer | **Non : accord séparé** |

**Fin du plan de développement.**
