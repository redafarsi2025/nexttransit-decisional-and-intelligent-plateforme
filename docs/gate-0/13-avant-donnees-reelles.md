# À cocher avant toute donnée réelle

| Champ | Valeur |
|---|---|
| Date | 24 décembre 2026. État constaté dans le dépôt ce jour, `main` à `ca14f62` |
| Règle | **Une case non cochée bloque l'arrivée d'une donnée réelle.** Cocher demande une preuve et un nom, écrits ici. Un point reporté demande un accord écrit du porteur, sauf ceux marqués ⛔, qui ne se reportent pas |
| Référence | Document maître, §29.4, §29.9, §33.11, §34, §35, §37.1 ; `03-modele-de-menace.md` ; `04-donnees-personnelles-et-matrice-legale.md` |
| Limite | Ce document prépare le travail d'un juriste, il ne le remplace pas |

## 1. La loi : 18-07 modifiée par 25-11

La loi 18-07 du 10 juin 2018 se lit avec la **loi 25-11 du 24 juillet 2025** (Journal officiel n° 48). L'analyse article par article est au §29.4. Relu le 24/12/2026 :

- Une délibération de l'ANPDP fixe les conditions de désignation du délégué, selon [TSA, 28/12/2025](https://www.tsa-algerie.com/protection-de-donnees-personnelles-nouvelle-obligation-en-algerie/). À obtenir auprès de l'autorité.
- Selon une [analyse non officielle](https://www.upgrowth.dz/journal-officiel/loi-25-11-delegue-protection-donnees-personnelles), la loi ne prévoit ni seuil de taille pour ce délégué, ni période de transition. À confirmer par le juriste.
- Le délai de **cinq jours** pour déclarer une violation est dans la partie pénale du texte (art. 45 bis 8). Son application à notre service reste à confirmer ; en attendant, nous prévenons le client dès que nous savons.
- Aucun texte de l'ANPDP sur la géolocalisation des véhicules n'a été trouvé. Le pilote n'en a pas besoin : les positions GPS (3.44) restent éteintes pour un vrai client tant que cette question, les formalités et, pour Flespi, l'analyse de transfert (O-34) ne sont pas réglées.

| ☐ | Exigence | État au 24/12/2026 | Preuve attendue | Qui |
|---|---|---|---|---|
| ☐ ⛔ | **Rôles écrits par traitement.** En général, le client est responsable de ses données d'exploitation et NextTransit son sous-traitant ; NextTransit est responsable pour les comptes et la sécurité (§29.5) | Principe écrit | Tableau signé par les deux | Akram, juriste |
| ☐ ⛔ | **Base juridique de chaque traitement** (loi 18-07, art. 7 ; dossier 04, partie 4) | Rien d'approuvé | Une base par traitement, validée | Juriste |
| ☐ ⛔ | **Contrat de sous-traitance** signé (loi 18-07, art. 39) | Rien | Contrat | Akram, juriste |
| ☐ ⛔ | **Délégué à la protection des données** désigné, chez NextTransit et chez le client (art. 41 bis) | Rien ; table `dpo_designation` prévue, absente du code | Deux désignations, communiquées à l'autorité | Akram, client |
| ☐ ⛔ | **Formalités ANPDP** faites pour chaque traitement (art. 12 à 14 et 17) | Rien ; table `authority_filing` et verrou S-08 prévus, absents du code | Récépissés | Akram, client |
| ☐ ⛔ | **Deux registres des traitements**, responsable et sous-traitant (art. 41 bis 2) | Inventaire dans le dossier 04 ; pas de registre | Registres remplis | Akram |
| ☐ ⛔ | **Carnet automatisé**, consultations comprises (art. 41 bis 3) | Construit, en ajout seul. **Manque** : les communications (e-mails), que la loi couvre ; le destinataire, l'extraction, le rapprochement et le verrouillage ([loi 25-11, Journal officiel n° 48](https://www.joradp.dz/FTP/jo-francais/2025/F2025048.pdf), liste à confirmer par le juriste) ; un écran pour le lire ; le nom d'un fournisseur lu sur une dépense (O-40), et une revue de toutes les lectures de personnes | Essai S-04 sur chaque écran qui montre une personne ; un e-mail envoyé est au carnet | Redha |
| ☐ ⛔ | **Personnes informées** : salariés, conducteurs, techniciens | Rien | Texte dans leur langue, date | Client, juriste |
| ☐ ⛔ | **Droits des personnes** : accès, rectification, opposition, avec un registre des demandes (dossier 04, partie 4) | **Partiel au 28/12/2026** : correction d'une personne ou d'un tiers seulement ; ni demande, ni extrait, ni opposition, ni effacement. Détail : plan, étape 5 | Contact publié, délais validés (dix jours pour rectifier ou effacer, art. 35, à confirmer), essai d'une demande chez un client sans effet chez un autre | Akram, juriste, Redha |
| ☐ ⛔ | **Données personnelles dans le journal d'audit**, où rien ne s'efface : adresses d'invitation, textes libres, identifiants fiscaux | Elles y sont copiées (constaté le 28/12/2026) | Choix écrit, colonne par colonne ; essai : une adresse invitée n'est plus dans `ops.audit_log` | Redha |
| ☐ ⛔ | **Durées de conservation** approuvées, et effacement à l'échéance (§37.1, O-17) | Proposées ; **aucun effacement automatique dans le code** | Durées signées ; essai d'effacement et d'anonymisation | Juriste, Redha |
| ☐ ⛔ | **Aucun flux hors d'Algérie** sans autorisation : e-mails, sauvegardes, support (art. 44 et 45) | Dépend du serveur (O-04) | Matrice des flux signée | Redha, juriste |
| ☐ | **Étude d'impact** pour les traitements proches du profilage | Portée à confirmer (art. 45 bis 6) | Étude, ou avis écrit qu'elle n'est pas due | Juriste |

**Le profilage** (loi 25-11, art. 3) couvre le rendement au travail, le comportement et les déplacements. Dans le pilote : aucune consommation par conducteur (3.17), aucune note, aucun classement. L'affectation d'un équipement à une personne (3.7) et le temps d'un technicien restent des profilages **possibles** (D-04 à D-06) : ils s'ouvrent seulement une fois leur formalité faite. Sans elle, le pilote peut partir sans affecter de personne.

**Pour un seul client**, registres, désignations et récépissés peuvent être tenus dans un dossier signé. Le verrou dans le produit (S-08) devient nécessaire avant le deuxième. Choix à confirmer par Redha.

## 2. L'isolation et les accès

| ☐ | Exigence | État au 24/12/2026 | Preuve attendue | Qui |
|---|---|---|---|---|
| ☐ ⛔ | **Isolation entre clients** essayée sur chaque table, route et tâche | En place : `verify` tourne sur chaque demande. **Mais `main` n'est pas protégée** : GitHub laisserait fusionner malgré un échec | `verify` réussi sur la version livrée ; aucune ligne « non couvert » pour une fonction livrée ; essai sur trois clients fictifs (plan, « Quand l'étape 3 est finie ») ; `main` protégée, `verify` exigé | Contrôleur, Redha |
| ☐ ⛔ | **Pièces jointes** : analyse antivirus, type réel vérifié, accès par droit, essai entre deux clients | Fait dans la 3.36, à fusionner. Reste : sauvegarder le volume des fichiers avec la base, et dire combien de temps ils se gardent | `tests/isolation/attachments.test.ts` ; essai de restauration des fichiers | Redha |
| ☐ ⛔ | **Fichiers exportés** : droits de la personne, formules neutralisées, effacement (7 jours proposés, §37.1), export inscrit au journal | Aucun export n'existe | Essais avec le premier export | Redha |
| ☐ ⛔ | **Second facteur** pour les rôles privilégiés et le support | En place | Essai sur le serveur réel | Redha |
| ☐ ⛔ | **Rôles du client réglés et relus avec lui** : qui voit les montants, qui décide, jusqu'à quel montant (O-07) | Neuf rôles communs ; aucun écran pour les donner (3.45) | Liste des personnes et de leurs rôles, signée par le client | Akram, client |
| ☐ | Second facteur aussi pour qui lit les coûts ou décide | Facultatif pour ces rôles ; obligation proposée pour le pilote | Choix écrit | Redha |
| ☐ ⛔ | **Droits du service de fond** réduits : s'il était piraté, il lirait toutes les empreintes de mot de passe et pourrait prendre n'importe quel compte | Limite connue (`docs/security/matrice-isolation.md`) | Droit retiré, essai | Redha |
| ☐ ⛔ | **Adresse réseau réelle** derrière le serveur : sinon les limites de tentatives sont communes à tous | Réglage `TRUST_PROXY` prêt, vide par défaut. **Manque** : l'adresse à y nommer (celle par laquelle l'API est jointe, jamais un bloc qui contient des clients) ; le relais placé devant, qui écrit lui-même l'adresse ; ports de Next et de l'API fermés au public | Essai sur le serveur réel : deux adresses comptées à part, et onze essais avec une adresse inventée arrêtés | Redha |
| ☐ | Liste nommée des personnes du support, accès temporaire et visible du client | Accès temporaire en place ; liste absente | Liste signée | Redha |

