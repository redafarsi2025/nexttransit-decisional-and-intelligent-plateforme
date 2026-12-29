# Positions GPS reçues de Flespi

La plateforme va chercher les positions chez Flespi toutes les 30 secondes ; Flespi n'appelle jamais notre serveur. Tout se règle sur le serveur avec `pnpm gps`, en attendant la console de l'administrateur du SaaS (mission 3.18). Règles et choix : `docs/missions/3.44-positions-gps-partie-1.md`.

**Seul un client déclaré fictif reçoit des positions**, toujours marquées « essai » : elles ne changent ni alerte, ni compteur, ni indicateur. Un vrai client, un vrai véhicule en service ou un vrai conducteur attendent les formalités ANPDP (§29.9), même pour essayer.

## Quelle machine, quel appareil

| | PC du porteur | Serveur d'essai |
|---|---|---|
| Simulateur TrackBox | Oui | Oui |
| Boîtier réel (Sinocastel LT168L) | Oui, garé, sur un véhicule à soi | **Non** : ce serveur est hors d'Algérie et ne garde que des données fictives |

Chaque machine a son propre réglage : le jeton, l'attribution et la pose se font sur chacune. Avant la première fois, la machine doit avoir la version qui contient la mission 3.44, et `pnpm db:init` doit y avoir tourné (`install.sh` le fait sur le serveur).

## Essai réel, pas à pas

Sur le serveur d'essai, remplacer `pnpm gps` par `sudo /opt/nexttransit/node/bin/node tools/gps.ts`, depuis `/opt/nexttransit/app`. Sur le PC, dans PowerShell, depuis le dossier du dépôt.

### 1. Chez Flespi, déclarer l'appareil

Un canal (« channel ») reçoit les données d'une marque de boîtier. La plateforme lit les messages des **appareils** (« devices »), pas ceux du canal : il faut un appareil par boîtier.

- Telematics Hub, Devices, « + » : un nom, le type du boîtier, et son IMEI dans « ident ». L'offre gratuite en permet deux.
- Vérifier que ses messages sont conservés (« messages TTL ») : un jour au moins, sinon rien ne peut se rattraper après une coupure.

**Avec le simulateur TrackBox** (https://trackbox.flespi.io) : inventer un numéro de 15 chiffres, par exemple `990000000000001`. TrackBox a son propre jeton, de type Standard ; il ne sert jamais à la plateforme.

**Avec un boîtier Sinocastel LT168L** : un canal « sinocastel », et l'appareil porte l'IMEI écrit sur le boîtier ([page de Flespi](https://flespi.com/protocols/sinocastel)). Un canal qui a déjà reçu le boîtier ne suffit pas : vérifier que l'appareil existe. **Laisser le boîtier débranché jusqu'à l'étape 5** : ce qu'il envoie avant l'attribution n'entre pas. Il s'alimente par la prise OBD : l'essayer sur un véhicule garé, à soi, sans rouler. Le lieu où il se trouve sera enregistré et visible par les responsables du client fictif.

### 2. Chez Flespi, créer le jeton de la plateforme

Tokens, « + », type **ACL**, avec une date de fin, et un seul droit : `gw/devices`, méthode GET, avec le sous-module `messages` en GET. Restreindre à l'adresse du serveur si elle est fixe. Flespi montre le jeton une seule fois.

### 3. Sur le serveur, saisir le jeton

```
pnpm gps token
```

Le jeton se colle à l'invite et ne s'affiche pas. **Ne l'écrire ni dans une conversation, ni dans la ligne de commande, ni dans un fichier.** La commande l'essaie, refuse un jeton qui lit aussi le compte, puis le range dans `.env`. Relancer ensuite le worker (`sudo systemctl restart nexttransit-workers`, ou la fenêtre du worker sur le PC).

### 4. Ouvrir la réception et attribuer le boîtier

```
pnpm gps platform TEST_ONLY --by "Votre nom" --reason "Essai avec Flespi"
pnpm gps tenant "DÉMO Transport (données fictives)" TEST_ONLY --fictitious --by "Votre nom" --reason "Client de démonstration"
pnpm gps assign "DÉMO Transport (données fictives)" 990000000000001 --by "Votre nom" --reason "Boîtier d'essai"
pnpm gps status
```

Après `pnpm demo:load`, les deux premières lignes sont déjà faites. Les messages antérieurs à l'attribution n'entrent pas : attribuer d'abord, émettre ensuite.

### 5. Poser le boîtier, puis émettre

Dans l'application, avec le responsable du parc : Carte, onglet « Boîtiers GPS », « Poser sur un équipement ». Brancher ensuite le boîtier, ou lancer le trajet dans TrackBox (« Send via : Device (REST) »). La position paraît sur la carte en une minute environ.

Après `demo:reset`, le client de démonstration est neuf : refaire `assign`, puis l'étape 5.

## Si rien n'arrive

| Ce qu'on voit | Ce que cela veut dire |
|---|---|
| Le numéro est dans « attribués à personne » (`pnpm gps status`) | Flespi le connaît, il manque `assign` |
| Boîtier attribué, « dernier signal jamais » | Pas de message depuis l'attribution, ou messages non conservés chez Flespi |
| « réponse 401 » ou « réponse 403 » dans le journal du worker | Jeton retiré, périmé ou sans le droit de lire les messages : refaire l'étape 3 |
| Un signal, mais aucune position | Le boîtier n'a pas encore de satellites : le sortir à l'air libre |
| Rien sur la carte | Le boîtier n'est posé sur aucun équipement, ou il l'a été plus tard que les mesures |

## Fermer

- `pnpm gps platform DISABLED --by … --reason …` arrête tout, tout de suite ; plus aucune position n'est montrée.
- `pnpm gps token --remove` retire le jeton. Le supprimer aussi chez Flespi.
- `pnpm gps release <client> <numéro> --by … --reason …` retire un boîtier à son client. Attendre son dernier signal : ensuite, il n'est plus lu.

Chaque réglage garde son auteur, son motif, sa date et l'ancienne valeur. Les messages bruts s'effacent après 30 jours, les positions après 90.
