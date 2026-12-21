# Passation

État au 20/12/2026, 18 h, heure d'Alger. Le travail passe de l'ordinateur du porteur au cloud. **GitHub est la référence.** À mettre à jour à la fin de chaque mission ; garder ce fichier court.

## Où en est-on

| Mission | État |
|---|---|
| 1.1 Structure, 1.2 Organisations et rôles | Fusionnées dans `main` (demandes 1 et 2) |
| 1.3 Connexion, partie serveur | Demande de fusion 3, branche `claude/project-thread-oyzqp0` (reprend `etape-1/connexion`) : contrôlée, corrigée, **en attente de l'accord du porteur** |
| 1.3b Second facteur et écrans en trois langues | À faire. Fiche à écrire |
| 1.5 Journaux (audit, carnet 18-07, événements) et 1.7 Contrats | Demande de fusion 6, branche `claude/project-thread-dxausr` ; fiche `docs/missions/1.5-1.7-journal-et-contrats.md`. Contrats **à accepter par Redha** |
| 1.4 Langues | À faire, une fiche et une demande de fusion |
| 1.6 Import CSV | Branche `claude/project-thread-r8itil`, fiche `docs/missions/1.6-import.md`. Pièces jointes et XLSX reportés (écart n° 8 du dossier du Gate 0) |

## Ce qui reste de la 1.3

Contrôle séparé fait le 20/12/2026 : aucun défaut bloquant ; les deux importants (une personne pouvait fermer la connexion d'une autre ; durée de réponse sans essai) et les mineurs sont corrigés, avec contre-essais. Reste l'accord du porteur pour fusionner. Limites restantes : `docs/security/matrice-isolation.md`, « Limites connues ».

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
- Toute table d'un client porte le déclencheur `audit_row` (recette dans `database/README.md`), ou une raison dans `tests/isolation/journal.test.ts`. Son schéma a un propriétaire dans `database/owners.json`.
- Le client et l'acteur d'une transaction se posent seulement par `withTenant` : `set_config` et `app.*` sont refusés dans `modules/` et `apps/`. La base refuse un acteur qui n'est ni membre du client ni un accès support valide.
- Un module écrit ses événements par `recordEvent` et la consultation de données personnelles par `recordProcessing` (`packages/database`). Un nouveau contenu d'événement : `pnpm build && pnpm events:lock` ; une version verrouillée ne change plus.
- Une migration déjà dans `main` ne change plus. Après une retouche permise : `pnpm db:seal`.
- Aucune table partitionnée pour l'instant : incompatible avec `UNIQUE (tenant_id, id)`.
- Une permission de lecture finit par `.read` ; elle ouvre aussi les sites fermés, qui se lisent mais ne se modifient plus.
- Sous Windows avec Git Bash : `MSYS_NO_PATHCONV=1` devant `docker` seulement ; exporté, il casse `pnpm`.

## Questions ouvertes

- **Redha (sécurité) :** qui tient la liste de l'équipe de support ? Les durées et limites de la 1.3 conviennent-elles ? Le worker peut-il avoir la connexion `nt_auth` ?
- **Akram (métier) :** la correspondance des rôles et permissions convient-elle ? Faut-il plusieurs niveaux de région ? Le nom d'un membre parti reste-t-il visible dans l'historique (proposé : oui) ? Demander la langue de l'entreprise à l'inscription, au lieu du français d'office ?
- **Avant un client réel :** second facteur, fournisseur d'e-mails, formalités ANPDP et matrice légale, relecteurs arabe et anglais. Voir aussi « Limites connues » dans `docs/security/matrice-isolation.md`.
- **Choix à soumettre le moment venu :** bibliothèque décimale, antivirus, SeaweedFS (ADR-009).
