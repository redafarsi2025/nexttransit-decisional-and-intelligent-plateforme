# Cartes colorées des écrans

Demande du porteur, 23/12/2026 : « Chaque page doit contenir des cartes colorié pour chaque section ».

## Règle

- Chaque section d'un écran du produit est une carte : `<section {...card('money')} aria-labelledby="…">` (`apps/web/src/components/card.ts`). Le titre est le premier enfant direct : `h2`, `summary` d'un bloc repliable, ou `legend` d'un groupe de champs. Il devient le bandeau de couleur, avec son icône.
- La couleur dit **de quoi parle la section**, la même sur toutes les pages. Elle ne dit jamais un état : une alerte, un inconnu ou une HYPOTHÈSE garde sa pastille, son mot et son icône (§31.2, §31.8).
- Rien d'autre à écrire : fonds, tableaux, barres et sous-titres suivent la couleur (`globals.css`, « Cartes colorées »).

| Ton | Couleur | Sujet |
|---|---|---|
| `asset` | pétrole | équipements, classes, registre |
| `time` | bleu | compteurs, arrêts, durées, mois, historique |
| `money` | violet | dépenses, coûts, montants, options chiffrées |
| `workshop` | cuivre | anomalies, ordres de travail, pièces |
| `decision` | prune | dossiers, choix, publication d'un import |
| `contract` | olive | contrats, chantiers, clients et fournisseurs |
| `evidence` | bleu canard | preuves, contrôles, part renseignée, fichiers reçus |
| `organization` | ardoise | lieux, réglages, période et filtres |
| `danger` | rouge | geste définitif (sortie du parc, rejet d'un lot) |

Un nouveau domaine (stocks, trésorerie…) ajoute son ton dans `card.ts`, sa couleur et son icône dans `globals.css`, et sa ligne ici. Rouge, vert et ambre restent réservés aux états.

## Contrôle

`tests/section-cards.test.ts` refuse une section sans carte dans `apps/web/src/components/fleet`, une couleur sans icône et un contraste sous 4,5 (WCAG AA). Les pages d'avant la connexion gardent le dessin accepté avec la demande de fusion 7.
