#!/usr/bin/env bash
# Weekly backup on the Pi: saves a copy if anything has changed, then copies the backups to
# BACKUP_RCLONE_REMOTE if that is set in .env. Run it by hand at any time.
set -euo pipefail
cd "$(dirname "$0")/.."

setting() { sed -n "s/^$1=//p" .env | tail -n 1 | tr -d '\r'; }
SSD_DIR="$(setting SSD_DIR)"
REMOTE="$(setting BACKUP_RCLONE_REMOTE)"

docker compose run --rm --no-deps -T house-api python backup.py

# Also when nothing changed: last week's copy may not have got there.
if [ -n "$REMOTE" ]; then
  # Never let an empty folder wipe the copy.
  ls "$SSD_DIR"/backups/db/house-*.db > /dev/null
  rclone sync "$SSD_DIR/backups" "$REMOTE" --quiet
  echo "Copied to $REMOTE"
fi
