# Essai de la pile technique (livrable 9)

| Champ | Valeur |
|---|---|
| Date | 20/12/2026, en local, conteneurs sur E |
| Accord | Téléchargement des trois images accepté le 20/12/2026 |
| Résultat | **Réussi.** PostgreSQL 19 est retenu ; le repli sur 18 n'est pas nécessaire |
| État | À signer par Redha |

## 1. Versions exactes essayées

| Composant | Version | Image figée |
|---|---|---|
| PostgreSQL, PostGIS | 19.0, 3.7.0 | `postgis/postgis@sha256:1052936115a52e738342c49d26b1e3904394ff823754bc984b927aead0fb2e9f` |
| Valkey | 9.1.5 | `valkey/valkey@sha256:032c1b5d24d87497ad29fb4aeaad05205cf04a3659fa2971fb7a0c33644e6fee` |
| Node.js | 26.15.1 | `node@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33` |
| TypeScript | 6.0.3 | — |

## 2. Résultats

| N° | Essai | Résultat |
|---|---|---|
| 1 | PostgreSQL 19, extension PostGIS, `uuidv7()` | Réussi |
| 2 | Isolation : lecture, modification, écriture au nom d'un autre, liaison croisée | Réussi |
| 3 | Contexte non partagé sur une connexion réutilisée ; 50 transactions mêlées sur 5 connexions | Réussi |
| 4 | Migrations `dbmate` depuis plusieurs dossiers, sur base vide puis sur base restaurée | Réussi |
| 5 | BullMQ et Valkey : 200 tâches, relances, échec définitif, doublon refusé, répétition | Réussi |
| 6 | API NestJS et site Next.js sous Node 26 et TypeScript 6 ; trois langues, arabe de droite à gauche | Réussi |
| 7 | Sauvegarde, puis restauration sur un serveur neuf : mêmes lignes, mêmes droits, mêmes politiques | Réussi après correction (partie 3) |
| 8 | Fonctions étroites ; `nt_auth` ne lit aucune table | Réussi |
| 9 | Projection supprimée puis reconstruite à l'identique (E-04) | Réussi |
| 10 | Construction à neuf avec les versions figées, scripts d'installation bloqués | Réussi |

**Contre-épreuve.** La RLS a été coupée exprès sur une table : 6 des 17 essais de base échouent. Les essais voient donc bien une fuite.

## 3. Ce que l'essai a corrigé

| Constat | Correction |
|---|---|
| La sauvegarde échouait : `nt_backup` n'avait pas le droit de lire la table des migrations | Rôle `pg_read_all_data`, en lecture seule. Il couvre aussi les futures tables ; l'écriture reste refusée |
| Les rôles ne sont pas dans la sauvegarde d'une base | Ils sont recréés par un script avant la restauration, à inclure dans la procédure |
| `@types/pg` et `reflect-metadata` manquaient à la liste | Ajoutés à `05-dependances.md` |

## 4. À savoir

- `npm audit` sur ce jeu : deux alertes de gravité basse, dans l'outil de construction de NestJS seulement.
- Quelques paquets d'images amenés par Next.js (`sharp`, `libvips`) sont sous LGPL. À accepter par Redha, ou à exclure.
- Les bibliothèques pèsent environ 500 Mo sur le disque une fois installées.

## 5. Non essayé

SeaweedFS, envoi d'e-mails, antivirus, OpenTelemetry, Playwright, charge, coupure réseau, vrais téléphones, arrêt brutal de la base.

Les scripts sont dans `essai-pile/`. Ils ne contiennent que des données fictives et ne sont pas du code du produit.
