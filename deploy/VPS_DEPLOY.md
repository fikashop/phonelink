# Deploy PhoneLink on the VPS (PM2 + Caddy)

Production entry point: **https://phonelink.fikashop.app**

```
Internet ──443──▶ Caddy (already on the VPS, automatic Let's Encrypt)
                    ├─ /api/, /ws/*, /download/* → backend 127.0.0.1:7842 (PM2: phonelink)
                    └─ /                          → Next console 127.0.0.1:4173 (PM2: phonelink-web)
```

Config lives in a single project-root **`.env`** on the server (git-ignored,
never committed). Processes run under PM2 (`ecosystem.config.cjs` at the
repo root). No nginx, no systemd units, no DDNS needed on this deployment.

## 1. Prerequisites

- DNS: A record `phonelink.fikashop.app` → VPS public IP (Caddy cannot issue
  the certificate until the name resolves here; ports 80/443 reachable).
- Node.js 22.5+ on the VPS (backend uses built-in `node:sqlite`) and PM2.

## 2. Pull and build

```bash
git clone <repo-url> ~/phonelink        # or your existing checkout
cd ~/phonelink

# Up to date?
git pull
git rev-parse --short HEAD

cd backend && npm ci --omit=dev && cd ..
cd web-next && npm ci && npm run build && cd ..
```

> If the VPS has ≤2 GB RAM, add swap before the web build:
> `sudo fallocate -l 2G /swapfile && sudo chmod 600 /swapfile && sudo mkswap /swapfile && sudo swapon /swapfile`

> **APK metadata parsing (optional):** App Repository uploads read package,
> version, and signer from the APK via Android SDK `aapt2`/`apksigner` when
> present (`command -v aapt2`). Without them, uploads still work — the uploader
> supplies package name and version code in the console form instead. The web
> build itself never needs the Android SDK.

## 3. Configure (.env at project root)

```bash
cd ~/phonelink
cp .env.example .env
chmod 600 .env
nano .env
```

Fill in at least:

```bash
PHONELINK_DB_PATH=/home/<your-user>/phonelink/data/phonelink.db   # adjust to your checkout path
PHONELINK_JWT_SECRET=<output of: openssl rand -hex 48>
PHONELINK_TOP_ADMIN_PASSWORD=<strong-unique-password, 12+ chars>
```

Everything else in `.env.example` is pre-set for this deployment
(loopback bind, `SERVE_WEB=0`, domain/CORS/QR host, registration open,
minimum password 12). The database, tables, JWT-secret file fallback and
Top Admin account are **auto-created on first start** — nothing to generate.
If you clone into a different path than `/opt/phonelink`, set
`PHONELINK_DB_PATH` accordingly (the ecosystem file does not set it).

After your first Top Admin login + password change, **remove** the
`PHONELINK_TOP_ADMIN_PASSWORD` line from `.env` and restart the backend —
while it's set, restarts reset the Top Admin password to the env value.

## 4. Start services (PM2)

```bash
npm install -g pm2        # if not present
pm2 start ecosystem.config.cjs
pm2 save
pm2 startup               # run the printed sudo command once (survive reboots)
pm2 status
curl -s http://127.0.0.1:7842/api/info
curl -s -o /dev/null -w 'web:%{http_code}\n' http://127.0.0.1:4173/
```

## 5. Caddy site (append — do not overwrite other sites)

Back up first, append the PhoneLink site, validate, reload:

```bash
sudo cp /etc/caddy/Caddyfile /etc/caddy/Caddyfile.bak
cat deploy/caddy/Caddyfile.example >> /tmp/phonelink-site.caddyfile
sudo sh -c 'cat /tmp/phonelink-site.caddyfile >> /etc/caddy/Caddyfile'
sudo caddy fmt --overwrite /etc/caddy/Caddyfile
sudo caddy validate --config /etc/caddy/Caddyfile
sudo systemctl reload caddy
sudo journalctl -u caddy -n 30 --no-pager   # watch for certificate issuance
```

Caddy obtains and auto-renews the Let's Encrypt certificate once DNS
resolves to this server and ports 80/443 are reachable. The snippet routes
`/` to the Next console (4173) and `/api/*` + WebSockets to the backend
(7842), both loopback-only, with query-string-redacted access logs.

## 6. Firewall

```bash
sudo ufw allow OpenSSH
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp
sudo ufw enable
# 7842 and 4173 stay closed (loopback only, reached via Caddy)
```

## 7. Verify

```bash
curl https://phonelink.fikashop.app/api/info        # {"version":2,...}
curl -s -o /dev/null -w '%{http_code}\n' https://phonelink.fikashop.app/
```

Open the site, register/sign in as an administrator, then pair a phone:
on the client it now connects to `https://phonelink.fikashop.app`
automatically (no URL entry) — claim it from **Enrollment → Create Pairing
QR** in the web console and confirm ONLINE + mirror/commands.

## 8. Operate

- **Updates:** `git pull`, rebuild `web-next` if it changed,
  `pm2 restart phonelink phonelink-web`, reload Caddy only if its file changed.
- **Backups:** nightly SQLite-safe copy **plus the APK repository blobs** — both
  together, or version downloads 404 after a restore:
  `sqlite3 <db-path> ".backup ~/backups/phonelink-$(date +%F).db"` and
  `tar czf ~/backups/phonelink-apks-$(date +%F).tar.gz -C <data-dir> apk`
  (keep 7, copy off-server; `<data-dir>` is `PHONELINK_APK_DIR`, default: alongside the DB).
- **Logs:** `pm2 logs`; `/var/log/caddy/phonelink.access.log` (redacted).
- **SSH:** key-only auth + fail2ban recommended.

## Optional: migrate an existing database instead of starting fresh

Only needed if accounts/devices from another deployment must survive.
Stop that backend, copy `phonelink.db` (+ `-wal`/`-shm`) into the data dir
from step 3 and set `PHONELINK_JWT_SECRET` from the old
`data/.jwt_secret` file. Phones paired against a different origin must
still be reset and re-paired against `https://phonelink.fikashop.app`.
