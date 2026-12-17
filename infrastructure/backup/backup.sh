#!/bin/sh
# Nightly Postgres backup to a PRIVATE S3-compatible bucket (Cloudflare R2).
# Runs in the `backup` service of docker-compose.prod.yml.
#
#   backup.sh schedule   run every day at BACKUP_HOUR_UTC (the service default)
#   backup.sh now        one backup immediately, then exit
#
# Layout in the bucket:  <YYYY-MM-DD>/<db>.dump  (pg_dump custom format)
#                        <YYYY-MM-DD>/globals.sql (roles)
# Restore: docs/deployment.md, "Restore from a backup".
#
# Never point this at the media bucket: that one is public through its custom
# domain, and a dump holds every identity and session.

set -eu

: "${BACKUP_DATABASES:?}" "${BACKUP_S3_ENDPOINT:?}" "${BACKUP_S3_BUCKET:?}"
: "${BACKUP_S3_ACCESS_KEY_ID:?}" "${BACKUP_S3_SECRET_ACCESS_KEY:?}"
BACKUP_HOUR_UTC="${BACKUP_HOUR_UTC:-19}"
BACKUP_RETENTION_DAYS="${BACKUP_RETENTION_DAYS:-14}"

# rclone reads its remote from these variables — no config file on disk.
export RCLONE_CONFIG_DEST_TYPE=s3
export RCLONE_CONFIG_DEST_PROVIDER=Cloudflare
export RCLONE_CONFIG_DEST_ENDPOINT="$BACKUP_S3_ENDPOINT"
export RCLONE_CONFIG_DEST_ACCESS_KEY_ID="$BACKUP_S3_ACCESS_KEY_ID"
export RCLONE_CONFIG_DEST_SECRET_ACCESS_KEY="$BACKUP_S3_SECRET_ACCESS_KEY"
export RCLONE_CONFIG_DEST_NO_CHECK_BUCKET=true

if ! command -v rclone >/dev/null 2>&1; then
  apk add --no-cache rclone >/dev/null
fi

log() { echo "[backup] $(date -u '+%Y-%m-%dT%H:%M:%SZ') $*"; }

run_backup() {
  day="$(date -u +%Y-%m-%d)"
  dest="DEST:$BACKUP_S3_BUCKET/$day"
  for db in $BACKUP_DATABASES; do
    # Streamed straight to the bucket: the VPS disk never holds a full dump.
    pg_dump --format=custom --no-owner --dbname="$db" | rclone rcat "$dest/$db.dump"
    log "uploaded $day/$db.dump"
  done
  pg_dumpall --globals-only --no-role-passwords | rclone rcat "$dest/globals.sql"
  log "uploaded $day/globals.sql"
  rclone delete --min-age "${BACKUP_RETENTION_DAYS}d" "DEST:$BACKUP_S3_BUCKET"
  rclone rmdirs --leave-root "DEST:$BACKUP_S3_BUCKET" 2>/dev/null || true
  log "done; kept the last $BACKUP_RETENTION_DAYS days"
}

seconds_until_next_run() {
  now=$(date -u +%s)
  today_run=$(date -u -d "$(date -u +%Y-%m-%d) ${BACKUP_HOUR_UTC}:00:00" +%s 2>/dev/null \
    || date -u -D '%Y-%m-%d %H:%M:%S' -d "$(date -u +%Y-%m-%d) ${BACKUP_HOUR_UTC}:00:00" +%s)
  if [ "$today_run" -le "$now" ]; then today_run=$((today_run + 86400)); fi
  echo $((today_run - now))
}

case "${1:-schedule}" in
  now)
    run_backup
    ;;
  schedule)
    log "scheduled daily at ${BACKUP_HOUR_UTC}:00 UTC for: $BACKUP_DATABASES"
    while true; do
      wait_s=$(seconds_until_next_run)
      log "next run in ${wait_s}s"
      sleep "$wait_s"
      # A failed night must not kill the loop — log it and try again tomorrow.
      run_backup || log "FAILED — check credentials and bucket"
    done
    ;;
  *)
    echo "usage: backup.sh [schedule|now]" >&2
    exit 2
    ;;
esac
