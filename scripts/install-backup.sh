#!/usr/bin/env bash
# Installs (or updates) the weekly backup: Sundays about 03:40, or as soon as the Pi is next on.
# Run as your normal user, not with sudo: it asks for sudo itself.
set -euo pipefail
[ "$(id -u)" -ne 0 ] || { echo "Run this without sudo"; exit 1; }
REPO="$(cd "$(dirname "$0")/.." && pwd)"

sudo tee /etc/systemd/system/house-viewer-backup.service > /dev/null <<EOF
[Unit]
Description=House viewer backup
Wants=network-online.target
After=docker.service network-online.target
RequiresMountsFor=/mnt/ssd

[Service]
Type=oneshot
User=$USER
ExecStart=/usr/bin/bash $REPO/scripts/backup.sh
Nice=10
EOF

sudo tee /etc/systemd/system/house-viewer-backup.timer > /dev/null <<EOF
[Unit]
Description=House viewer backup every week

[Timer]
OnCalendar=Sun *-*-* 03:40
RandomizedDelaySec=10min
Persistent=true

[Install]
WantedBy=timers.target
EOF

sudo systemctl daemon-reload
sudo systemctl enable --now house-viewer-backup.timer
systemctl list-timers house-viewer-backup.timer --no-pager
