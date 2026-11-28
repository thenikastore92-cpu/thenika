#!/usr/bin/env bash
# The Nika — one-time server setup for Ubuntu 22.04/24.04 (AWS Lightsail).
# Usage (as root):  bash install.sh https://github.com/<you>/thenika.git thenikastore.in
set -euo pipefail
REPO="${1:-https://github.com/thenikastore92-cpu/thenika.git}"
DOMAIN="${2:-thenikastore.in}"
APP=/opt/thenika
say(){ printf '\n\033[1;35m==> %s\033[0m\n' "$*"; }

say "Updating the server"
export DEBIAN_FRONTEND=noninteractive
apt-get update -y && apt-get upgrade -y
apt-get install -y curl git ufw debian-keyring debian-archive-keyring apt-transport-https gnupg

say "Installing Node.js 22"
curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
apt-get install -y nodejs

say "Installing Caddy (automatic HTTPS)"
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor --yes -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' > /etc/apt/sources.list.d/caddy-stable.list
apt-get update -y && apt-get install -y caddy

say "Firewall: allow SSH and web only"
ufw allow OpenSSH && ufw allow 80/tcp && ufw allow 443/tcp && ufw --force enable

say "Downloading the website"
id -u nika >/dev/null 2>&1 || useradd --system --create-home --home-dir /home/nika --shell /usr/sbin/nologin nika
if [ -d "$APP/.git" ]; then git -c safe.directory="$APP" -C "$APP" pull --ff-only; else git clone "$REPO" "$APP"; fi
cd "$APP" && npm ci --omit=dev || npm install --omit=dev

if [ ! -f "$APP/.env" ]; then
  SETUP_TOKEN=$(node -e "console.log(require('crypto').randomBytes(16).toString('hex'))")
  cat > "$APP/.env" <<ENV
PORT=3000
NODE_ENV=production
SESSION_SECRET=$(node -e "console.log(require('crypto').randomBytes(32).toString('hex'))")
SETUP_TOKEN=$SETUP_TOKEN
RAZORPAY_KEY_ID=
RAZORPAY_KEY_SECRET=
RAZORPAY_WEBHOOK_SECRET=
DEMO_PAYMENTS=1
DATA_DIR=/var/lib/thenika
SITE_URL=https://$DOMAIN
WA_TOKEN=
WA_PHONE_ID=
WA_APP_SECRET=
WA_VERIFY_TOKEN=$(node -e "console.log(require('crypto').randomBytes(12).toString('hex'))")
WA_ORDER_TEMPLATE=
WA_TEMPLATE_LANG=en
ENV
  chmod 600 "$APP/.env"
fi
mkdir -p /var/lib/thenika /var/backups/thenika
chown -R nika:nika "$APP" /var/lib/thenika

say "Starting the website as a service"
cat > /etc/systemd/system/thenika.service <<UNIT
[Unit]
Description=The Nika online store
After=network.target
[Service]
User=nika
WorkingDirectory=$APP
ExecStart=/usr/bin/node server.js
Restart=always
RestartSec=3
Environment=NODE_ENV=production
[Install]
WantedBy=multi-user.target
UNIT
systemctl daemon-reload && systemctl enable --now thenika

say "Connecting $DOMAIN with HTTPS"
cat > /etc/caddy/Caddyfile <<CADDY
$DOMAIN, www.$DOMAIN {
  encode gzip
  request_body {
    max_size 100MB
  }
  reverse_proxy localhost:3000
}
CADDY
systemctl restart caddy

say "Daily backups of orders, products and photos (kept 30 days)"
cat > /etc/cron.daily/thenika-backup <<'CRON'
#!/bin/sh
tar czf /var/backups/thenika/thenika-$(date +%F).tgz -C /var/lib thenika
find /var/backups/thenika -name 'thenika-*.tgz' -mtime +30 -delete
CRON
chmod +x /etc/cron.daily/thenika-backup


say "Done!"
echo "Store:  https://$DOMAIN   (works once the domain's DNS points to this server)"
echo "Admin:  https://$DOMAIN/admin"
echo "First owner login: https://$DOMAIN/admin/setup?token=$(grep ^SETUP_TOKEN= $APP/.env | cut -d= -f2)"
echo "Check status any time with:  systemctl status thenika"
