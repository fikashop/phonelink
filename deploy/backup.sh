#!/usr/bin/env bash
# Nightly PhoneLink backup: database (PostgreSQL when PHONELINK_DATABASE_URL
# is set, otherwise the SQLite file) + APK repository blobs.
# Both halves are needed — snapshots together, restores together.
# Install on the server with:
#   echo "30 3 * * * /bin/bash $HOME/phonelink/deploy/backup.sh >> $HOME/backups/backup.log 2>&1" | crontab -
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ENV_FILE="$ROOT_DIR/.env"

get_env() {
  grep -E "^$1=" "$ENV_FILE" 2>/dev/null | tail -1 | cut -d= -f2- || true
}

DB_PATH="$(get_env PHONELINK_DB_PATH)"
DB_PATH="${DB_PATH:-$ROOT_DIR/backend/data/phonelink.db}"
APK_DIR="$(get_env PHONELINK_APK_DIR)"
APK_DIR="${APK_DIR:-$(dirname "$DB_PATH")/apk}"
BACKUP_DIR="${PHONELINK_BACKUP_DIR:-$HOME/backups}"
STAMP="$(date +%F)"

mkdir -p "$BACKUP_DIR"

DATABASE_URL="$(get_env PHONELINK_DATABASE_URL)"
if [ -n "$DATABASE_URL" ]; then
  # PostgreSQL snapshot (libpq URI; socket peer auth works for the app user).
  pg_dump "$DATABASE_URL" > "$BACKUP_DIR/phonelink-$STAMP.sql"
else
  # Consistent SQLite snapshot via the stdlib backup API (safe under WAL).
  python3 - "$DB_PATH" "$BACKUP_DIR/phonelink-$STAMP.db" <<'PY'
import sqlite3, sys
src = sqlite3.connect(sys.argv[1])
dst = sqlite3.connect(sys.argv[2])
src.backup(dst)
dst.close()
src.close()
PY
fi

# APK repository blobs (immutable, content-addressed by SHA-256).
if [ -d "$APK_DIR" ]; then
  tar czf "$BACKUP_DIR/phonelink-apks-$STAMP.tar.gz" -C "$(dirname "$APK_DIR")" "$(basename "$APK_DIR")"
fi

# Retention: keep the newest 7 of each.
ls -t "$BACKUP_DIR"/phonelink-*.db 2>/dev/null | tail -n +8 | xargs -r rm -f
ls -t "$BACKUP_DIR"/phonelink-*.sql 2>/dev/null | tail -n +8 | xargs -r rm -f
ls -t "$BACKUP_DIR"/phonelink-apks-*.tar.gz 2>/dev/null | tail -n +8 | xargs -r rm -f

echo "[$(date '+%F %T')] backup -> $BACKUP_DIR/phonelink-$STAMP.$( [ -n "$DATABASE_URL" ] && echo sql || echo db )$( [ -f "$BACKUP_DIR/phonelink-apks-$STAMP.tar.gz" ] && echo " + phonelink-apks-$STAMP.tar.gz" )"
