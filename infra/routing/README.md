# Qualification Valhalla sur le VPS unique — mission 3.39

Cet outil prépare la preuve obligatoire avant toute intégration de Valhalla dans l'API NextTransit. Il ne constitue pas un service applicatif et ne modifie aucune donnée métier.

## Préconditions

- Exécuter depuis le VPS NextTransit unique, sans arrêter ni redémarrer les services existants.
- L'image Valhalla doit déjà être présente localement et être référencée par son digest SHA-256.
- Le graphe Algérie et le fichier de configuration doivent être présents dans le dossier de données.
- Préparer un fichier JSON contenant exactement vingt trajets de référence indépendants. Utiliser uniquement des lieux publics ou des points fictifs ; jamais un nom de client, une adresse privée, un véhicule réel ou une position de conducteur.
- Chaque référence doit citer sa source, sa méthode de mesure et sa date. Ne pas reprendre une distance calculée par le même graphe Valhalla comme référence indépendante.
- Le Node utilisé doit correspondre à la version indiquée dans le `package.json` du dépôt.

## Format du jeu de référence

Le fichier JSON contient `name`, `createdAt` et vingt éléments `routes`. Chaque ligne porte un `scenario` (`urban`, `interurban`, `multi_wilaya`, `track_access`, `no_route` ou `imprecise_position`) et un `expectedOutcome` (`routable` ou `not_calculable`). La validation exige au minimum les scénarios urbain, interurbain, inter-wilayas, accès chantier, et un cas route absente ou position imprécise. Un accès chantier doit être classé `track` et les pistes sont évaluées séparément. Exemple d'un élément routable :

```json
{
  "id": "R01",
  "category": "road",
  "scenario": "interurban",
  "expectedOutcome": "routable",
  "from": { "lat": 36.7538, "lon": 3.0588 },
  "to": { "lat": 35.6971, "lon": -0.6308 },
  "reference": {
    "distanceKm": 145.2,
    "source": "À REMPLACER PAR LA SOURCE INDÉPENDANTE",
    "method": "À REMPLACER PAR LA MÉTHODE DE MESURE",
    "measuredOn": "2027-01-01"
  }
}
```

Les valeurs ci-dessus illustrent uniquement la structure. **Elles ne constituent pas la référence réellement mesurée** ; remplacer coordonnées, distance, source, méthode et date par les preuves du jeu de terrain/public sélectionné. `distanceKm` doit rester positif pour un trajet `routable` ; pour `not_calculable`, écrire explicitement `null`. Les catégories sont `road` (route ordinaire) ou `track` (piste/accès chantier). Les pistes sont rapportées séparément.

## Exécution

Depuis la racine du dépôt, après avoir fourni le fichier de référence sur le VPS. Avant l'exécution, saisir la date réellement publiée avec l'extrait OSM (lire le manifeste ou le journal de téléchargement ; ne pas déduire cette date du seul nom du fichier) :

```bash
read -r -p 'Date source OSM vérifiée (AAAA-MM-JJ) : ' OSM_DATE_VERIFIED
pnpm route:benchmark -- \
  --data /srv/valhalla/custom_files \
  --config /srv/valhalla/custom_files/valhalla.json \
  --routes /srv/valhalla/benchmark.routes.json \
  --image ghcr.io/valhalla/valhalla-scripted@sha256:edd354d52d4200ef10baf88cb9954c08d10af5211a24fbcb295ecb6393d4ec27 \
  --osm-date "$OSM_DATE_VERIFIED" \
  --rounds 3 \
  --output /srv/valhalla/benchmark-report.json
```

L'image doit déjà être présente localement ; l'outil utilise `--pull=never`. Le conteneur et son réseau Docker temporaire `internal` sont éphémères. Le port est publié uniquement sur `127.0.0.1` ; le réseau interne n'a pas de sortie Internet. La configuration source et le graphe sont montés en lecture seule. À la fin, le conteneur est arrêté et la configuration temporaire supprimée.

Le premier passage chauffe le cache des tuiles ; les trois passages suivants fournissent les latences publiées. Le rapport contient la date source OSM fournie explicitement par `--osm-date`, les empreintes SHA-256 de la configuration, du fichier de vingt références, du PBF et de l'archive de tuiles, les latences p50/p95/max, l'écart relatif médian, les trajets non calculables, les pistes séparées et les échantillons CPU/RAM du conteneur. Il consigne aussi le statut de la requête invalide, l'état de santé après cette requête, le délai de redémarrage et une requête témoin après redémarrage.

## Interprétation

- Un trajet attendu calculable mais rejeté par le moteur reste `not_calculable` et entre dans son dénominateur d'évaluation.
- Un scénario `no_route` ou `imprecise_position` attendu non calculable est contrôlé séparément ; si le moteur lui calcule une distance, le rapport le signale comme inattendu.
- Les erreurs HTTP/techniques ne sont classées non calculables que lorsque la réponse Valhalla identifie explicitement l'absence de route ; un autre 4xx reste une erreur technique.
- Les seuils du document `docs/gate-0/12-seuils-de-validation.md` restent des propositions tant qu'ils n'ont pas été confirmés par Akram et Redha.
- Le rapport indique toujours `REQUIRES_REDHA_REVIEW_AND_AKRAM_THRESHOLD_CONFIRMATION`. Il ne décide jamais automatiquement GO, GO avec limites ou NO-GO.
- Le pic mémoire et la durée de construction du graphe doivent être repris du journal de génération déjà réalisé ; les requêtes seules ne permettent pas de reconstituer ces mesures.
- Le rapport peut contenir les coordonnées des points publics de référence. Le conserver dans le dossier de preuve approprié et ne pas le committer automatiquement dans le dépôt.

Référence amont : [documentation officielle Valhalla](https://valhalla.github.io/valhalla/), notamment le service HTTP `/status` et l'action `/route`.
