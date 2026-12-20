# Matrice d'isolation (document maître, §33.4)

Les essais sont dans `tests/isolation/` et tournent à chaque `pnpm verify` sur une base neuve. Un seul échec bloque.

| Scénario du §33.4 | État | Essai, ou livraison qui l'apportera |
|---|---|---|
| Lecture croisée sur les tables critiques | Couvert pour les 7 tables d'un client qui existent | `tables.test.ts`, « aucune fuite entre deux clients », avec `nt_app` et `nt_worker` |
| Écriture, modification et suppression croisées | Couvert pour les mêmes tables, clés étrangères comprises | `tables.test.ts` ; `authorization.test.ts`, « clients croisés » |
| Export CSV et JSON | **Non couvert : aucun export n'existe** | Première livraison avec un export ; export d'un client à l'étape 5 |
| Accès aux fichiers | **Non couvert : aucun fichier n'est stocké** | Étape 1, livraison 6 (import et pièces jointes) |
| Recherche, index, cache et clés | **Non couvert : ni recherche, ni cache** | Livraison qui ajoute le premier |
| Tâches de A vers B | Couvert | `jobs.test.ts`, avec BullMQ et Valkey réels |
| Réutilisation d'une connexion entre clients | Couvert | `jobs.test.ts`, une seule connexion pour toutes les tâches ; `tenantLeaks`, « lecture après une transaction terminée » |
| Correspondance Traccar et appareil inconnu | **Hors du premier lot** | Après la première mise en service |
| Falsification de `tenant_id` | Couvert dans la base et les tâches ; **aucune route HTTP n'existe** | `authorization.test.ts`, « client falsifié » ; `jobs.test.ts` ; routes à l'étape 1, livraison 3 |
| Accès par un rôle privilégié non autorisé | Couvert pour les rôles de la base et ceux du client | `authorization.test.ts`, « rôles de la base » et « élévation » ; `catalog.test.ts` |
| Accès support expiré ou révoqué | Couvert | `authorization.test.ts`, « accès support » |
| Accès support visible dans un journal | **Non couvert : le journal n'existe pas** | Étape 1, livraison 5 (journal des événements) |

## Les règles et l'endroit où elles sont tenues

| Règle | Où |
|---|---|
| Un client ne voit que ses lignes | Politique de chaque table, contexte posé par `withTenant` seulement |
| Un rôle vaut pour son nœud et ses descendants ; dates, client et appartenance relus à chaque décision | `modules/identity/src/authorization.ts` |
| Un nœud terminé, avec ce qu'il contient, se lit encore mais ne se modifie plus (décision du 20/12/2026) | `modules/identity/src/authorization.ts` |
| Personne ne donne plus que ce qu'il a, ni ne change ses propres droits | `modules/identity/src/administration.ts` |
| Un client garde un administrateur actif, sans échéance, sur tout le client | Déclencheurs `iam.keep_tenant_admin` |
| Une attribution terminée ou un accès révoqué ne se rouvre pas | Déclencheurs `iam.refuse_change` |
| Un accès support dure 72 heures au plus | Contrainte de `iam.support_access_grant` |
| Aucune boucle dans l'arbre | Le type du parent est vérifié par la clé étrangère de `org.org_node` |

## Ajouter une permission

Une migration l'ajoute à `iam.permission` et aux rôles voulus, **dont `TENANT_ADMIN`** : il ne peut donner un rôle que s'il en a toutes les permissions. Elle s'ajoute aussi à la liste de `modules/identity/src/authorization.ts`. Son nom finit par `.read` si elle ne fait que lire, et seulement dans ce cas : une permission de lecture ouvre aussi les nœuds terminés. Un essai refuse un écart.
