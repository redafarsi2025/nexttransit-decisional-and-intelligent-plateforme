# Modèle de menace du premier lot (livrable 4)

| Champ | Valeur |
|---|---|
| Méthode | Parcours des flux du premier lot, avec les six familles STRIDE |
| Portée | Application web, API, jobs, base, fichiers, saisie mobile, imports, sauvegardes, réception des positions par Flespi (3.44, partie 1). Hors portée : Traccar, dont les menaces s'ajoutent ici avec la partie 2 de la 3.44, avant son code |
| Révision | À chaque gate et à chaque changement d'architecture |
| État | À signer par Redha |

## 1. Ce qu'il faut protéger

1. La séparation entre clients. Un seul échec suffit à perdre la confiance de tous.
2. La justesse des chiffres et des preuves.
3. Les données personnelles : conducteurs, techniciens, utilisateurs.
4. Les comptes, surtout ceux qui ont des droits élevés.
5. La capacité à restaurer le service.

## 2. Qui pourrait nuire

| Acteur | Moyens |
|---|---|
| Utilisateur d'un autre client | Compte valide, appels directs à l'API |
| Salarié du client | Accès légitime mais limité, envie de cacher ou modifier un fait |
| Attaquant extérieur | Mots de passe volés, robots, fichiers piégés |
| Titulaire d'un lien transmis | Lien copié ou réutilisé |
| Membre de l'équipe NextTransit | Accès technique à la plateforme |
| Dépendance compromise | Code exécuté à l'installation ou au démarrage |

## 3. Les frontières de confiance

Navigateur ou téléphone → API → base. API → file de tâches → jobs → base. API → stockage de fichiers. Exploitation → sauvegardes. À chaque passage, l'identité, l'appartenance et la portée sont revérifiées par le serveur.

## 4. Menaces et réponses