## 3. La reprise après une panne

| ☐ | Exigence | État au 24/12/2026 | Preuve attendue | Qui |
|---|---|---|---|---|
| ☐ ⛔ | **Objectifs fixés** : 15 minutes de données perdues au plus (RPO), service rétabli en 4 heures (RTO). HYPOTHÈSE | Proposés (§33.11) | Accord écrit, selon le serveur | Redha |
| ☐ ⛔ | **Sauvegardes chiffrées**, hors du serveur principal, clés gardées ailleurs, accès journalisé | Rien ; un rôle de base existe | Sauvegarde relue depuis l'autre lieu ; illisible sans la clé | Redha |
| ☐ ⛔ | **Restauration réussie et chronométrée** : une répétition avec des clients fictifs, puis un essai sur le serveur réel | Rien | Compte rendu : durée, données perdues, nombre de lignes, isolation | Redha |
| ☐ | Prochain essai trimestriel daté | Rien | Date et nom | Redha |

## 4. L'exploitation

| ☐ | Exigence | État au 24/12/2026 | Preuve attendue | Qui |
|---|---|---|---|---|
| ☐ ⛔ | **Surveillance** : service arrêté, disque, file bloquée, sauvegarde ratée, connexions refusées, journal des événements altéré | Une seule adresse de contrôle (`/health`) ; aucune alerte | Panne provoquée, alerte reçue | Redha |
| ☐ | **Suivi par client** : erreurs, charge, stockage, et alerte sur celui qui ralentit les autres | **Absent au 28/12/2026** ; les journaux ne disent pas quel client est touché. Détail : plan, étape 5 | Panne provoquée chez un client fictif, retrouvée par son identifiant ; mesures lues pour trois clients | Redha |
| ☐ ⛔ | **Procédure d'incident de sécurité** : qui décide, qui prévient le client et l'autorité, comment on isole | Niveaux d'incident écrits (§35.3) ; pas de procédure | **Un exercice** de violation de données, avec son compte rendu (§29.9) | Redha, Akram |
| ☐ ⛔ | **Journal de sécurité** : connexions, échecs, changements de droits, avec durée de garde | Journal d'audit en place ; connexions et adresse réseau absentes | Essai de lecture | Redha |
| ☐ ⛔ | **E-mails et événements sans perte** : invitation, mot de passe changé, second facteur | Un e-mail se perd si la file s'arrête juste après l'écriture ; un événement bloqué dans la file n'est pas relancé (`docs/security/matrice-isolation.md`) | File coupée après l'écriture : e-mail reçu et événement livré au retour | Redha |
| ☐ | **Charge** : palier pilote du §34.2, avec un vrai mois de saisies, dix personnes en même temps et un gros import pendant l'usage | Rien de mesuré sur un serveur | Rapport face aux objectifs du §34.3 | Redha |
| ☐ ⛔ | **Contrôle de sécurité complet** : tentatives d'intrusion sur l'application et le serveur, dépendances, images, mots de passe et clés, droits (plan, étape 5) | Dépendances et secrets à chaque fusion ; images non analysées ; aucune tentative d'intrusion organisée | Compte rendu ; aucun défaut critique ou élevé ouvert | Redha |
| ☐ ⛔ | **Sortie du client** : export complet, puis effacement | Rien | Essai sur un client fictif | Redha |
| ☐ | **Mise en route** : menu en quatre groupes, import direct d'un fichier Excel, rapport de préparation des données (plan, étape 5) | Rien ; import CSV seulement | Un vrai fichier Excel importé sans conversion chez un client fictif, puis rapport refait à la main | Akram, Redha |
| ☐ | Textes arabes et anglais relus par une personne du métier (O-35) | Rien | Nom et date | Akram |
| ☐ | Conditions de vente, contact de support et horaires | Rien | Contrat client | Porteur |

## 5. Après le pilote, avant le deuxième client

| ☐ | Exigence | Pourquoi à ce moment |
|---|---|---|
| ☐ | **Test d'intrusion par un tiers indépendant**, corrections faites et revérifiées | Le produit garde alors les données de plusieurs entreprises. Il venait seulement avant un grand compte ; il est avancé. **Payant : accord séparé** |
| ☐ | Verrou des formalités (S-08) et registres dans le produit | Le dossier papier ne suffit plus |
| ☐ | Console de la plateforme (3.18) | Créer et suspendre un client sans passer par la base |
| ☐ | Restauration d'un seul client, sans toucher aux autres | Avec un seul client, la question ne se pose pas |

Le premier client doit savoir, par écrit, que ce test n'a pas encore eu lieu. S'il l'exige avant de confier ses données, on le fait avant.

## 6. Accord final

| Rôle | Nom | Date | Réserves |
|---|---|---|---|
| Porteur, métier et juridique | | | |
| Technique et sécurité | | | |
| Client | | | |
