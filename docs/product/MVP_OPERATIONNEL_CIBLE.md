# Cible produit et déploiement — MVP opérationnel NextTransit

**Statut : décision de cadrage à appliquer au dépôt et au VPS.**  
**Dépôt de référence :** `redafarsi2025/nexttransit-decisional-and-intelligent-plateforme`  
**Serveur de validation et de déploiement :** `https://nexttransit-decision.com/`

## 1. Décision produit

NextTransit doit être développé et livré comme un **MVP opérationnel**, et non comme un « serveur d'essai » ou une installation destinée uniquement à montrer des écrans.

Le VPS existant est l'unique serveur de déploiement et de validation du MVP. Il est utilisé comme un serveur réel : accès public HTTPS, services persistants, base de données, API, tâches de fond, supervision, sauvegardes, sécurité et déploiements contrôlés. Cette décision ne demande ni second VPS ni environnement de validation isolé.

Le dépôt GitHub officiel reste la source de vérité du code, des migrations, de la configuration versionnée, des tests et de la documentation. Le serveur ne devient pas un lieu de développement manuel : les changements sont préparés dans des branches, contrôlés, fusionnés, puis déployés depuis un commit identifié.

## 2. Deux parcours publics distincts

Le site public doit proposer clairement :

1. **Accéder à NextTransit** : parcours réel d'inscription, vérification de l'adresse e-mail, création d'une organisation, connexion, gestion des membres et utilisation des fonctions métier autorisées.
2. **Consulter la démonstration** : parcours consultable sans inscription obligatoire, alimenté exclusivement par des données fictives, avec possibilité de parcourir les secteurs et fonctions représentés.

La démonstration ne doit jamais partager les données, les identifiants, les sessions, les autorisations ou les espaces de stockage des organisations réelles. Elle ne doit permettre aucune action sur les données d'un client. Les comptes et jeux de données de démonstration sont explicitement identifiés et réinitialisables.

## 3. Périmètre opérationnel du MVP

Le MVP doit fournir un parcours de bout en bout, et pas seulement des pages frontend :

- identité : inscription, validation d'adresse, connexion, déconnexion et récupération de compte ;
- organisations : création, profil, membres, invitations et rôles ;
- sécurité multi-tenant : contexte d'organisation issu de la session vérifiée, contrôle serveur et RLS PostgreSQL ;
- socle métier : actifs/parc, relevés, anomalies, interventions/maintenance, indicateurs, coûts et dossiers de décision selon les missions déjà approuvées ;
- traçabilité : historique des actions importantes, auteur, horodatage et preuves associées ;
- démonstration : consultation séparée et données fictives ;
- exploitation : e-mails transactionnels, sauvegardes testées, journaux, surveillance, mises à jour et procédure de retour arrière.

Les fonctions non encore implémentées ou non validées doivent être marquées comme telles dans l'interface et la documentation. Aucun écran de démonstration ne doit être présenté comme une fonction opérationnelle si son API, ses règles métier et ses tests ne sont pas disponibles.

## 4. E-mails et inscription

La configuration de production doit utiliser un fournisseur SMTP réel, avec TLS, identité d'expéditeur vérifiée, secrets conservés uniquement dans l'environnement du serveur et jamais dans Git. `SMTP_URL=CONFIGURE` et `MAIL_FROM=CONFIGURE` sont des marqueurs non opérationnels et ne constituent pas une livraison.

Les e-mails d'inscription, de vérification, d'invitation et de récupération doivent être testés de bout en bout. Mailpit peut rester réservé aux tests locaux automatisés ; il ne doit pas remplacer le transport réel du VPS.

L'inscription publique ne doit pas être bloquée par Caddy si le parcours d'inscription sécurisé est prêt. La validation métier et technique doit être réalisée dans l'API, avec limitation des tentatives, jetons à usage unique, réponses non révélatrices et protection CSRF.

## 5. Utilisation du VPS existant

- Ne pas créer un deuxième serveur ni un environnement isolé de validation.
- Ne pas réinitialiser le VPS, les volumes ou les bases existantes pour appliquer cette décision.
- Préserver PostgreSQL, Traccar, Valkey, Caddy, les workers et les autres services existants.
- Auditer les ports, réseaux, volumes, variables et unités systemd avant chaque changement.
- Sauvegarder les données et vérifier la possibilité de restauration avant toute migration ou modification risquée.
- Déployer une version issue d'un commit GitHub identifié ; vérifier santé API/site, inscription, connexion, e-mails, fonctions prioritaires et isolation après déploiement.
- Prévoir un retour arrière applicatif. Une migration de base irréversible exige une stratégie de restauration documentée avant exécution.

## 6. Conditions avant ouverture aux données de vrais clients

Le VPS est le serveur réel de déploiement et de validation du MVP. Cela ne dispense pas des contrôles obligatoires avant de traiter des données personnelles ou commerciales de clients :

- conformité juridique et autorisations applicables à l'hébergement et au traitement des données en Algérie ;
- isolation multi-tenant vérifiée par des tests positifs et négatifs sur PostgreSQL/RLS et l'API ;
- gestion des rôles et séparation des responsabilités ;
- TLS, secrets, limitation des tentatives, journalisation sans secrets ;
- sauvegarde automatisée et restauration effectivement testée ;
- surveillance, mises à jour de sécurité, procédure d'incident et réversibilité.

Tant qu'un contrôle n'est pas démontré, il reste explicitement ouvert. Ne pas annoncer la conformité ou la disponibilité commerciale sur la base d'une simple configuration.

## 7. Ordre de réalisation

1. **Audit du dépôt et du déploiement courant** : comparer le commit déployé au dépôt officiel, cartographier Caddy, services, API, frontend, variables (sans afficher les secrets), migrations et état de santé.
2. **Accès public** : corriger l'accueil du site et proposer les deux parcours « Accéder à NextTransit » et « Consulter la démonstration ».
3. **Inscription et e-mails** : lever le blocage Caddy après validation de l'API, configurer SMTP et réussir les scénarios complets.
4. **Démonstration séparée** : rendre les données fictives consultables sans exposer ni modifier les données des clients.
5. **MVP métier** : sélectionner les parcours métier prioritaires déjà cadrés et les valider de bout en bout.
6. **Sécurité et exploitation** : prouver l'isolation, tester les sauvegardes/restaurations, la supervision et le retour arrière.
7. **Validation utilisateur** : exécuter les scénarios réels sur le VPS et publier les preuves par commit.

## 8. Règle de communication

Ne jamais qualifier le produit de « MVP opérationnel » sur la seule base d'une compilation ou de pages visibles. Le statut doit être établi par des tests de bout en bout et des preuves datées. Distinguer clairement : implémenté, déployé, testé, validé et encore ouvert.

Cette décision remplace, pour la cible produit et la stratégie de déploiement, les formulations « serveur d'essai », « données fictives uniquement » et « ce n'est pas la mise en service » des anciens documents. Les fichiers historiques d'installation peuvent être conservés comme historique, mais ne doivent plus définir la cible du produit.
