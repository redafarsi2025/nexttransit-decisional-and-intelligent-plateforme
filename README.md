# NextTransit Decision Intelligence

Plateforme d'intelligence opérationnelle et décisionnelle, multi-tenant et multi-activité, avec ou sans télématique.

**État au 31/12/2026 : étapes 0, 1 et 2 terminées ; étape 3 en cours. Les missions 3.46 à 3.49 et les deux parties de la 3.44 (Flespi puis Traccar) sont fusionnées dans `main`. Les validations indépendantes et visuelles encore ouvertes sont recensées dans [Passation](docs/HANDOFF.md) et les fiches de mission. La prochaine mission de l'ordre approuvé est la 3.39 (distances par la route, essai mesuré d'abord).**

## Démarrer sous Windows

Il faut Docker Desktop lancé, Git, et pnpm 11 (`npm install --global pnpm@11.25.0`). Node 26 est téléchargé par pnpm : la version installée sur l'ordinateur ne compte pas.

```powershell
git clone <adresse du dépôt> nexttransit ; cd nexttransit
pnpm install
pnpm db:init
pnpm dev
```

`pnpm db:init` crée les mots de passe du poste dans `.env`, démarre PostgreSQL, Valkey et une boîte d'e-mails d'essai, puis applique les migrations. Il peut être relancé.

| Service | Adresse |
|---|---|
| Site | http://127.0.0.1:3100 |
| API | http://127.0.0.1:3101/health |
| E-mails d'essai (Mailpit) | http://127.0.0.1:8026 |
| PostgreSQL, Valkey | 127.0.0.1:5442, 127.0.0.1:6392 |

Sur le poste, aucun e-mail ne part : Mailpit les garde. Ailleurs, `SMTP_URL` et `MAIL_FROM` règlent l'envoi, en TLS obligatoire ; sans eux, chaque envoi échoue en le disant.

pnpm range ses paquets sur le disque du dépôt. Son cache va sur C : pour l'éviter, définir la variable `pnpm_config_cache_dir`.

## Commandes

| Commande | Effet |
|---|---|
| `pnpm verify` | Tous les contrôles, avec un résumé. Docker doit tourner. Obligatoire avant toute livraison |
| `pnpm test` | Les essais seuls, sur la version déjà construite (`pnpm build`) |
| `pnpm demo:load`, `demo:reset`, `demo:remove` | Ajoute, remet à neuf ou retire trois clients fictifs pour montrer les écrans ([mode d'emploi](docs/missions/donnees-de-demonstration.md)) |
| `pnpm db:migrate` | Applique les migrations en attente |
| `pnpm db:seal` | Enregistre l'empreinte d'une nouvelle migration. Une migration publiée ne change plus |

Une nouvelle table se déclare dans `database/isolation.json`, dans la même livraison ([base de données](database/README.md)).

## Documents

| Document | Rôle |
|---|---|
| [Passation](docs/HANDOFF.md) | Où en est le travail, à lire en premier |
| [Document de référence maître](docs/reference/NEXTTRANSIT_DOCUMENT_REFERENCE_MAITRE_v1.0_12.2027.md) | Seule référence du projet |
| [Plan de développement](docs/gate-0/PLAN_DE_DEVELOPPEMENT.md) | Étapes et accords |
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
| [Serveur d'essai](infra/trial/README.md) | Installer l'application sur un serveur, avec des données fictives |
| [Système d'agents](docs/agents.md) | Qui écrit, qui contrôle |
| [Cadre qualité, validation et preuves de confiance](docs/quality/QUALITY_VALIDATION_TRUST_FRAMEWORK.md) | Tests, preuves reproductibles, limites et communication commerciale |
