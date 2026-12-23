# Données de démonstration

Demande du porteur, 23/12/2026 : « il nous faut des données de démonstration à ajouter pour proposer à nos clients de voir les écrans en fonctionnement ».

## Ce que c'est

Trois clients fictifs, à côté de ceux de la base du poste, chacun avec six mois d'activité jusqu'à la veille du chargement :

- « DÉMO Transport (données fictives) », « DÉMO Logistique (données fictives) » et « DÉMO BTPH (données fictives) » ;
- sept comptes chacun, d'adresse `<fonction>@<transport|logistique|btph>.demo.invalid` : `admin`, `direction`, `finances`, `parc`, `atelier`, `technicien`, `conducteur` (en arabe) ;
- ses clients, fournisseurs, contrats ou chantiers, auxquels les dépenses se rattachent ;
- dix équipements actifs ou sortis, un brouillon, un relevé par semaine, les pleins, les salaires, les loyers et les réparations.

Tout est inventé et le dit : nom du client, des personnes, des sites, des fournisseurs, des fichiers, et code de chaque équipement (`DEMO-TR-03`), que presque chaque écran affiche. Aucune marque réelle, aucun nom de personne (loi 18-07). Le domaine `.invalid` n'existe pas : aucun e-mail ne peut partir vers quelqu'un. Les montants sont des exemples, pas des prix constatés.

## Sur le poste

Docker lancé, après avoir récupéré `main` :

```powershell
pnpm install
pnpm build
pnpm db:migrate
pnpm demo:load
```

| Commande | Effet |
|---|---|
| `pnpm demo:load` | Ajoute les trois clients fictifs, puis affiche les comptes et leur mot de passe. Moins d'une minute |
| `pnpm demo:reset` | Les remet à neuf, datés du jour. **À lancer avant chaque rendez-vous** |
| `pnpm demo:remove` | Les retire, sans toucher aux autres clients |

Le mot de passe commun est tiré au hasard sur le poste, gardé dans `.env` (`DEMO_PASSWORD`, modifiable) et recopié avec les comptes dans `comptes-demo.txt`. Ces deux fichiers sont ignorés par Git. `admin` demande en plus un second facteur, dont la clé et les codes sont dans ce fichier ; les autres comptes entrent avec le mot de passe seul.

Un compte n'a qu'un client : pour changer de secteur, se déconnecter et prendre le compte de l'autre secteur.

## Ce qui se montre

| Compte | À montrer |
|---|---|
| `direction` | Décisions : le dossier n° 3 attend un choix (réparer une troisième fois, remplacer, expertiser, ne rien faire) ; le n° 4 porte sur un contrat. Contrats : la dernière fiche attend sa confirmation, face au document signé. Dépenses : coût au kilomètre ou à l'heure, un équipement qui consomme un quart de plus. Disponibilité |
| `parc` | Parc, relevés (un relevé impossible en quarantaine), équipement sorti, brouillon. Import : `depenses-a-controler-demo.csv` attend, avec une dépense écrite deux fois, un prix au litre anormal, une dépense sur un équipement sorti et une ligne bloquante |
| `atelier` | Une anomalie signalée en arabe à trier, un ordre de travail à signer (n° 8) |
| `finances` | Dépenses de toute l'entreprise, réglages. Contrats : fiches, dépenses rattachées, un code sans fiche (`DEMO-CT-SANS-FICHE`) à créer |
| `conducteur` | Les mêmes écrans en arabe, de droite à gauche |

Au début d'un mois, « Mois en cours » est presque vide : choisir « Mois dernier ».

## Ce qui protège les vrais clients

- `demo:load` ne crée que des clients neufs ; aucun client existant n'est lu ni modifié. L'essai compare chaque ligne de chaque table avant et après.
- La commande refuse si `NODE_ENV` vaut `production`, ou si le site ou une seule connexion à la base ne désigne pas le poste. Rien dans l'application ne l'appelle. Limite : un tunnel ouvert sur ce poste vers une base distante ne se voit pas ; il faudrait aussi le mot de passe du superutilisateur de cette base dans `.env`.
- `demo:remove` ne reconnaît un client de démonstration qu'à son nom exact **et** à son fondateur fictif, que personne n'a invité. Il refuse tout si un compte de démonstration appartient aussi à un autre client.
- Un chargement interrompu par une erreur se retire seul. Coupé net (fenêtre fermée), il se nettoie par `pnpm demo:reset`.

## Comment

`tools/demo/` passe par l'API réelle, avec le compte de la bonne personne : aucune règle n'est contournée. Ensuite, les heures d'enregistrement de ce seul client sont reculées en superutilisateur, sinon six mois d'histoire sembleraient saisis à la même minute. Le journal d'audit, le journal des événements et les comptes gardent la vraie heure. Aucune migration, aucun contrat changé, aucune dépendance ajoutée.

**Ajouter un écran à la démonstration** (chaque mission qui apporte un écran) : un fichier dans `tools/demo/chapters/`, ajouté à `chapters/index.ts`. Un chapitre rend des histoires ; chaque `yield [jours, heure]` date les gestes qui le suivent. Les valeurs propres à un secteur vont dans `sectors.ts`. Compléter l'essai `tests/isolation/demo.test.ts` (« chaque écran montre des faits »). Si une mission ajoute un schéma dont les heures se voient à l'écran, l'ajouter à `datedSchemas` (`session.ts`).

Clients, fournisseurs, contrats et chantiers (3.24) : `chapters/contracts.ts`. Prochain chapitre : coût des jours d'arrêt (3.1).

**Contrôle séparé, 23/12/2026 :** aucun point bloquant, trois importants et quatre mineurs, tous corrigés. L'histoire se charge et reste dans l'ordre pour les sept jours de la semaine (essai).

## Défaut trouvé au passage

L'écran « Dépenses » répondait « Cette valeur n'est pas acceptée » dès qu'un client avait quelques centaines de dépenses : PostgreSQL lisait un mois (`2026-12`) comme un identifiant avant d'écarter la ligne. Corrigé dans `modules/assets/src/expense-costs.ts`. L'essai de la démonstration échoue si l'on remet l'ancienne requête.

## À confirmer

- **Akram :** les textes et les ordres de grandeur sont-ils crédibles pour un transporteur, un logisticien et une entreprise de travaux publics ? Tout est dans `sectors.ts`.
- **Relecteur arabe (O-35) :** les trois anomalies en arabe de `sectors.ts`.
