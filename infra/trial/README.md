# Serveur d'essai

Pour essayer l'application sur un vrai serveur, par Internet. **Données fictives seulement** : trois clients de démonstration. Ce n'est pas la mise en service.

> ⛔ Aucune donnée réelle ici, pas même un nom ou une adresse e-mail. Un serveur hors d'Algérie demande une autorisation (loi 18-07, art. 44 et 45) ; l'hébergement et les formalités (O-04) restent ouverts. Liste complète : `docs/gate-0/13-avant-donnees-reelles.md`.

## Ce qui tourne

| Élément | Où | Ouvert à Internet |
|---|---|---|
| Relais Caddy : certificat, https, ce qui est ouvert | Docker, `compose.yaml` | Oui, 80 et 443 |
| Site, API, service de fond | Services `nexttransit-web`, `-api`, `-workers` | Non, 127.0.0.1 |
| PostgreSQL, Valkey, boîte d'e-mails d'essai, stockage des pièces jointes, antivirus | Docker, `infra/compose/compose.yaml` | Non, 127.0.0.1 |

- **L'adresse mène droit à la page de connexion.** La porte commune, un nom et un mot de passe demandés par le navigateur, a été retirée le 28/12/2026 à la demande du porteur. Ce que voit maintenant toute personne qui connaît l'adresse : la page de connexion, les pages de l'application sans aucune donnée (le navigateur revient aussitôt à la connexion), les fichiers du site et la réponse « ok » de l'API. Toute donnée demande un compte.
- **Inscription et mot de passe oublié fermés** par le relais (403) : sinon, n'importe qui laisserait son adresse e-mail sur ce serveur, hors d'Algérie. Un membre connecté peut encore inviter quelqu'un : ne jamais saisir une vraie adresse. Les comptes sont ceux de la démonstration, avec un mot de passe tiré au hasard (16 caractères).
- **Moteurs de recherche** : chaque réponse demande de ne pas être référencée (`X-Robots-Tag`).
- **Aucun e-mail ne part** : Mailpit les garde.
- **Limites de tentatives** : le relais écrit lui-même l'adresse du visiteur, et `TRUST_PROXY` vaut `127.0.0.1` (`docs/security/matrice-isolation.md`).
- Les services tournent sous un compte sans droits, qui ne reçoit ni le mot de passe du superutilisateur ni celui du propriétaire de la base.

## Installer

Serveur Ubuntu neuf, 6 Go de mémoire (l'antivirus en prend 1,2) et 15 Go de disque libres. L'antivirus doit pouvoir joindre `database.clamav.net` : au-delà de 7 jours sans signatures neuves, un dépôt de fichier est refusé. Une adresse (nom de domaine, ou nom donné par l'hébergeur) qui désigne ce serveur.

```bash
# 1. Regarder, sans rien changer
ssh SERVEUR 'sudo bash -s' < infra/trial/inspect.sh
# 2. Docker, sur le serveur
sudo apt-get update && sudo apt-get install -y docker.io docker-compose-v2
# 3. Le code, sans donner au serveur d'accès à GitHub
git archive --format=tar.gz -o nexttransit.tar.gz origin/main
scp nexttransit.tar.gz infra/trial/install.sh SERVEUR:
# 4. Sur le serveur
sudo bash install.sh nexttransit.tar.gz https://ADRESSE
cd /opt/nexttransit/app && sudo /opt/nexttransit/node/bin/node tools/demo.ts reset
# 5. Le fond de carte, 250 Mo, une seule fois : une mise à jour le garde
sudo /opt/nexttransit/node/bin/node tools/map-fetch.ts && sudo systemctl restart nexttransit-api
```

`install.sh` s'arrête sans rien changer si un port nécessaire sert déjà. Il ne dit « Installé » qu'après avoir reçu, par l'adresse publique, la page de connexion, et le refus de l'inscription. Interrompu, il se relance. Les comptes de démonstration et leur mot de passe se lisent sur le serveur, en root, dans `/opt/nexttransit/app/comptes-demo.txt`. **Ne pas les recopier dans une conversation.**

## Ensuite

| Besoin | Commande, en root sur le serveur |
|---|---|
| Mettre à jour | Refaire les étapes 3 et 4 : mots de passe et base sont gardés, le site s'arrête quelques minutes. Sur un serveur installé avant le 28/12/2026, `install.sh` retire aussi la porte commune et son mot de passe |
| Remettre la démonstration à la date du jour | `node tools/demo.ts reset`, comme à l'étape 4 |
| Mettre à jour le fond de carte | Refaire l'étape 5. Le serveur doit joindre `build.protomaps.com` ; sans fond, l'écran « Carte » montre la liste des sites |
| Recevoir des positions GPS d'essai | `infra/gps/README.md` ; `node tools/gps.ts status` dit ce qui est réglé. Le serveur doit joindre `flespi.io` |
| Voir une erreur | `journalctl -u 'nexttransit-*' -n 100` |
| Lire les e-mails d'essai | Depuis le PC : `ssh -L 8026:127.0.0.1:8026 SERVEUR`, puis http://127.0.0.1:8026 |
| Tout arrêter | `systemctl stop nexttransit-web nexttransit-api nexttransit-workers`, puis `docker stop nexttransit-relay-relay-1` |

La dernière version installée jusqu'au bout reste dans `/opt/nexttransit/app.previous`. Les mots de passe du serveur sont dans `/opt/nexttransit/.env`, hors du code. Une migration déjà appliquée ne se défait pas : pour revenir en arrière, repartir d'une base neuve et recharger la démonstration.

## À essayer sur le vrai serveur

1. L'adresse seule mène à `/fr/login`, sans fenêtre du navigateur. `/fr/signup` et `/fr/recovery` répondent 403. Les ports 3100, 3101, 3320, 5442, 6392, 8026 et 8343 ne répondent pas depuis Internet.
2. Onze mots de passe faux pour le même compte, chacun avec un `X-Forwarded-For` inventé : le onzième répond 429.
3. Deux connexions Internet différentes sont comptées à part.
4. Redémarrer le serveur : tout revient seul.

## Limites

Pas de sauvegarde, pas de surveillance, pas d'essai de charge : inutiles pour des données fictives, obligatoires avant un vrai client.
