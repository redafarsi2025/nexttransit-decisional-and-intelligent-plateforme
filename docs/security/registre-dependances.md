# Registre des dépendances

Paquets installés directement par le dépôt, et leur raison d'être (document maître, §32.6). `pnpm verify` refuse un paquet direct absent de ce registre ou de `docs/gate-0/05-dependances.md`. Les versions exactes, y compris celles des paquets indirects, sont dans `pnpm-lock.yaml`.

## Dans le produit

| Paquet | Version | Licence | Dépôt source | Usage |
|---|---|---|---|---|
| `@nestjs/common`, `@nestjs/core`, `@nestjs/platform-fastify` | 12.7.3 | MIT | github.com/nestjs/nest | API |
| `rxjs` | 7.8.2 | Apache-2.0 | github.com/reactivex/rxjs | Demandé par NestJS |
| `reflect-metadata` | 0.2.2 | Apache-2.0 | github.com/rbuckton/reflect-metadata | Demandé par NestJS |
| `next` | 16.5.3 | MIT | github.com/vercel/next.js | Site |
| `react`, `react-dom` | 19.3.1 | MIT | github.com/react/react | Site |
| `next-intl` | 4.17.4 | MIT | github.com/amannn/next-intl | Trois langues |
| `zod` | 4.6.7 | MIT | github.com/colinhacks/zod | Contrats vérifiés à l'exécution |
| `pg` | 8.23.1 | MIT | github.com/brianc/node-postgres | Connexion à la base, par `packages/database` seulement ; préparation et contrôle de la base |
| `kysely` | 0.29.10 | MIT | github.com/kysely-org/kysely | Requêtes typées et transactions, par `packages/database` seulement |
| `@aws-sdk/client-s3` | 3.1194.0 | Apache-2.0 | github.com/aws/aws-sdk-js-v3 | Interface S3 du stockage des pièces jointes, par `modules/evidence` seulement ; il ne joint que notre serveur |
| `bullmq` | 6.9.0 | MIT | github.com/taskforcesh/bullmq | Files de tâches. Son accélérateur natif facultatif, `msgpackr-extract`, n'est pas construit |
| `ioredis` | 6.2.0 | MIT | github.com/redis/ioredis | Connexion de l'API et du worker à Valkey |
| `@node-rs/argon2` | 2.2.2 | MIT | github.com/napi-rs/node-rs | Empreinte des mots de passe (Argon2id), par `modules/identity` seulement |
| `nodemailer` | 10.6.8 | MIT-0 | github.com/nodemailer/nodemailer | Envoi des e-mails par SMTP, par le worker seulement. Accord du 20/12/2026 |
| `uqr` | 0.1.3 | MIT | github.com/unjs/uqr | QR code du lien `otpauth://` à l'activation du second facteur, calculé dans le navigateur : le secret ne part vers aucun service. Aucune dépendance indirecte. Accord écrit de Redha du 21/12/2026. Depuis la mission 3.8, dessine aussi les étiquettes des équipements |
| `idb` | 8.0.4 | ISC | github.com/jakearchibald/idb | IndexedDB du navigateur, avec des promesses et des types : saisies gardées sans réseau (mission 3.8). Prévue par `docs/gate-0/05-dependances.md`. Aucune dépendance indirecte |
| `maplibre-gl` | 6.23.0 | BSD-3-Clause | github.com/maplibre/maplibre-gl-js | Dessine la carte des sites dans le navigateur (mission 3.40). Prévu par `docs/gate-0/05-dependances.md`. Son fil de calcul est servi par le site ; il ne demande rien à un autre serveur |
| `@protomaps/basemaps` | 5.7.2 | BSD-3-Clause | github.com/protomaps/basemaps | Style du fond de carte : couleurs, routes, noms en trois langues (mission 3.40) |
| `pmtiles` | 4.5.0 | BSD-3-Clause | github.com/protomaps/PMTiles | L'API y lit les morceaux du fond de carte, dans un fichier gardé sur notre serveur (mission 3.40) |

**Polices (fichiers, pas des paquets) :** IBM Plex Sans et IBM Plex Sans Arabic, graisses 400, 500 et 600, licence SIL OFL 1.1 (`apps/web/src/app/fonts/`, avec `LICENSE-IBM-Plex.txt`). Prévues par `docs/gate-0/05-dependances.md` et reprises de l'ancien dépôt selon la fiche 3.3 du Gate 0. Servies par le site, sans appel externe.

## Pour construire et contrôler

| Paquet | Version | Licence | Dépôt source | Usage |
|---|---|---|---|---|
| `typescript` | 6.0.3 | Apache-2.0 | github.com/microsoft/TypeScript | Langage (ADR-025) |
| `turbo` | 2.11.17 | MIT | github.com/vercel/turborepo | Ordre et cache des constructions |
| `dbmate` | 2.39.0 | MIT | github.com/amacneil/dbmate | Migrations (ADR-016) |
| `vitest` | 5.1.2 | MIT | github.com/vitest-dev/vitest | Essais |
| `testcontainers` | 12.2.3 | MIT | github.com/testcontainers/testcontainers-node | Base et Valkey neufs pour les essais |
| `fake-indexeddb` | 6.2.9 | Apache-2.0 | github.com/dumbmatter/fakeIndexedDB | Essais seulement : une base IndexedDB en mémoire pour essayer ce que le téléphone garde (mission 3.8). Aucune dépendance, jamais livrée. Décidé par Claude sur délégation |
| `eslint`, `@eslint/js` | 10.17.0, 10.0.1 | MIT | github.com/eslint/eslint | Style de code |
| `typescript-eslint` | 8.76.0 | MIT | github.com/typescript-eslint/typescript-eslint | Règles qui lisent les types |
| `dependency-cruiser` | 18.9.1 | MIT | github.com/sverweij/dependency-cruiser | Frontières entre modules |
| `@types/node`, `@types/pg`, `@types/react`, `@types/react-dom` | 26.6.12, 8.23.1, 19.3.4, 19.3.0 | MIT | github.com/DefinitelyTyped/DefinitelyTyped | Types (compagnons autorisés) |
