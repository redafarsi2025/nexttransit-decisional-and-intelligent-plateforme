# Fond de carte

`pnpm map:fetch` découpe l'Algérie dans la carte du monde publiée chaque jour par Protomaps (données OpenStreetMap, licence ODbL) et garde un seul fichier chez nous, d'environ 250 Mo. L'API le sert morceau par morceau (`apps/api/src/basemap.ts`) : le navigateur ne demande rien à un autre serveur.

- **Où va le fichier** : dans `maps/`, à côté du vrai `.env`. Sur le PC, c'est le dossier du dépôt ; sur le VPS NextTransit unique, `/opt/nexttransit/maps`, gardé d'une mise à jour à l'autre. `MAP_FILE` est écrit dans `.env`. Le fichier n'est jamais dans Git.
- **Quand le refaire** : quand une route ou un nom a changé. Protomaps garde ses cartes une semaine ; l'outil prend la plus récente. `pnpm map:fetch 20261228` demande un jour précis. Relancer ensuite l'API.
- **Sans fichier** : l'application marche, l'écran « Carte » montre les sites en liste et le dit.
- `algeria.geojson` : le cadre du découpage, tiré de Natural Earth (domaine public) et élargi d'environ 50 km, davantage en mer pour que la côte ne finisse pas sur un vide. Il décide seulement de ce qu'on télécharge ; il ne se voit pas et n'est pas une frontière.
- `source.json` : adresse, image de l'outil (figée), niveau de détail. Le niveau 14 montre les rues ; un niveau de plus double le fichier.

Les tracés et les noms sont ceux d'OpenStreetMap, sans valeur officielle : **le porteur les relit avant toute démonstration**, surtout les frontières et les noms arabes. La mention « © OpenStreetMap » reste visible sous la carte, c'est une condition de la licence.
