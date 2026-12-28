# Dépendances, versions et licences (livrable 7)

Versions et licences relevées le 19/12/2026 dans le registre npm et sur Docker Hub. La licence est celle **déclarée par l'éditeur** ; l'analyse des dépendances indirectes sera faite par l'outil de contrôle à l'étape 1. Une dépendance absente de cette liste ne s'installe pas sans accord de Redha.

## 1. Constat qui change un choix

**TypeScript reste en 6.0, pas en 7.1.** La version 7.1.2 est la plus récente, mais l'outil de NestJS 12 demande `~6.0.2`, `@nestjs/swagger` accepte 5.5 à 6, et `typescript-eslint` s'arrête avant 6.1. Passer en 7 maintenant casserait la construction et les contrôles.

## 2. Base et services

| Composant | Version visée | Licence | Image | Taille à télécharger | Étape |
|---|---|---|---|---:|---|
| PostgreSQL et PostGIS | 19 et 3.7 | PostgreSQL ; GPL-2.0 pour PostGIS | `postgis/postgis:19-3.7` | 241 Mo | 0 |
| Repli | 18 et 3.7 | Idem | `postgis/postgis:18-3.7` | 240 Mo | Seulement si l'essai échoue |
| Valkey | 9.1 | BSD-3-Clause | `valkey/valkey:9.1-alpine` | 18 Mo | 0 |
| Node.js | 26 LTS | MIT | `node:26-alpine` | 60 Mo | 0 |
| Boîte d'e-mails de test | 1.35.1, accord du 20/12/2026 | MIT | `axllent/mailpit@sha256:1f1a10999bb1ff72519f4d2693b1e08d878dd90f3beeb6abb5ecf1889f960721` | 15 Mo | 1 |
| Caddy, relais du **serveur d'essai** seulement | 2.11.9 ; **accord à donner avec la demande de fusion qui l'ajoute** | Apache-2.0 | `caddy@sha256:003a97808e781aa9f7e75cc2f43d34d461099031faf5e20faefb9f61126836f0` | 25 Mo | Essais |
| SeaweedFS, pièces jointes | 4.59, mission 3.36, ADR-009 | Apache-2.0 | `chrislusf/seaweedfs@sha256:99e4fa17c0e5e449e75faa67957a6216b4c342f9c5ab868474c25d5f028c3aef` | 301 Mo | 3 |
| ClamAV, antivirus | 1.5.5, mission 3.36, accord du 27/12/2026 | GPL-2.0, service séparé et non modifié | `clamav/clamav@sha256:46eb6eaa5c37f92e472b9347090a5bb09f6d2ed57a0fce36af0843ddea98eddd` | 160 Mo | 3 |
| Traccar | 6.18.1 | À archiver avec la version | `traccar/traccar:6.18.1` | 216 Mo | 3.44 |
| Valhalla (distances, trajets GPS) | 3.9.3, à figer après l'essai | MIT ; contient GEOS, LGPL-2.1 : **accord de Redha à donner** | `ghcr.io/valhalla/valhalla:3.9.3` | 249 Mo | 3.39 |

Tailles compressées ; l'espace occupé sur le disque est plus grand. **L'essai de l'étape 0 demande environ 320 Mo.** PostGIS n'est utile qu'avec les cartes et la télématique ; le prendre dès le départ évite un changement d'image plus tard.

## 3. Bibliothèques

| Usage | Paquet | Version | Licence |
|---|---|---|---|
| Langage | `typescript` | **6.0.3** | Apache-2.0 |
| Monorepo | `turbo` avec pnpm 11 | 2.11.17 | MIT |
| Web | `next`, `react`, `react-dom` | 16.5.3, 19.3.1, 19.3.1 | MIT |
| Langues | `next-intl` | 4.17.4 | MIT |
| Styles | `tailwindcss` | 4.3.5 | MIT |
| API | `@nestjs/core`, `@nestjs/common`, adaptateur HTTP `@nestjs/platform-fastify`, `@nestjs/swagger` | 12.7.3 pour les trois premiers, 12.1.3 | MIT |
| Demandés par NestJS | `rxjs`, `reflect-metadata` | 7.8.2, 0.2.2 | Apache-2.0 |
| Validation | `zod` | 4.6.7 | MIT |
| Accès à la base | `pg`, `kysely`, `@types/pg` | 8.23.1, 0.29.10, 8.23.1 | MIT |
| Migrations | `dbmate` | 2.39.0 | MIT |
| Files de tâches | `bullmq`, `ioredis` | 6.9.0, 6.2.0 | MIT |
| Mots de passe | `@node-rs/argon2` | 2.2.2 | MIT |
| Envoi d'e-mails (accord du 20/12/2026) | `nodemailer` | 10.6.8 | MIT-0 |
| Stockage S3 | `@aws-sdk/client-s3` | 3.1194.0 | Apache-2.0 |
| Hors ligne | `idb` | 8.0.4 | ISC |
| QR code du second facteur, dessiné dans le navigateur (accord écrit de Redha du 21/12/2026) | `uqr` | 0.1.3 | MIT |
| Journaux | `pino` | 10.4.0 | MIT |
| Traces | `@opentelemetry/sdk-node` | 0.303.0 | Apache-2.0 |
| Tests | `vitest`, `fast-check`, `testcontainers` | 5.1.2, 5.0.1, 12.2.3 | MIT |
| Tests | `fake-indexeddb` (décidé par Claude sur délégation le 28/12/2026, mission 3.8, à revoir par Redha) | 6.2.9 | Apache-2.0 |
| Parcours navigateur | `@playwright/test` | 1.66.1 | Apache-2.0 |
| Qualité | `eslint`, `typescript-eslint`, `dependency-cruiser` | 10.17.0, 8.76.0, 18.9.1 | MIT |
| Cartes (3.40) | `maplibre-gl` | 6.23.0 | BSD-3-Clause |
| Cartes (3.40), décidé par Claude sur délégation le 28/12/2026, à revoir par Redha | `pmtiles`, `@protomaps/basemaps` (style) | 4.5.0, 5.7.2 | BSD-3-Clause |

