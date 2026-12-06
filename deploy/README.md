# Deploy PhoneLink on an Ubuntu home server

This setup runs the Node relay as a `systemd` service and serves the static web
dashboard with **Caddy**. Caddy also proxies the API and all WebSocket traffic,
so the phone and browser only need ports `80`/`443` on the network. Caddy
obtains and renews TLS certificates automatically, so a single hostname (e.g.
`phonelink.example.com`) serves both the dashboard and the backend.

The Caddy site config lives in [`caddy/Caddyfile.example`](caddy/Caddyfile.example);
a more detailed walkthrough (including a LAN-only HTTP variant) is in
[`caddy/README.md`](caddy/README.md).

Prefer nginx? It still works as an alternative — see
[Alternative: nginx](#alternative-nginx-optional) at the end.

The Android client supports both `ws://` and `wss://` (it derives `wss://`
automatically from an `https://` server URL) and reconnects on network changes.
Keep a plain-HTTP LAN deployment on the trusted LAN or a VPN; use TLS for any
public/WAN deployment.

## 1. Install Node.js and Caddy

The backend uses the built-in `node:sqlite` module, so it needs **Node.js 22.5
or newer**.

```bash
sudo apt update
sudo apt install -y curl
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt install -y nodejs
node --version   # should be v22.5.0 or newer
```

Install Caddy from the official repository:

```bash
sudo apt install -y debian-keyring debian-archive-keyring apt-transport-https
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' \
  | sudo gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' \
  | sudo tee /etc/apt/sources.list.d/caddy-stable.list
sudo apt update
sudo apt install -y caddy
caddy version
```

If nginx is already installed, stop and disable it so Caddy can own ports
`80`/`443`:

```bash
sudo systemctl disable --now nginx
```

## 2. Create the service user and copy the project

```bash
sudo useradd --system --home /opt/phonelink --shell /usr/sbin/nologin phonelink
sudo mkdir -p /opt/phonelink /etc/phonelink

sudo cp -r backend /opt/phonelink/backend
sudo cp -r web /opt/phonelink/web
sudo chown -R phonelink:phonelink /opt/phonelink
```

Install backend dependencies as the service user:

```bash
cd /opt/phonelink/backend
sudo -u phonelink npm ci --omit=dev
```

## 3. Configure the backend for Caddy

```bash
sudo cp /path/to/phonelink/deploy/backend.env.example /etc/phonelink/backend.env
sudo nano /etc/phonelink/backend.env
```

Set at least:

```bash
PHONELINK_PORT=7842
PHONELINK_BIND=127.0.0.1
PHONELINK_SERVE_WEB=0
PHONELINK_WEB_DIR=/opt/phonelink/web
PHONELINK_DB_PATH=/opt/phonelink/data/phonelink.db
PHONELINK_DASHBOARD_URL=https://phonelink.example.com/
PHONELINK_QR_HOST=phonelink.example.com
PHONELINK_QR_PORT=443
PHONELINK_CORS_ORIGIN=https://phonelink.example.com
PHONELINK_ALLOW_REGISTER=0
PHONELINK_PROVISIONING_INVITE_TTL_MS=86400000
PHONELINK_APK_PATH=/opt/phonelink/app-release.apk
PHONELINK_JWT_SECRET=replace-with-openssl-rand-hex-48
PHONELINK_TOP_ADMIN_PASSWORD=replace-with-a-strong-password
```

Replace `phonelink.example.com` with your public hostname; it is the same name
used by Caddy for both the dashboard and the backend. Generate the JWT secret
with `openssl rand -hex 48`.

- `PHONELINK_BIND=127.0.0.1` keeps the relay off the public interface; Caddy
  forwards to it over loopback.
- `PHONELINK_SERVE_WEB=0` keeps the relay API-only; Caddy serves the static web
  files directly.

Setting `PHONELINK_ALLOW_REGISTER=0` disables public admin signup; create admin
accounts from the Android app before locking it down, or call
`POST /api/auth/register` directly. The Top Admin account is seeded on first
boot — if you leave `PHONELINK_TOP_ADMIN_PASSWORD` empty, the generated password
is written to `/opt/phonelink/data/top-admin-bootstrap.txt`.

Lock down the env file:

```bash
sudo chown root:phonelink /etc/phonelink/backend.env
sudo chmod 640 /etc/phonelink/backend.env
```

## 4. Install the systemd service

```bash
sudo cp /path/to/phonelink/deploy/systemd/phonelink-backend.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now phonelink-backend
sudo systemctl status phonelink-backend
```

The relay logs to the journal:

```bash
journalctl -u phonelink-backend -f
```

The service has no nginx/Caddy dependency; it only binds `127.0.0.1:7842`.

## 5. Install the Caddy site

```bash
sudo cp /path/to/phonelink/deploy/caddy/Caddyfile.example /etc/caddy/Caddyfile
sudo nano /etc/caddy/Caddyfile    # replace phonelink.example.com with your hostname
```

Caddy runs as the `caddy` user, so it needs read access to the web root and
traverse access to its parent. Do **not** widen permissions on the database or
backend directories:

```bash
sudo chmod 755 /opt/phonelink
sudo chmod -R a+rX /opt/phonelink/web
```

Validate the config and apply it:

```bash
sudo caddy fmt --overwrite /etc/caddy/Caddyfile
sudo caddy validate --config /etc/caddy/Caddyfile
sudo systemctl reload caddy
```

The Caddyfile already handles: static dashboard with SPA fallback, `/api/*`,
the provisioning APK at `/download/*`, the WebSocket endpoints (`/ws/admin`, `/ws/device`, `/ws/screen`, `/ws/pairing`)
plus the legacy `/dashboard`, `/phone`, `/screen` routes, security headers, and
long read/write timeouts for streaming. Caddy upgrades WebSockets
automatically, so no manual `Upgrade`/`Connection` headers are needed.

## 6. DNS and firewall

1. Point an `A`/`AAAA` record for your hostname (e.g.
   `phonelink.example.com`) at the server's public IP.
2. Open `80` (HTTP-01 challenge + redirect) and `443` (HTTPS/WSS).
3. Keep `7842` closed — Caddy proxies to it over loopback.

```bash
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp
# do NOT open 7842
```

Once DNS resolves and port `80`/`443` are reachable, Caddy obtains and renews
the certificate automatically.

## 7. Verify

```bash
curl https://phonelink.example.com/api/info   # expect version: 2
sudo systemctl status phonelink-backend
sudo systemctl status caddy
journalctl -u caddy -f                         # TLS + request logs
```

Open `https://phonelink.example.com/` in a browser; the dashboard should reach
the admin WebSocket at `/ws/admin`.

Test from the phone:

1. On the Client phone enter `https://phonelink.example.com` — the Android
   client derives `wss://` automatically. Grant the requested permissions.
2. On an Admin phone or the dashboard, claim the Client's pairing QR/token.
3. Confirm the phone shows as online in the fleet list.
4. Open the Screen tab, start mirroring, and approve the phone prompt.
5. Confirm files, commands, and screen streaming work through Caddy.

### LAN-only deployment (no public DNS)

If the server is not reachable from the internet, automatic HTTPS cannot
complete. Serve it over plain HTTP instead by changing the site address in the
Caddyfile to an explicit HTTP address (e.g. `http://192.168.1.50`), and match
the env to HTTP:

```bash
PHONELINK_DASHBOARD_URL=http://192.168.1.50/
PHONELINK_QR_HOST=192.168.1.50
PHONELINK_QR_PORT=80
PHONELINK_CORS_ORIGIN=http://192.168.1.50
```

See [`caddy/README.md`](caddy/README.md#lan-only-deployment-no-public-dns) for
the full HTTP Caddyfile. Keep this on a trusted LAN or VPN.

## Updating

```bash
sudo systemctl stop phonelink-backend
sudo rm -rf /opt/phonelink/backend /opt/phonelink/web
sudo cp -r backend /opt/phonelink/backend
sudo cp -r web /opt/phonelink/web
sudo chown -R phonelink:phonelink /opt/phonelink
sudo chmod 755 /opt/phonelink
sudo chmod -R a+rX /opt/phonelink/web
cd /opt/phonelink/backend && sudo -u phonelink npm ci --omit=dev
sudo systemctl start phonelink-backend
sudo systemctl reload caddy
```

Re-copy `deploy/caddy/Caddyfile.example` only when the routing config changes.

## Alternative: nginx (optional)

nginx can replace Caddy if you prefer it. The full, commented template is in
[`nginx/phonelink.conf`](nginx/phonelink.conf). In short:

```bash
sudo apt install -y nginx
sudo cp /path/to/phonelink/deploy/nginx/phonelink.conf /etc/nginx/sites-available/phonelink.conf
sudo nano /etc/nginx/sites-available/phonelink.conf   # set server_name, TLS
sudo ln -s /etc/nginx/sites-available/phonelink.conf /etc/nginx/sites-enabled/
sudo rm -f /etc/nginx/sites-enabled/default
sudo nginx -t
sudo systemctl reload nginx
```

Use certbot for certificates (`sudo certbot --nginx -d phonelink.example.com`)
and uncomment the `443 ssl http2` server block. With nginx, keep the same
backend env (`PHONELINK_BIND=127.0.0.1`, `PHONELINK_SERVE_WEB=0`) and the same
`https://phonelink.example.com` values for `PHONELINK_DASHBOARD_URL`,
`PHONELINK_QR_HOST`, `PHONELINK_QR_PORT=443` and `PHONELINK_CORS_ORIGIN`. Do not
run nginx and Caddy at the same time — they both bind ports 80/443.

## Troubleshooting

| Symptom | Likely cause / fix |
| --- | --- |
| `502 Bad Gateway` | `phonelink-backend` is down or not on `127.0.0.1:7842`. Check `systemctl status` and `journalctl -u phonelink-backend`. |
| Certificate not issued | DNS not pointing at the server, or ports 80/443 blocked. Check `journalctl -u caddy`. |
| `403`/`404` on the dashboard | Caddy cannot read `/opt/phonelink/web`, or `PHONELINK_WEB_DIR` mismatch. Fix permissions / `root`. |
| WebSockets drop immediately | Ensure the Caddy `reverse_proxy` keeps `flush_interval -1` and the `1h` read/write timeouts. |
| Port already in use | nginx (or another server) still bound to 80/443. `sudo systemctl disable --now nginx`. |
| Phone can't connect | `PHONELINK_QR_HOST`/`PHONELINK_QR_PORT` or `PHONELINK_CORS_ORIGIN` still point at HTTP/LAN values. |

## Notes

- Durable state (users, devices, pairing sessions, locations, policies, audit logs) is stored in SQLite at `PHONELINK_DB_PATH`. Live sockets and the latest screen frame are in memory; restarting the relay disconnects phones and dashboards, but both reconnect.
- One admin can manage multiple phones, and multiple admins can share one server. Each admin sees only their own devices; the Top Admin sees everything and can suspend admin accounts.
- Authentication is admin-login based (public registration is optional). Use TLS + strong passwords when exposed on WAN; on a trusted LAN or VPN the HTTP deployment is acceptable.
- Back up `/opt/phonelink/data/` (SQLite database and JWT secret) along with the env file.
