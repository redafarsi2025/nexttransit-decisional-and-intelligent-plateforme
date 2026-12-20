# Passation

État au 20/12/2026, 18 h, heure d'Alger. Le travail passe de l'ordinateur du porteur au cloud. **GitHub est la référence.** À mettre à jour à la fin de chaque mission ; garder ce fichier court.

## Où en est-on

| Mission | État |
|---|---|
| 1.1 Structure, 1.2 Organisations et rôles | Fusionnées dans `main` (demandes 1 et 2) |
| 1.3 Connexion, partie serveur | Branche `etape-1/connexion` : **écrite, pas encore contrôlée ni fusionnée** |
| 1.3b Second facteur et écrans en trois langues | À faire. Fiche à écrire |
| 1.4 Langues ; 1.5 Journal des événements avec 1.7 Contrats gelés ; 1.6 Import CSV et pièces jointes | À faire, une fiche et une demande de fusion chacune |

## Ce qui reste de la 1.3

1. `pnpm verify` sur le dernier commit. Il a réussi (12 contrôles, 466 essais d'isolation) sur `929bedc` ; deux vérifications ajoutées ensuite à `tests/isolation/accounts.test.ts` ont passé seules, sans contrôle de style.
2. `pnpm db:init` deux fois de suite sur une base déjà migrée : les ajouts de `tools/db-init.ts` au fichier `.env` et le service Mailpit de `compose.yaml` n'ont jamais été essayés ainsi.
3. **Relecture, puis contrôle séparé** par un agent qui n'a pas écrit le code : il reçoit la fiche et la branche, pas de conclusion. Ni l'une ni l'autre n'est faite.
4. Corrections, demande de fusion, accord du porteur.

Points à regarder au contrôle :

- le worker crée le jeton au moment de l'envoi, pour qu'il ne passe jamais par la file ; il a donc aussi la connexion `nt_auth` (à accepter ou non) ;
- durées et limites de tentatives : hypothèses, réunies dans un seul fichier ;
- Valkey coupé juste après l'écriture : e-mail perdu et réponse 503, alors que le changement est fait ;
- derrière un proxy, tout le monde aurait la même adresse réseau pour les limites : à régler avant toute mise en ligne ;
- les jetons et sessions expirés ne sont jamais effacés ;
- une identité désactivée compte encore comme dernier administrateur ;
- la durée de réponse pour une adresse connue ou inconnue n'est pas mesurée ;
- les e-mails mènent à `/signup`, `/recovery`, `/invitation` et `/login`, pages à créer en 1.3b.

## Travailler sans Windows

Linux, Docker en marche, pnpm 11.25.0. pnpm fournit lui-même Node 26.15.1.

```bash
npm install --global pnpm@11.25.0   # hors du dépôt
pnpm install --frozen-lockfile
pnpm verify                          # tout contrôler ; 5 à 10 minutes
pnpm db:init && pnpm dev             # seulement pour voir le produit tourner
```

- `pnpm verify` démarre ses propres conteneurs et n'a besoin ni de `.env` ni de `db:init`. Docker télécharge au premier essai les images figées de PostGIS, Valkey et Mailpit.
- **Sans Docker**, les essais d'isolation ne tournent pas : seuls `pnpm build`, `pnpm turbo run typecheck`, `pnpm lint` et `pnpm vitest run --project tests` donnent une réponse (ce dernier peut aussi contenir des essais qui demandent Docker). La preuve vient alors du contrôle « verify » de la demande de fusion, sous Linux. Ne pas écrire qu'un essai a réussi s'il n'a pas tourné.
- `.env` n'est pas dans Git. `pnpm db:init` en crée un nouveau.
- Un seul essai : `pnpm build`, puis `pnpm vitest run --project isolation tests/isolation/accounts.test.ts`. Les essais lisent `dist` : construire avant.

## Conventions

- Référence du produit : `docs/reference/`. Elle ne change plus d'édition : un écart s'écrit dans `docs/gate-0/GATE_0_DOSSIER_DE_SUIVI.md`.
- Une mission : une fiche courte dans `docs/missions/`, une branche, un agent qui écrit, un contrôle séparé, une demande de fusion. Méthode : `docs/agents.md`.
- Lire la fiche et les sections citées, pas tout le document maître.
- Essai d'abord pour une règle de sécurité ; retirer ensuite la règle et voir l'essai échouer.
- Aucune donnée, valeur par défaut ou témoignage inventé. Textes en français, arabe et anglais, français par défaut.
- Une dépendance ou une image absente de `docs/gate-0/05-dependances.md` demande l'accord du porteur. Accordés : Nodemailer et Mailpit, le 20/12/2026.
- **Accord du porteur obligatoire** pour fusionner dans `main`, déployer, supprimer, payer, envoyer un vrai message. Un contrôle vert ne le remplace pas.
- Une seule session écrit dans une branche à la fois.

## Pièges

- `nt_owner` est soumis à la RLS : un `UPDATE` de rattrapage dans une migration touche 0 ligne sans erreur (`database/README.md`).
- Politiques : `NULLIF(current_setting('app.tenant_id', true), '')::uuid`, sinon une connexion réutilisée échoue.
- Prendre `lockTenant` **avant** de vérifier un droit, pour toute écriture d'accès ou d'organisation. L'oublier a été le défaut important de la 1.2.
- Toute table, vue, fonction ou droit se déclare dans `database/isolation.json`, avec un essai à deux clients.
- Une migration déjà dans `main` ne change plus. Après une retouche permise : `pnpm db:seal`.
- Aucune table partitionnée pour l'instant : incompatible avec `UNIQUE (tenant_id, id)`.
- Une permission de lecture finit par `.read` ; elle ouvre aussi les sites fermés, qui se lisent mais ne se modifient plus.
- Sous Windows avec Git Bash : `MSYS_NO_PATHCONV=1` devant `docker` seulement ; exporté, il casse `pnpm`.

## Questions ouvertes

- **Redha (sécurité) :** qui tient la liste de l'équipe de support ? Les durées et limites de la 1.3 conviennent-elles ? Le worker peut-il avoir la connexion `nt_auth` ?
- **Akram (métier) :** la correspondance des rôles et permissions convient-elle ? Faut-il plusieurs niveaux de région ? Le nom d'un membre parti reste-t-il visible dans l'historique (proposé : oui) ? Demander la langue de l'entreprise à l'inscription, au lieu du français d'office ?
- **Avant un client réel :** second facteur, fournisseur d'e-mails, formalités ANPDP et matrice légale, relecteurs arabe et anglais. Voir aussi « Limites connues » dans `docs/security/matrice-isolation.md`.
- **Choix à soumettre le moment venu :** bibliothèque décimale, antivirus, SeaweedFS (ADR-009).
