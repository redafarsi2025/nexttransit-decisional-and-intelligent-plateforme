# Base de données

| Fichier | Rôle |
|---|---|
| `roles.sql` | Rôles et droits sur la base. Lancé par un superutilisateur, avant les migrations |
| `migrations/<dossier>/<numéro>_<nom>.sql` | Migrations, lancées par `nt_owner`. Tout autre emplacement est refusé : dbmate l'ignorerait |
| `migrations.sha256.json` | Empreintes. Écrites par `pnpm db:seal` |
| `isolation.json` | Tout ce qui est permis : rôles, droits, portées, vues, fonctions. Le contrôle refuse tout écart, dans les deux sens |

Une table, une vue ou un droit s'ajoute à `isolation.json` dans la même livraison, avec un essai à deux clients (`tests/isolation/two-tenants.ts`).

Une clé étrangère d'une table hors client vers une table d'un client est refusée, sauf raison écrite dans `foreignKeyExceptions`. Rien ne permet de déclarer un droit ajouté sur `pg_catalog`, un droit sur un paramètre, une publication logique ou un objet large.

Les types de `packages/database/src/schema.ts` suivent les migrations : les mettre à jour dans la même livraison.

## Rattraper des données dans une migration

`nt_owner` est soumis à la RLS, car elle est forcée. Dans une migration, aucun client n'est posé : un `UPDATE` ou un `DELETE` sur une table d'un client touche **0 ligne, sans erreur**.

La façon correcte lève l'obligation pour le propriétaire seulement, puis la remet :

```sql
ALTER TABLE org.exemple NO FORCE ROW LEVEL SECURITY;
UPDATE org.exemple SET note = 'à vérifier' WHERE note IS NULL;
ALTER TABLE org.exemple FORCE ROW LEVEL SECURITY;
```

- dbmate exécute la migration dans une transaction : la table est verrouillée, personne ne voit l'état intermédiaire, et un échec annule tout. Ne jamais l'écrire avec `transaction:false`.
- Les autres rôles restent soumis à la RLS pendant l'opération.
- Si la dernière ligne est oubliée, le contrôle d'isolation refuse la livraison.

`tests/isolation/two-tenants.test.ts` exécute cet exemple tel quel.