**Cartes, sans autre paquet :** `@mapbox/mapbox-gl-rtl-text`, envisagé pour l'arabe, n'est pas installé : `maplibre-gl` 6 écrit l'arabe lui-même. L'image Docker `protomaps/go-pmtiles` (BSD-3-Clause), figée par son empreinte dans `infra/map/source.json`, découpe le fond de carte ; elle ne tourne pas avec l'application.

**Polices :** IBM Plex Sans et IBM Plex Sans Arabic, SIL OFL 1.1, servies localement avec leur licence.

**Choix à faire avant l'étape concernée, avec accord de Redha :** bibliothèque décimale (étape 1, ADR-020), envoi d'e-mails (étape 1), antivirus des fichiers (étape 1, §30.8), production de PDF (étape 3).

**Compagnons autorisés :** les paquets `@types/*` d'une dépendance de la liste et `@eslint/js` 10.0.1 (MIT). Chacun est inscrit au registre de la livraison.

**Exclu :** `sharp` et `libvips`, facultatifs dans Next.js et sous LGPL. Les images sont servies sans ce traitement.

## 4. Points à surveiller

| Point | Raison | Suite |
|---|---|---|
| `exceljs` | Version ancienne ; `npm audit` signale une faille haute par une dépendance (`unzipper`) | **Ne pas l'installer.** L'import XLSX reste prévu en H1 (§9.1) : CSV à l'étape 1, XLSX avant le premier client réel (plan, étape 5), avec un lecteur choisi et accepté |
| `@nestjs/cli` | `npm audit` signale `minimatch`, gravité basse | Outil de construction seulement ; corrigé par une version forcée ou accepté par écrit |
| Toute dépendance en faille ou abandonnée | E-03, §32.6 | Analyse à chaque envoi ; faille haute : correction, remplacement ou exception datée signée par Redha ; le code passe par une interface interne pour pouvoir changer |
| Valhalla | GEOS, sous LGPL, est nécessaire à sa construction ; l'image PostGIS le contient déjà | Service séparé et non modifié. Ne pas installer `@valhallajs/valhallajs`, qui l'intégrerait à notre code |
| Fond de carte Protomaps (3.40) | Extrait de l'Algérie, à copier chez nous : l'éditeur déconseille l'appel direct et ne garde les versions quotidiennes qu'une semaine | `pnpm map:fetch` découpe et garde un fichier daté, hors du dépôt : 240 Mio jusqu'au niveau 14, mesurés le 28/12/2026. Mode d'emploi : `infra/map/README.md` |
| Données OpenStreetMap | Licence ODbL | Mention « © OpenStreetMap » avec lien ; données non modifiées, sinon la version modifiée doit pouvoir être fournie |
| PostGIS | Licence GPL | Utilisé comme service séparé ; obligations à confirmer avant toute distribution d'image |
| Flyway | Licence de l'édition gratuite et prise en charge de PostgreSQL 19 non confirmées le 19/12/2026 | Écarté au profit de `dbmate` |
| BullMQ avec Valkey 9.1 | Compatibilité à prouver sur la version exacte | Essai de l'étape 0 |
| Node 26 | L'ordinateur utilise Node 24.18 | Essai dans une image, puis version figée |

## 5. L'essai de la pile (livrable 9)

**Réussi le 20/12/2026 :** résultats dans `07-essai-de-la-pile.md`.

Réussi seulement si tout ce qui suit passe sur les versions exactes :

1. PostgreSQL 19 démarre, crée `postgis`, `uuidv7()` répond.
2. Un rôle sans privilège ne lit aucune ligne sans contexte, et seulement les siennes avec contexte.
3. Deux transactions successives sur la même connexion ne partagent pas le contexte.
4. Une migration s'applique sur une base vide, puis sur une base restaurée.
5. BullMQ exécute, rejoue et met en échec une tâche avec Valkey.
6. Une API NestJS et une page Next.js se construisent sous Node 26 avec TypeScript 6.
7. Sauvegarde puis restauration avec RLS conservée.
8. Les fonctions étroites répondent, et `nt_auth` ne lit aucune table directement.
9. Une projection est supprimée puis reconstruite à l'identique depuis le journal d'événements (E-04).
10. Tout se construit depuis un dépôt cloné à neuf, avec les versions figées.

Si un point échoue à cause de PostgreSQL 19, le même essai est refait sur 18.
