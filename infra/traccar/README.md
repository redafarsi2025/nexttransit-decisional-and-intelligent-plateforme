# Traccar dédié — environnement d'essai

Cette pile est **séparée de PostgreSQL NextTransit**. Elle utilise Traccar 6.15.2, avec une base PostgreSQL dédiée et le service web lié à l'adresse loopback de la machine. Aucun port GPS de protocole n'est publié par défaut.

## Préparation

1. Exécuter une fois `pnpm db:init` à la racine pour créer les variables locales non suivies par Git.
2. Vérifier dans le `.env` racine que `TRACCAR_URL=http://127.0.0.1:8182` et `TRACCAR_FORWARD_URL` est vide tant que l'API n'est pas joignable depuis le conteneur.
3. Démarrer la pile :

```powershell
docker compose --env-file .env -f infra/traccar/compose.yaml up -d --wait
```

L'interface et l'API Traccar sont accessibles seulement depuis la machine sur `http://127.0.0.1:8182`. Le worker NextTransit qui tourne sur cette machine utilise `TRACCAR_URL` et un jeton d'accès Traccar dédié dans `TRACCAR_TOKEN`. Le serveur est configuré avec `report.maxPositions=5000` ; le client NextTransit utilise le même seuil pour détecter les réponses plafonnées, puis subdivise les plages temporelles. Sur une instance Traccar gérée séparément, ne pas régler `report.maxPositions` sous la valeur `telemetry.traccarMaxPositionsPerQuery` de NextTransit.

## Configuration Traccar

- Créer un compte technique Traccar en lecture seule, sans droits d'administration et limité aux appareils nécessaires. Le client REST lit uniquement les appareils visibles par ce compte ; il ne demande pas la permission globale `all=true`.
- Générer un jeton d'accès Traccar pour ce compte et le saisir dans `TRACCAR_TOKEN` sur le serveur du worker. Le client REST envoie ce jeton comme Bearer token. Il lit les périodes d'historique avec `deviceId`, `from` et `to` ; Traccar 6.15.2 n'expose pas `limit`/`offset` sur ce point d'entrée. Si le serveur retourne le plafond de positions, NextTransit découpe la plage temporelle ; une plage encore saturée au seuil minimal est refusée plutôt que tronquée.
- Créer les équipements Traccar explicitement et régler `uniqueId` à l'IMEI attribué par l'exploitant. Ne pas activer l'enregistrement automatique des identifiants inconnus.
- L'identifiant numérique Traccar est interne au catalogue de correspondance ; l'IMEI reste le lien avec `telemetry.device`.

## Transmission rapide (facultative)

La réconciliation REST périodique reste la voie de rattrapage. Le push JSON n'est activé que lorsque Traccar peut joindre une URL NextTransit sécurisée et que le test de bout en bout est effectué.

Définir `TRACCAR_FORWARD_URL` sur une URL HTTPS privée accessible **depuis le conteneur Traccar**, par exemple le point machine `/integrations/traccar/positions` derrière le proxy/API de déploiement. Le secret `TRACCAR_FORWARD_TOKEN` généré par `pnpm db:init` est envoyé dans l'en-tête `X-NextTransit-Traccar-Token`. Ne jamais ajouter ce secret à l'URL, à un dépôt Git ou aux journaux.

Par défaut le conteneur utilise un réseau interne sans accès Internet. Seulement lorsque le push externe est nécessaire et l'URL vérifiée, démarrer avec l'overlay d'egress :

```powershell
docker compose --env-file .env -f infra/traccar/compose.yaml -f infra/traccar/compose.forward.yaml up -d --wait
```

Cet overlay ne raccorde au réseau sortant que Traccar ; PostgreSQL reste sur le réseau interne.

Pour un environnement local où le conteneur ne peut pas joindre l'API hôte, laisser `TRACCAR_FORWARD_URL` vide ; le worker lit les positions par REST. Ne pas remplacer cela par `localhost` dans le conteneur : cette adresse désignerait le conteneur Traccar lui-même.

