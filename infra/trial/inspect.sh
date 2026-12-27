#!/usr/bin/env bash
# Décrit un serveur sans rien y changer. Aucun mot de passe, contenu de fichier ou variable n'est affiché.
# Usage : ssh … 'bash -s' < infra/trial/inspect.sh
set -u
part() { printf '\n== %s\n' "$1"; }

part 'Système'
. /etc/os-release && echo "$PRETTY_NAME"
uname -rm
systemd-detect-virt
uptime
part 'Mémoire et disque'
free -m
df -h -x tmpfs -x devtmpfs -x overlay
nproc
part 'Ports ouverts'
ss -tulpnH | awk '{print $1, $5, $7}' | sort -u
part 'Services actifs'
systemctl list-units --type=service --state=running --no-legend --plain | awk '{print $1}'
part 'Docker'
if command -v docker >/dev/null; then
  docker --version
  docker compose version
  docker ps --all --format '{{.Names}} | {{.Image}} | {{.Status}} | {{.Ports}}'
  docker volume ls --quiet
else
  echo 'absent'
fi
part 'Dossiers de sites'
ls -1 /var/www /opt /srv 2>/dev/null
part 'Pare-feu et mises à jour'
command -v ufw >/dev/null && ufw status
command -v nft >/dev/null && nft list tables
[ -f /var/run/reboot-required ] && echo 'Redémarrage demandé par le système'
part 'Connexion SSH'
sshd -T 2>/dev/null | grep -E '^(port|permitrootlogin|passwordauthentication|pubkeyauthentication) '
exit 0
