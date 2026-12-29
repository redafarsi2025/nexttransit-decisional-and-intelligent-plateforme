# Cartes sobres des écrans

Décision du porteur, 29/12/2026 : les cartes blanches et les petites icônes colorées remplacent les bandeaux de couleur, sur tous les écrans du produit. La mission 3.46 applique cette règle à l’ensemble de l’interface.

## Règle

- Chaque section d'un écran reste une carte : `<section {...card('money')} aria-labelledby="…">` (`apps/web/src/components/card.ts`). Le titre reste le premier enfant direct : `h2`, `summary` d'un bloc repliable, ou `legend` d'un groupe de champs.
- Le fond de la carte est blanc ; sa bordure est neutre et discrète. Le titre est sobre, sans bandeau plein. Une petite icône reprend la couleur du sujet.
- La couleur identifie le domaine, jamais un état. Les alertes, les inconnus, les avertissements et les HYPOTHÈSES conservent leur libellé, leur pastille et leur icône propres.
- Les accents de domaine peuvent rester dans les graphiques, les barres, les titres secondaires et les petits repères, sans transformer le fond de la carte.
- La structure, les listes courtes, les onglets, les trois langues et la largeur mobile de 390 pixels ne changent pas.

| Ton | Couleur | Sujet |
|---|---|---|
| `asset` | pétrole | équipements, classes, registre |
| `time` | bleu | compteurs, arrêts, durées, historique, actions à faire pour une date |
| `money` | violet | dépenses, coûts, montants, options chiffrées |
| `workshop` | cuivre | anomalies, ordres de travail, pièces |
| `decision` | prune | dossiers, choix, publication d'un import |
| `contract` | olive | contrats, chantiers, clients et fournisseurs |
| `evidence` | bleu canard | preuves, contrôles, résultat d'une décision, part renseignée, fichiers reçus |
| `organization` | ardoise | lieux, réglages, période et filtres |
| `danger` | rouge | geste définitif (sortie du parc, rejet d'un lot) |

## Contrôle

`tests/section-cards.test.ts` refuse une section sans carte et une carte dont le premier enfant n'est pas son titre. Il vérifie la présence des icônes et le contraste WCAG AA des couleurs de domaine. La relecture humaine vérifie que le ton choisi correspond au contenu et que les états restent compréhensibles.