Traccar réessaie les transmissions non livrées selon ses paramètres de retry ; la file interne de retransmission reste bornée. Le rattrapage REST NextTransit reste indispensable, car aucune file webhook ne garantit seule la livraison complète. Référence : [Forwarding officiel Traccar](https://www.traccar.org/forward/).

## Ports des boîtiers

Aucun port de protocole GPS n'est exposé par ce Compose. Avant d'en ouvrir un :
- confirmer le modèle matériel exact, son protocole et son transport TCP/UDP ;
- vérifier que la version 6.15.2 décode réellement les trames du boîtier ;
- ouvrir uniquement le port nécessaire au niveau Compose, pare-feu hôte et pare-feu VPS ;
- effectuer un essai sur un boîtier fictif ou un boîtier propre explicitement autorisé.

La liste officielle de Traccar associe le **Sinocastel LT-168** au protocole `castel` sur le port 5086, mais cela ne prouve pas la compatibilité de la variante **LT-168L**. Ne pas ouvrir ni configurer ce port sur la seule base de la proximité du nom commercial : capturer et valider une trame de test d'abord. Voir [appareils pris en charge](https://www.traccar.org/devices/) et [identification de protocole](https://www.traccar.org/identify-protocol/).

## Rétention brute Traccar : 30 jours

Traccar 6.15.2 ne doit pas être configuré avec `database.historyDays` ou `database.positionsHistoryDays` : ces options de nettoyage automatique ont été retirées. Le Compose lance un service `cleanup` séparé qui utilise le client PostgreSQL et la même base dédiée, sans accès réseau externe.

- La purge démarre après que Traccar est sain, s'exécute tout de suite puis chaque 24 heures.
- Les événements expirés sont supprimés par lots de 10 000.
- Les pointeurs `tc_devices.positionid` et `motionpositionid` sont remis à `NULL` lorsqu'ils désignent une position expirée.
- Les événements qui référencent une position expirée sont supprimés, puis les positions de plus de 30 jours.
- Les indexes `fixtime`, `eventtime` et `positionid` sont créés une seule fois pour que le nettoyage par lots ne scanne pas inutilement l'historique.
- Les journaux tournants sont supprimés après trois jours ; le volume de logs est distinct de la base.

Le nettoyage par lots et les index suivent la procédure officielle de Traccar, adaptée ici à PostgreSQL et à une limite de conservation stricte. La procédure officielle conserve la dernière position connue ; notre profil d'essai efface aussi ses pointeurs dès qu'elle sort des 30 jours, afin qu'aucune position GPS expirée ne reste accessible dans la base Traccar.

Avant un premier nettoyage sur une base contenant des données à conserver, effectuer une sauvegarde vérifiée. Pour arrêter uniquement le nettoyeur :

```powershell
docker compose --env-file .env -f infra/traccar/compose.yaml stop cleanup
```

Après le démarrage, vérifier l'exécution avec :

```powershell
docker compose --env-file .env -f infra/traccar/compose.yaml logs --tail 100 cleanup
```

Le volume NextTransit reste soumis à sa politique distincte de 90 jours. La suppression dans Traccar n'efface ni ne raccourcit l'historique déjà normalisé dans NextTransit.

## Stockage, arrêt et suppression

- La base Traccar est dans le volume `traccar_postgres`, séparé des volumes de NextTransit.
- Les journaux sont dans `traccar_logs`.
- Arrêter sans effacer :

```powershell
docker compose --env-file .env -f infra/traccar/compose.yaml down
```

- La suppression des données exige une décision explicite et une sauvegarde préalable. Ne pas ajouter `--volumes` à `down` par automatisme.
- La politique de purge des positions Traccar brutes doit être activée et vérifiée avant de connecter des appareils réels. Cette pile seule ne constitue pas l'approbation de conservation ni la levée du mode `TEST_ONLY`.

## Garde-fous

- Ne pas publier le port 8182 sur une interface publique.
- Ne pas exposer PostgreSQL Traccar.
- Ne pas ouvrir un large intervalle de ports GPS.
- Pas de réception réelle avant revue ANPDP, information des conducteurs, règles de conservation et accord d'ouverture séparé.
- Cette configuration Docker reste un profil d'essai ; le durcissement VPS, les sauvegardes, les mises à jour d'image et les tests réseau relèvent du contrôle de déploiement avant production.
