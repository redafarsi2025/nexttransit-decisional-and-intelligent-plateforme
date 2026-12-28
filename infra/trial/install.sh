#!/usr/bin/env bash
# Installe ou met à jour le serveur D'ESSAI : données fictives seulement. Peut être relancé.
# Usage, en root : install.sh <archive.tar.gz du dépôt> <https://adresse-du-site>
# Mode d'emploi : infra/trial/README.md
set -euo pipefail
umask 022

stop() { echo "$1" >&2; echo 'Installation arrêtée.' >&2; exit 1; }

archive=$(realpath "${1:?donner l’archive du dépôt}")
origin=${2:?donner l’adresse du site, par exemple https://essai.exemple.dz}
home=/opt/nexttransit
app=$home/app
# Hors du code : une installation interrompue ne peut pas emporter les mots de passe de la base.
settings=$home/.env
units=(nexttransit-api nexttransit-workers nexttransit-web)
node_version=26.15.1
pnpm_version=11.25.0

[ "$(id -u)" = 0 ] || stop 'À lancer en root.'
[[ $origin =~ ^https://[a-z0-9.-]+$ ]] || stop 'L’adresse doit être de la forme https://nom, sans port ni chemin.'
command -v docker >/dev/null && docker compose version >/dev/null || stop 'Docker et « docker compose » sont nécessaires.'

command -v ss >/dev/null || stop '« ss » est nécessaire pour vérifier les ports (paquet iproute2).'

# Un port pris par autre chose : on ne remplace jamais ce qui tourne déjà.
if [ ! -f "$settings" ]; then
  for port in 80 443 3100 3101 5442 6392 1026 8026 8343 3320; do
    [ -z "$(ss -tlnH "sport = :$port")" ] || stop "Le port $port sert déjà à un autre programme."
  done
fi

case $(uname -m) in
  x86_64) arch=x64 sum=382e7f8a496c242fcfa2063d23d7904cb5b0629a6cb059e26548f047511e41ae ;;
  aarch64) arch=arm64 sum=47740c479c839dec174bfffccda8207540211c4d33031759fa168472f2fa6420 ;;
  *) stop 'Processeur non prévu.' ;;
esac
mkdir -p "$home"
if [ "$("$home/node/bin/node" --version 2>/dev/null)" != "v$node_version" ]; then
  echo "Node $node_version…"
  package=$(mktemp)
  curl -fsSL -o "$package" "https://nodejs.org/dist/v$node_version/node-v$node_version-linux-$arch.tar.xz"
  echo "$sum  $package" | sha256sum --check --quiet || stop 'Le téléchargement de Node ne correspond pas à son empreinte.'
  rm -rf "$home/node" && mkdir "$home/node"
  tar -xJf "$package" -C "$home/node" --strip-components=1 --no-same-owner
  rm "$package"
fi
export PATH="$home/node/bin:$PATH" CI=true NEXT_TELEMETRY_DISABLED=1 TURBO_TELEMETRY_DISABLED=1
# Hors du dossier de root, que les services ne lisent pas.
export pnpm_config_store_dir=$home/pnpm-store
[ "$(pnpm --version 2>/dev/null)" = "$pnpm_version" ] || npm install --global --silent "pnpm@$pnpm_version"

echo 'Code…'
rm -rf "$app.new" && mkdir "$app.new"
tar -xzf "$archive" -C "$app.new" --no-same-owner
[ -f "$app.new/infra/trial/install.sh" ] || stop 'Cette archive n’est pas celle du dépôt.'
ln -s "$settings" "$app.new/.env"
for unit in "${units[@]}"; do systemctl stop "$unit" 2>/dev/null || true; done
# La version gardée est la dernière installée jusqu'au bout, jamais une version cassée.
if [ -f "$app/.installed" ]; then
  # Les comptes de la démonstration restent valables : la base est gardée.
  [ ! -f "$app/comptes-demo.txt" ] || cp -p "$app/comptes-demo.txt" "$app.new/"
  rm -rf "$app.previous"
  mv "$app" "$app.previous"
else
  rm -rf "$app"
fi
mv "$app.new" "$app"
cd "$app"

pnpm install --frozen-lockfile
pnpm db:init
# Sur un poste, ces services se lancent à la demande ; ici, ils doivent revenir seuls après un redémarrage.
docker compose --env-file .env -f infra/compose/compose.yaml ps --quiet | xargs docker update --restart unless-stopped >/dev/null

# Réglages propres au serveur : ils remplacent ceux du poste.
set_value() {
  sed -i "/^$1=/d" "$settings"
  printf '%s=%s\n' "$1" "$2" >> "$settings"
}
set_value WEB_ORIGIN "$origin"
set_value TRIAL_SITE_ORIGIN "$origin"
# L'adresse par laquelle le site joint l'API. Le relais écrit l'adresse du visiteur ; ces ports restent fermés au public.
set_value TRUST_PROXY 127.0.0.1
relay=(docker compose --env-file .env -f infra/trial/compose.yaml)
access=/root/nexttransit-acces.txt
if ! grep -q "^TRIAL_GATE_HASH='\\$" "$settings"; then
  gate=$(node -p 'crypto.randomBytes(12).toString("base64url")')
  image=$(grep -o 'caddy@sha256:[0-9a-f]*' infra/trial/compose.yaml)
  # Sur sa propre ligne : un échec de Docker arrête alors le script. Coût 10 : le mot de passe est tiré au hasard, et
  # un coût plus grand laisserait un inconnu occuper le processeur.
  hash=$(printf '%s\n' "$gate" | docker run --rm -i "$image" caddy hash-password --bcrypt-cost 10)
  (umask 077; printf 'Porte d’entrée\n  nom : essai\n  mot de passe : %s\n' "$gate" > "$access")
  # Entre apostrophes : l'empreinte contient des « $ ».
  set_value TRIAL_GATE_HASH "'$hash'"
fi

WEB_ORIGIN=$origin pnpm build

for unit in "${units[@]}"; do cp "infra/trial/$unit.service" /etc/systemd/system/; done
systemctl daemon-reload
systemctl enable --quiet "${units[@]}"
systemctl restart "${units[@]}"
"${relay[@]}" up -d --force-recreate

for address in 127.0.0.1:3101/health 127.0.0.1:3100/fr/login; do
  curl -fsS -o /dev/null --retry 30 --retry-delay 2 --retry-all-errors "http://$address" || stop "http://$address ne répond pas : journalctl -u nexttransit-\\*"
done
# Un service qui redémarre en boucle paraît actif un instant : on regarde après ce délai.
sleep 5
for unit in "${units[@]}"; do systemctl is-active --quiet "$unit" || stop "$unit ne tourne pas : journalctl -u $unit"; done
# Par l'adresse publique, certificat vérifié : 401 veut dire que le relais répond et que la porte est fermée.
for _ in $(seq 45); do
  answer=$(curl -s -o /dev/null -w '%{http_code}' --max-time 5 "$origin/fr/login" || true)
  [ "$answer" = 401 ] && break
  sleep 2
done
[ "$answer" = 401 ] || stop "$origin ne répond pas comme prévu ($answer) : nom, ports 80 et 443, puis « docker logs nexttransit-relay-relay-1 »."
touch .installed
echo "Installé : $origin"
echo "Mot de passe de la porte d'entrée : $access (lisible par root seulement)"
echo "Reste à charger les clients fictifs : cd $app && $home/node/bin/node tools/demo.ts reset"
