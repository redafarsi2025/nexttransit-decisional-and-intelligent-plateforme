# Pages courtes

Demande du porteur, 27/12/2026 : « pour les pages qui affichent les données en longueur de la page prévoir une autre méthode qui simplifie l'accès aux informations plutôt que de scroller le long de la page ».

## Règle

Pièces communes : `apps/web/src/components/fleet/views.tsx`. Un nouvel écran s'en sert dès qu'il dépasse deux hauteurs d'écran.

- **Des onglets par sujet** : `<Views>` et `<View>`, un seul `Views` par page. En haut restent le titre, l'état et ce qui vaut pour toute la page (période, total, question à trancher).
  - Le premier onglet est celui du moment. Un dossier à instruire s'ouvre sur ses preuves, un dossier à décider sur le prix des choix, un dossier décidé sur ses actions.
  - `count` : ce qui attend un geste (anomalie ouverte, entretien en retard). Il se lit sur l'onglet fermé. Une carte qui charge ses propres données passe par `useToHandle`. Ce n'est jamais le nombre total de lignes.
  - L'onglet ouvert est dans l'adresse (`?view=…`) : le retour du navigateur et un lien envoyé le retrouvent.
  - Un onglet fermé reste en place : une saisie commencée n'est pas perdue. Un geste qui mène à un autre onglet passe par `useShowView`.
  - Au clavier : flèches, Début et Fin, dans le sens de lecture de la langue. Au téléphone, tous les onglets restent visibles, sur deux colonnes.
- **Des listes courtes** : `<ShortList>`. Dix lignes par page, ou cinq quand chaque ligne est haute (`tall`) ; les deux nombres sont à un seul endroit, `rowsPerPage` dans `apps/web/src/lib/short-list.ts`. Une liste à peine plus longue reste entière. Le nombre de lignes est toujours écrit, et « Tout afficher » rend la liste complète.
  - `text` ajoute une recherche, sans tenir compte des accents ni des majuscules. Elle ne lit que les lignes reçues, et le dit quand la liste continue.
  - `rest` relie la liste aux parts de 200 lignes que rend l'API ; `cut` dit qu'elle est coupée, sans suite à demander.
  - Une ligne à part (« Rattachées à aucun équipement ») reste sous chaque page, jamais à la fin de la liste.
- **Le détail à la demande** : un bloc repliable (`fold`, `gesture`) pour ce qui se lit une fois. Une réserve, une donnée manquante, une annulation ou une HYPOTHÈSE ne se replie jamais seule : le bloc s'ouvre d'office, ou l'avertissement reste dehors.

## Hauteur des pages

Mesurée dans Chromium avec la démonstration Transport, compte `direction`, à l'ouverture de la page. Unité : la hauteur de l'écran (800 px sur ordinateur, 844 px sur téléphone).

| Page | Ordinateur, avant | après | Téléphone, avant | après |
|---|---|---|---|---|
| Dépenses, liste | 43,5 | 2,2 | 70,2 | 2,4 |
| Dossier de décision | 6,6 | 2,5 | 8,9 | 3,9 |
| Gasoil d'un équipement | 6,2 | 1,9 | 7,5 | 2,9 |
| Règles d'alerte | 5,9 | 1,6 | 9,5 | 2,2 |
| Dépenses, vue d'ensemble | 5,3 | 2,1 | 6,7 | 2,8 |
| Fiche d'un équipement | 4,9 | 1,0 | 7,2 | 1,5 |
| Indicateurs | 3,7 | 1,5 | 5,4 | 1,7 |
| Indicateurs, avec la 3.12 | 3,0 | 2,2 | 3,5 | 2,0 |
| Règles d'alerte, avec la 3.12 | 2,5 | 1,6 | 3,9 | 2,0 |
| Entretien préventif | 2,8 | 1,7 | 3,5 | 2,0 |
| Disponibilité | 2,7 | 1,4 | 3,5 | 2,0 |
| Jours d'arrêt | 2,7 | 1,2 | 4,4 | 1,9 |
| Alertes | 2,3 | 2,2 | 3,7 | 3,5 |
| Suivi des décisions | 2,2 | 1,0 | 3,4 | 1,1 |
| Contrat ou chantier | 1,9 | 1,0 | 2,9 | 1,5 |
| Fiche d'un équipement, avec la 3.7 | – | 1,0 | – | 1,6 |
| Affectations | – | 1,4 | – | 1,7 |
| Documents | – | 1,6 | – | 2,6 |
| Saisie terrain, avec la 3.8 | – | – | – | 1,5 |
| Étiquettes QR, avec la 3.8 | – | 1,5 | – | 1,4 |
| Accueil, chef d'atelier, le plus rempli (3.29) | – | 2,5 | – | 4,1 |
| Accueil, direction (3.29) | – | 1,3 | – | 2,6 |
| Ordres de travail (3.29) | – | 1,0 | – | – |
| Carte, avec la 3.40 | – | 1,3 | – | 1,6 |
| Carte, un site ouvert | – | 1,5 | – | 2,2 |
| Carte avec la 3.44, liste des boîtiers comprise | – | 1,6 | – | – |
| Carte, un équipement et son trajet du jour | – | 1,5 | – | 2,2 |
| Carte, onglet « Boîtiers GPS » | – | 1,6 | – | – |

Le dossier de décision reste plus long que les autres : ses choix se comparent côte à côte, les couper en pages empêcherait de choisir. La page des alertes montre dix alertes d'un coup, ce qui explique sa hauteur au téléphone.

« – » : pas mesuré avant, l'écran venait d'arriver avec la mission 3.7.

## Contrôle

`tests/short-pages.test.ts` vérifie le découpage, la recherche, et que chaque onglet annoncé a son contenu. Il ne mesure pas la hauteur : c'est à l'essai dans le navigateur de le faire.
