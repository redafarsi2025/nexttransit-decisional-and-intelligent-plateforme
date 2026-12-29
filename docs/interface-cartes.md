# Cartes colorées des écrans

Demande du porteur, 23/12/2026 : « Chaque page doit contenir des cartes colorié pour chaque section ».

> **Décision du porteur, 29/12/2026 : « Cartes sobres ».** La mission 3.46 remplacera le bandeau de couleur par une carte blanche, avec une petite icône à la couleur du sujet, sur tous les écrans à la fois. La couleur vive sera réservée aux urgences. Tant que la 3.46 n'est pas fusionnée, la règle ci-dessous s'applique telle quelle, et aucun écran ne change seul de style.

## Règle

- Chaque section d'un écran du produit est une carte : `<section {...card('money')} aria-labelledby="…">` (`apps/web/src/components/card.ts`). Le titre est le premier enfant direct : `h2`, `summary` d'un bloc repliable, ou `legend` d'un groupe de champs. Il devient le bandeau de couleur, avec son icône.
- La couleur dit **de quoi parle la section**, la même sur toutes les pages. Elle ne dit jamais un état : une alerte, un inconnu ou une HYPOTHÈSE garde sa pastille, son mot et son icône (§31.2, §31.8).
- Rien d'autre à écrire : fonds, tableaux, barres et sous-titres suivent la couleur (`globals.css`, « Cartes colorées »).

| Ton | Couleur | Sujet |
|---|---|---|
| `asset` | pétrole | équipements, classes, registre |
| `time` | bleu | compteurs, arrêts, durées, mois, historique, actions à faire pour une date |
| `money` | violet | dépenses, coûts, montants, options chiffrées |
| `workshop` | cuivre | anomalies, ordres de travail, pièces |
| `decision` | prune | dossiers, choix, publication d'un import |
| `contract` | olive | contrats, chantiers, clients et fournisseurs |
| `evidence` | bleu canard | preuves, contrôles, résultat d'une décision, part renseignée, fichiers reçus |
| `organization` | ardoise | lieux, réglages, période et filtres |
| `danger` | rouge | geste définitif (sortie du parc, rejet d'un lot) |

Un indicateur prend la couleur de ce qu'il mesure ; sa méthode est en `evidence`. Une alerte prend la couleur de son domaine ; sa gravité reste une pastille avec son mot et son icône.

Un nouveau domaine (stocks, trésorerie…) ajoute son ton dans `card.ts`, sa couleur et son icône dans `globals.css`, et sa ligne ici. Rouge, vert et ambre restent réservés aux états ; seule exception, le rouge d'un geste définitif.

## Contrôle

`tests/section-cards.test.ts` refuse une `<section>` sans carte dans les écrans du produit et « Mon compte », une carte dont le premier enfant n'est pas son titre (`h2`, `summary`, `legend`), une couleur sans icône et un contraste sous 4,5 (WCAG AA). Il ne voit pas un formulaire ou un bloc repliable laissé hors carte, ni un ton mal choisi : c'est à la relecture de les voir. Les pages d'avant la connexion gardent le dessin accepté avec la demande de fusion 7.
