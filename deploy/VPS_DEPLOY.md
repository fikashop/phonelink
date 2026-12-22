# Deploy PhoneLink on the VPS (Caddy + systemd)

Production entry point: **https://phonelink.fikashop.app**

```
Internet ──443──▶ Caddy (VPS, automatic Let's Encrypt)
                    ├─ /api/, /ws/*, /download/* → backend 127.0.0.1:7842 (phonelink-backend)
                    └─ /                          → Next console 127.0.0.1:4173 (phonelink-web)
```

Prerequisites on the VPS: Ubuntu with SSH sudo access, DNS A record
`phonelink.fikashop.app` → VPS public IP (register it first; Caddy cannot
issue the certificate until the name resolves to this server), ports 80/443
reachable. Caddy is already installed — do not touch other sites in
`/etc/caddy/Caddyfile`; **append** the PhoneLink site.

## 1. System packages

```bash
sudo apt update
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt install -y nodejs git
node --version   # v22.5+
caddy version
```

If the VPS has ≤2 GB RAM, add swap before building the web console:

```bash
sudo fallocate -l 2G /swapfile && sudo chmod 600 /swapfile && sudo mkswap /swapfile && sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
```

## 2. Pull and build

```bash
sudo useradd --system --home /opt/phonelink --shell /usr/sbin/nologin phonelink || true
sudo mkdir -p /opt/phonelink /etc/phonelink /opt/phonelink/data
sudo chown -R phonelink:phonelink /opt/phonelink

# FILL IN: your git host/remote for this repo (e.g. the fikashop remote)
sudo -u phonelink git clone <repo-url> /opt/phonelink/src
sudo chown -R phonelink:phonelink /opt/phonelink/src

cd /opt/phonelink/src/backend && sudo -u phonelink npm ci --omit=dev
cd /opt/phonelink/src/web-next && sudo -u phonelink npm ci && sudo -u phonelink npm run build
```

> The commands above assume the clone path `/opt/phonelink/src`. Adjust the
> systemd units' `WorkingDirectory` if you clone somewhere else (the units in
> `deploy/systemd/` expect `/opt/phonelink/backend` and `/opt/phonelink/web-next` —
> symlink them if needed, e.g.
> `ln -s /opt/phonelink/src/backend /opt/phonelink/backend`).

## 3. Backend environment (secrets live only here)

```bash
sudo cp deploy/backend.env.example /etc/phonelink/backend.env
sudo nano /etc/phonelink/backend.env
```

Set at least (see the example file for all keys):

```bash
PHONELINK_BIND=127.0.0.1
PHONELINK_SERVE_WEB=0
PHONELINK_DASHBOARD_URL=https://phonelink.fikashop.app/
PHONELINK_QR_HOST=phonelink.fikashop.app
PHONELINK_QR_PORT=443
PHONELINK_CORS_ORIGIN=https://phonelink.fikashop.app
PHONELINK_ALLOW_REGISTER=1
PHONELINK_MIN_PASSWORD_LENGTH=12
PHONELINK_JWT_SECRET=<openssl rand -hex 48>
PHONELINK_TOP_ADMIN_PASSWORD=<strong-unique-password>
```

```bash
sudo chown root:phonelink /etc/phonelink/backend.env
sudo chmod 640 /etc/phonelink/backend.env
```

Do **not** set `PHONELINK_WEB_PROXY` in this deployment (Caddy routes pages
to Next directly). The DB defaults to `/opt/phonelink/data/phonelink.db`
(fresh database; the Top Admin is seeded on first start — log in once,
change the password, then remove it from the env file).

## 4. Services

```bash
sudo cp deploy/systemd/phonelink-backend.service /etc/systemd/system/
sudo cp deploy/systemd/phonelink-web.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now phonelink-backend phonelink-web
sudo systemctl status phonelink-backend phonelink-web
curl -s http://127.0.0.1:7842/api/info
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:4173/
```

## 5. Caddy site (append, don't overwrite)

```bash
cat deploy/caddy/Caddyfile.example >> /tmp/phonelink-site.caddyfile
sudo cat /tmp/phonelink-site.caddyfile >> /etc/caddy/Caddyfile
sudo install -d -o caddy -g caddy -m 750 /var/log/caddy
sudo caddy fmt --overwrite /etc/caddy/Caddyfile
sudo caddy validate --config /etc/caddy/Caddyfile
sudo systemctl reload caddy
sudo journalctl -u caddy -n 30 --no-pager   # watch for certificate issuance
```

Caddy obtains and auto-renews the Let's Encrypt certificate once DNS
resolves to the VPS and ports 80/443 are reachable.

## 6. Firewall

```bash
sudo ufw allow OpenSSH
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp
sudo ufw enable
# 7842 and 4173 stay closed (loopback only)
```

## 7. Verify

```bash
curl https://phonelink.fikashop.app/api/info        # {"version":2,...}
curl -s -o /dev/null -w '%{http_code}\n' https://phonelink.fikashop.app/
```

Open `https://phonelink.fikashop.app/` in a browser, register/sign in as an
administrator, then pair a phone: on the client enter
`https://phonelink.fikashop.app` (the app derives `wss://` automatically),
claim it from the web console (**Enrollment → Create Pairing QR**), and
confirm ONLINE + mirror/commands work.

## 8. Operate

- **Updates:** `git pull` in the clone, rebuild `web-next`, restart
  `phonelink-backend` + `phonelink-web`, validate + reload Caddy if the
  Caddyfile changed.
- **Backups:** nightly SQLite-safe copy, e.g.
  `sqlite3 /opt/phonelink/data/phonelink.db ".backup /opt/backup/phonelink-$(date +%F).db"`
  (keep 7 days, off-server copy recommended).
- **Logs:** `journalctl -u phonelink-backend -f-`;
  `/var/log/caddy/phonelink.access.log` is query-string-redacted by design.
- **SSH:** key-only auth + `fail2ban` recommended; never expose 7842/4173.

## Optional: migrate the PC database instead of starting fresh

Only needed if existing accounts/devices on the PC deployment must survive.
Stop the PC backend, copy `backend/data/phonelink.db` (+ `-wal`/`-shm`) and
`backend/data/.jwt_secret` into `/opt/phonelink/data/`, set
`PHONELINK_JWT_SECRET` from the copied `.jwt_secret`, then start the service
and repoint DNS. Phones already paired against the old PC origin must be
reset and re-paired against `https://phonelink.fikashop.app` either way.