| N° | Menace | Famille | Gravité | Réponse | Preuve attendue |
|---|---|---|---|---|---|
| T-01 | Lire ou modifier la donnée d'un autre client par un identifiant deviné | Divulgation, altération | Critique | RLS forcée, clés composites, identifiants non devinables, réponse « introuvable » identique | E-06 |
| T-02 | Envoyer un faux `tenant_id` | Usurpation | Critique | Client tiré de la session, jamais de la requête | E-06 |
| T-03 | Contexte d'un client resté sur une connexion réutilisée | Divulgation | Critique | Contexte limité à la transaction ; test de réutilisation | E-07 |
| T-04 | Job exécuté pour le mauvais client | Divulgation | Critique | Un client par job, état du client revérifié | E-07 |
| T-05 | Données d'un client dans un cache, une recherche, un export ou un message d'erreur | Divulgation | Critique | Clé de cache avec le client ; erreurs sans donnée ; export filtré | E-06 |
| T-06 | Sortir de sa portée dans la même organisation | Élévation | Haute | Politique unique rôle × nœud, testée sur API, exports, jobs et fichiers | E-05 |
| T-07 | Connexion forcée avec des mots de passe volés | Usurpation | Haute | Argon2id, limite de tentatives, second facteur pour les rôles privilégiés, alerte de connexion | Essai à l'étape 1 |
| T-08 | Vol de session | Usurpation | Haute | Cookie `HttpOnly`, `Secure`, `SameSite`, durée limitée, révocation, protection CSRF | Essai à l'étape 1 |
| T-09 | Détourner la récupération de compte | Usurpation | Haute | Jeton à usage unique et court, même réponse que l'adresse existe ou non, voie de secours journalisée (O-16) | Essai à l'étape 1 |
| T-10 | Fichier piégé ou déguisé | Altération | Haute | Type réel vérifié, taille limitée, analyse avant lecture, domaine ou en-têtes de téléchargement séparés | Essai à l'étape 1 |
| T-11 | Formule dangereuse dans un export CSV ou XLSX | Altération | Moyenne | Cellules commençant par `=`, `+`, `-`, `@` neutralisées | Essai à l'étape 1 |
| T-12 | Import géant ou archive piégée | Déni de service | Moyenne | Limites de taille, de lignes et de temps ; traitement par lots | E-08 pour le volume ; essai d'archive piégée à ajouter à l'étape 1 |
| T-13 | Texte injecté dans l'interface ou dans un rapport | Altération | Haute | Échappement par défaut, politique de contenu stricte, aucun HTML saisi | `tests/startup.test.ts`, « politique de contenu » |
| T-14 | Réécrire une preuve, un relevé ou une décision | Répudiation, altération | Haute | Ajout seul, chaînage, contrôle périodique | E-13, §33.8 |
| T-15 | Signer sa propre remise en service | Élévation | Haute | Contrôle du serveur ; exception motivée et visible | M-10, S-06 |
| T-16 | Baisser la gravité d'une anomalie pour éviter un arrêt | Altération | Haute | Droit distinct, historique | M-06 |
| T-17 | Accès permanent et invisible de l'équipe de support | Divulgation | Haute | Accès temporaire, accordé, visible et journalisé | §33.4 |
| T-18 | Lien invité copié | Usurpation | Moyenne | Une demande, expiration, révocation, journal | S-03 |
| T-19 | Téléphone perdu avec des données locales | Divulgation | Moyenne | Périmètre minimal, effacement à la déconnexion et à la révocation | Essai à ajouter à l'étape 3 |
| T-20 | Dépendance compromise | Altération | Haute | Versions figées, scripts d'installation bloqués par défaut, analyse, registre | E-03, E-09 |
| T-21 | Secret publié dans le dépôt ou les journaux | Divulgation | Haute | Contrôle à chaque envoi, rotation, journaux filtrés | E-09 |
| T-22 | Sauvegarde volée ou inutilisable | Divulgation, déni de service | Haute | Sauvegarde chiffrée, restauration essayée | E-28 pour la restauration ; contrôle du chiffrement à ajouter |
| T-23 | Lecture de données personnelles sans trace | Répudiation | Haute | Lectures inscrites au carnet | S-04 |
| T-25 | Injection SQL, requête envoyée vers un service interne, chemin de fichier détourné | Altération, divulgation | Haute | Requêtes paramétrées, aucun appel vers une adresse fournie par l'utilisateur, noms de fichier générés | Essai à l'étape 1 |
| T-26 | Compte administrateur de la plateforme compromis | Élévation | Critique | Second facteur, comptes nominatifs, aucun accès aux clients sans accès accordé, alerte | Essai à l'étape 1 |
| T-27 | Un client sature le service pour les autres | Déni de service | Moyenne | Quotas et limites par client, files équitables | Essai de charge, G7 |
| T-28 | Tâche falsifiée dans Valkey | Altération | Haute | Réseau privé, authentification ; la tâche ne porte que des identifiants, relus en base | Essai à l'étape 1 |
| T-29 | Fuite d'une clé de chiffrement | Divulgation | Haute | Clés hors du dépôt et de la base, rotation, procédure de remplacement | Exercice, G7 |
| T-30 | Abus d'une fonction de base étroite | Élévation | Critique | Liste fermée, `search_path` fixé, un test d'abus par fonction | E-06 |
| T-31 | Rôle créé ou modifié par un client pour gagner des droits, un site ou un plafond | Élévation | Haute | Droit sur tout le client, tous les droits du rôle avant et après, rôle porté non modifiable, plafond comparé, journal | Essais de la mission 3.45 |
| T-32 | Un client déclare le numéro du boîtier d'un autre pour lire ses positions | Divulgation | Critique | Seul l'exploitant de la plateforme attribue un boîtier à un client, par une commande sur le serveur ; un numéro n'a qu'un client à la fois ; le client choisit seulement le véhicule qui le porte | Essais de la mission 3.44 |
| T-33 | Une position va au mauvais client ou au mauvais véhicule, après un boîtier déplacé ou une trame en retard | Divulgation, altération | Critique | Client et véhicule lus dans nos périodes datées, à l'heure de la mesure, jamais dans le message reçu ; clés étrangères composites et RLS | Essais de la mission 3.44, E-01 |
| T-34 | Position d'un vrai client reçue ou affichée avant les formalités de la loi 18-07 | Divulgation | Critique | Tout client est réel par défaut ; la base refuse une position à un client qui n'est pas déclaré fictif ; mode éteint au départ | S-21 et essais de la mission 3.44 |
| T-35 | Jeton Flespi volé dans le dépôt, un journal, une conversation ou sur le serveur | Divulgation | Haute | Jeton à droits limités, lecture seule des messages ; saisi sur le serveur sans s'afficher, gardé hors du dépôt, jamais écrit dans une erreur ; remplaçable | Essais de la mission 3.44, contrôle des secrets |
| T-36 | Trame fausse, future, illisible ou trop longue ; flot de messages | Altération, déni de service | Haute | Trame jugée champ par champ, heure future refusée, numéro inconnu mis à part sans sa position, taille et nombre de pages limités ; une position d'essai ne touche ni alerte, ni indicateur, ni compteur | Essais de la mission 3.44, S-21 |
| T-37 | Réponse de Flespi, ou d'un serveur qui se fait passer pour lui, utilisée pour atteindre le réseau interne | Élévation | Haute | Adresse fixée sur le serveur, jamais reçue d'un utilisateur ; https obligatoire hors de la machine ; aucune redirection suivie ; délai et taille de réponse limités | Essais de la mission 3.44 |
| T-38 | Salarié du client qui suit un conducteur sans raison | Divulgation, répudiation | Haute | Droit à part pour lire les positions, périmètre du site, lecture inscrite au carnet par la base ; vitesse ni demandée ni gardée | Essais de la mission 3.44, S-04 |
| T-24 | Agent de développement qui envoie du code défectueux | Altération | Haute | Contrôleur séparé, contrôles relancés, fusion humaine | `docs/agents.md` |

## 5. Risques acceptés pour le moment

| Risque | Pourquoi | Quand le revoir |
|---|---|---|
| Aucun ancrage externe du chaînage : une personne ayant tous les droits sur la base pourrait tout recalculer | Prévu comme extension ultérieure (§8.6) | Gate 7 |
| Branche principale sans verrou technique sur GitHub | Dépôt privé sur l'offre gratuite | Dès que l'offre change |
| Développement sur un seul ordinateur | Copie envoyée régulièrement sur GitHub | Gate 7 |

## 6. Règle pendant le développement

Uniquement des données fictives, marquées comme telles. Aucune donnée d'un client réel avant les neuf conditions du §29.9.
