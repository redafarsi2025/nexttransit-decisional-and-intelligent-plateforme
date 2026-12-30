#!/bin/sh
# Rétention stricte Traccar : événements et positions de plus de 30 jours.
# Le dernier point et le dernier point de mouvement sont effacés de tc_devices
# avant la suppression, afin qu'aucune coordonnée ancienne ne survive par pointeur.
set -eu

: "${PGHOST:?PGHOST manquant}"
: "${PGDATABASE:?PGDATABASE manquant}"
: "${PGUSER:?PGUSER manquant}"
: "${PGPASSWORD:?PGPASSWORD manquant}"

days="${TRACCAR_RETENTION_DAYS:-30}"
batch="${TRACCAR_RETENTION_BATCH_SIZE:-10000}"
interval="${TRACCAR_RETENTION_INTERVAL_SECONDS:-86400}"

case "$days" in ''|*[!0-9]*) echo "TRACCAR_RETENTION_DAYS invalide" >&2; exit 1;; esac
case "$batch" in ''|*[!0-9]*) echo "TRACCAR_RETENTION_BATCH_SIZE invalide" >&2; exit 1;; esac
case "$interval" in ''|*[!0-9]*) echo "TRACCAR_RETENTION_INTERVAL_SECONDS invalide" >&2; exit 1;; esac
[ "$days" -ge 1 ] && [ "$days" -le 90 ] || { echo "Rétention hors limites (1..90 jours)" >&2; exit 1; }
[ "$batch" -ge 100 ] && [ "$batch" -le 50000 ] || { echo "Taille de lot hors limites (100..50000)" >&2; exit 1; }
[ "$interval" -ge 3600 ] || { echo "Intervalle de purge trop court" >&2; exit 1; }

psql_run() {
  psql --no-psqlrc --set=ON_ERROR_STOP=1 --quiet --tuples-only --no-align "$@"
}

# Index dédiés au nettoyeur. CREATE INDEX IF NOT EXISTS reste idempotent.
psql_run <<SQL
CREATE INDEX IF NOT EXISTS nt_cleanup_positions_fixtime_idx ON tc_positions (fixtime);
CREATE INDEX IF NOT EXISTS nt_cleanup_events_eventtime_idx ON tc_events (eventtime);
CREATE INDEX IF NOT EXISTS nt_cleanup_events_positionid_idx ON tc_events (positionid);
SQL

delete_old_events() {
  psql_run <<SQL
WITH batch AS (
  SELECT id
  FROM tc_events
  WHERE eventtime < (CURRENT_TIMESTAMP AT TIME ZONE 'UTC') - make_interval(days => $days)
  ORDER BY eventtime, id
  LIMIT $batch
), deleted AS (
  DELETE FROM tc_events AS event
  USING batch
  WHERE event.id = batch.id
  RETURNING event.id
)
SELECT count(*) FROM deleted;
SQL
}

delete_events_for_old_positions() {
  psql_run <<SQL
WITH batch AS (
  SELECT event.id
  FROM tc_events AS event
  JOIN tc_positions AS position ON position.id = event.positionid
  WHERE position.fixtime < (CURRENT_TIMESTAMP AT TIME ZONE 'UTC') - make_interval(days => $days)
  ORDER BY event.id
  LIMIT $batch
), deleted AS (
  DELETE FROM tc_events AS event
  USING batch
  WHERE event.id = batch.id
  RETURNING event.id
)
SELECT count(*) FROM deleted;
SQL
}

delete_old_positions() {
  psql_run <<SQL
WITH batch AS (
  SELECT id
  FROM tc_positions
  WHERE fixtime < (CURRENT_TIMESTAMP AT TIME ZONE 'UTC') - make_interval(days => $days)
  ORDER BY fixtime, id
  LIMIT $batch
), deleted AS (
  DELETE FROM tc_positions AS position
  USING batch
  WHERE position.id = batch.id
  RETURNING position.id
)
SELECT count(*) FROM deleted;
SQL
}

repeat_batches() {
  action="$1"
  while :; do
    deleted="$("$action")"
    case "$deleted" in ''|*[!0-9]*) echo "Réponse inattendue du nettoyeur Traccar" >&2; exit 1;; esac
    [ "$deleted" -gt 0 ] || break
    sleep 1
  done
}

cleanup_once() {
  echo "Début de la purge Traccar (rétention stricte : $days jours)."
  repeat_batches delete_old_events

  # Les colonnes sont des pointeurs d'affichage, pas une archive. Elles ne doivent pas
  # conserver une position ancienne après expiration de la fenêtre.
  psql_run <<SQL >/dev/null
UPDATE tc_devices AS device
SET positionid = NULL, lastupdate = NULL
WHERE device.positionid IS NOT NULL
  AND EXISTS (
    SELECT 1 FROM tc_positions AS position
    WHERE position.id = device.positionid
      AND position.fixtime < (CURRENT_TIMESTAMP AT TIME ZONE 'UTC') - make_interval(days => $days)
  );

UPDATE tc_devices AS device
SET motionpositionid = NULL
WHERE device.motionpositionid IS NOT NULL
  AND EXISTS (
    SELECT 1 FROM tc_positions AS position
    WHERE position.id = device.motionpositionid
      AND position.fixtime < (CURRENT_TIMESTAMP AT TIME ZONE 'UTC') - make_interval(days => $days)
  );
SQL

  repeat_batches delete_events_for_old_positions
  repeat_batches delete_old_positions
  find /opt/traccar/logs -maxdepth 1 -type f -name "tracker-server.log.*" -mtime +3 -delete
  echo "Purge Traccar terminée."
}

while :; do
  cleanup_once
  sleep "$interval"
done
