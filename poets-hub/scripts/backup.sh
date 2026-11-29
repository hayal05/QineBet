#!/usr/bin/env bash
# Dump the Neon database to a compressed (and, if BACKUP_PASSPHRASE is set, encrypted) file.
# Usage: DATABASE_URL=... [BACKUP_PASSPHRASE=...] scripts/backup.sh [output-file-stem]
# Needs pg_dump (version at least as new as the Neon server) and, for encryption, gpg.
set -euo pipefail

: "${DATABASE_URL:?Set DATABASE_URL to the Neon connection string}"
stem="${1:-poetshub-$(date -u +%Y%m%d-%H%M%S)}"
sql="$stem.sql.gz"

pg_dump --no-owner --no-privileges --format=plain "$DATABASE_URL" | gzip -9 > "$sql"

# A dump that is empty or has no tables is a failed backup, even if pg_dump said nothing.
if ! gzip -dc "$sql" | grep -q 'CREATE TABLE'; then
  echo "Backup looks empty (no CREATE TABLE found); deleting it." >&2
  rm -f "$sql"
  exit 1
fi

if [ -n "${BACKUP_PASSPHRASE:-}" ]; then
  # The dump holds emails and password hashes: never leave it unencrypted where others can fetch it.
  printf '%s' "$BACKUP_PASSPHRASE" | gpg --batch --yes --pinentry-mode loopback --passphrase-fd 0 \
    --symmetric --cipher-algo AES256 -o "$sql.gpg" "$sql"
  rm -f "$sql"
  echo "$sql.gpg"
else
  echo "WARNING: BACKUP_PASSPHRASE not set; $sql is NOT encrypted." >&2
  echo "$sql"
fi
