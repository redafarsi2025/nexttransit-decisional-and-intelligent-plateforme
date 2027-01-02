# NextTransit Decision Intelligence

Plateforme d'intelligence opérationnelle et décisionnelle, multi-tenant et multi-activité, avec ou sans télématique.

**Cible produit : MVP opérationnel.** Le VPS existant https://nexttransit-decision.com/ est l'unique serveur de déploiement et de validation. Il ne s'agit pas d'un serveur d'essai séparé. Le dépôt GitHub officiel est la source de vérité ; les changements sont développés sur branches, vérifiés, puis déployés depuis un commit identifié.

**Deux parcours publics attendus :**
- **Accéder à NextTransit** : inscription réelle, vérification e-mail, création d'organisation, connexion et fonctions métier.
- **Consulter la démonstration** : consultation sans compte obligatoire, sur données exclusivement fictives et isolées des organisations réelles.

**Attention — cible attendue, non encore opérationnelle sur le VPS :** le Caddy actuellement documenté redirige `/` vers `/fr/login` et renvoie 403 sur les pages et API signup/recovery. Le frontend et les endpoints d'authentification existent déjà, mais l'installation les masque encore. Aucune route publique anonyme en lecture seule pour la démonstration n'a été identifiée. Ne pas présenter ces deux parcours comme disponibles avant correction, tests et déploiement validé.

La cible, les exigences d'acceptation et l'ordre de réalisation sont définis dans [MVP opérationnel — cible produit et déploiement](docs/product/MVP_OPERATIONNEL_CIBLE.md).

**État du développement au 31/12/2026 :** étapes 0, 1 et 2 terminées ; étape 3 en cours. Les missions 3.46 à 3.49 et les deux parties de la 3.44 (Flespi puis Traccar) sont fusionnées dans main. Les validations indépendantes et visuelles encore ouvertes sont recensées dans [Passation](docs/HANDOFF.md) et les fiches de mission.

## Démarrer sous Windows

Il faut Docker Desktop lancé, Git, et pnpm 11 (npm install --global pnpm@11.25.0). Node 26 est téléchargé par pnpm : la version installée sur l'ordinateur ne compte pas.

```powershell
git clone https://github.com/redafarsi2025/nexttransit-decisional-and-intelligent-plateforme.git nexttransit
cd nexttransit
pnpm install
pnpm db:init
pnpm dev
```

pnpm db:init crée les mots de passe du poste dans .env, démarre PostgreSQL, Valkey et une boîte d'e-mails locale, puis applique les migrations. Il peut être relancé.

| Service local | Adresse |
|---|---|
| Site | http://127.0.0.1:3100 |
| API | http://127.0.0.1:3101/health |
| E-mails locaux (Mailpit) | http://127.0.0.1:8026 |
| PostgreSQL, Valkey | 127.0.0.1:5442, 127.0.0.1:6392 |

Sur le poste, aucun e-mail ne part : Mailpit les garde. Sur le VPS, SMTP_URL et MAIL_FROM doivent être configurés pour un fournisseur réel, avec TLS obligatoire. Les valeurs CONFIGURE ne sont pas opérationnelles et ne permettent pas de valider l'envoi.

pnpm range ses paquets sur le disque du dépôt. Son cache va sur C : pour l'éviter, définir la variable pnpm_config_cache_dir.

## Commandes

| Commande | Effet |
|---|---|
| pnpm verify | Tous les contrôles, avec un résumé. Docker doit tourner. Obligatoire avant toute livraison |
| pnpm test | Les essais seuls, sur la version déjà construite (pnpm build) |
| pnpm demo:load, demo:reset, demo:remove | Ajoute, remet à neuf ou retire trois organisations fictives pour la démonstration ([mode d'emploi](docs/missions/donnees-de-demonstration.md)) |
| pnpm route:benchmark | Qualifie Valhalla sur vingt trajets de référence, uniquement sur le VPS et sans intégration API tant que le GO 3.39 n'est pas accordé ([mode d'emploi](infra/routing/README.md)) |
| pnpm db:migrate | Applique les migrations en attente |
| pnpm db:seal | Enregistre l'empreinte d'une nouvelle migration. Une migration publiée ne change plus |

Une nouvelle table se déclare dans database/isolation.json, dans la même livraison ([base de données](database/README.md)).

## Documents

| Document | Rôle |
|---|---|
| [MVP opérationnel — cible produit et déploiement](docs/product/MVP_OPERATIONNEL_CIBLE.md) | Décision produit, deux parcours, exigences et ordre de réalisation |
| [Passation](docs/HANDOFF.md) | État du travail, à lire en premier |
| [Document de référence maître](docs/reference/NEXTTRANSIT_DOCUMENT_REFERENCE_MAITRE_v1.0_12.2027.md) | Référence du projet |
| [Plan de développement](docs/gate-0/PLAN_DE_DEVELOPPEMENT.md) | Étapes et accords |
| [Plan de transformation de l'expérience produit](docs/design/PLAN_TRANSFORMATION_EXPERIENCE_PRODUIT.md) | Navigation horizontale, identité visuelle, centre de commandement, phases et critères de validation ; proposition documentaire sans modification du code |
| [Audit initial de l'interface — P0](docs/design/AUDIT_INTERFACE_EXISTANTE_P0_20270102.md) | État factuel des routes, composants, navigation horizontale, langues, écrans de référence et contrôles navigateur restant à effectuer |
| [Qualification Valhalla 3.39](infra/routing/README.md) | Essai préalable, réseau Docker interne, rapport des vingt trajets |
| [Suivi du cadrage](docs/gate-0/GATE_0_DOSSIER_DE_SUIVI.md) | Décisions et livrables |
| [Schéma du noyau](docs/gate-0/01-schema-noyau.md) | Données |
| [Glossaire](docs/gate-0/02-glossaire-fr-ar-en.md) | Trois langues |
| [Modèle de menace](docs/gate-0/03-modele-de-menace.md) | Sécurité |
| [Données personnelles et matrice légale](docs/gate-0/04-donnees-personnelles-et-matrice-legale.md) | Conformité |
| [Dépendances](docs/gate-0/05-dependances.md) | Versions et licences |
| [Essai de l'ancien MVP](docs/gate-0/06-essai-ancien-mvp.md) | Défauts à ne pas refaire |
| [Essai de la pile](docs/gate-0/07-essai-de-la-pile.md) | Versions retenues |
| [Règles du moteur](docs/gate-0/08-regles-du-moteur.md) | Règles prévues, règles croisées du MVP, réserve |
| [Décisions d'architecture](docs/adr/README.md) | ADR |
| [Installation historique du serveur d'essai](infra/trial/README.md) | Documentation historique ; ne définit plus la cible de déploiement |
| [Système d'agents](docs/agents.md) | Qui écrit, qui contrôle |
| [Cadre qualité, validation et preuves de confiance](docs/quality/QUALITY_VALIDATION_TRUST_FRAMEWORK.md) | Tests, preuves reproductibles, limites et communication commerciale |

## Règles de déploiement

- Ne pas modifier manuellement le code sur le VPS.
- Ne pas réinitialiser les bases, volumes ou services existants pour appliquer la nouvelle cible.
- Auditer les changements d'infrastructure et sauvegarder avant toute opération risquée.
- Déployer uniquement un commit identifié après les contrôles requis.
- Ne pas annoncer une fonction opérationnelle avant validation de son parcours complet.
