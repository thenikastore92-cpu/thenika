#!/usr/bin/env bash
# Pull the latest website version from GitHub and restart. Usage (as root): bash /opt/thenika/deploy/update.sh
set -euo pipefail
cd /opt/thenika
sudo -u nika git pull --ff-only
sudo -u nika npm ci --omit=dev || sudo -u nika npm install --omit=dev
systemctl restart thenika
echo "Updated and restarted. Status:"; systemctl --no-pager status thenika | head -5
