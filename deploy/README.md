# Deploy PhoneLink on an Ubuntu home server

This setup runs the Node relay as a `systemd` service and serves the static web
dashboard with nginx. nginx also proxies the API and all WebSocket traffic, so
the phone and browser only need port `80` on the LAN (and `443` for WAN/TLS).

The Android client supports both `ws://` and `wss://` (it derives `wss://`
automatically from an `https://` server URL) and reconnects on network changes.
Keep a plain-HTTP LAN deployment on the trusted LAN or a VPN; use TLS for any
public/WAN deployment.

## 1. Install Node.js and nginx

The backend uses the built-in `node:sqlite` module, so it needs **Node.js 22.5
or newer**.

```bash
sudo apt update
sudo apt install -y nginx curl
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt install -y nodejs
node --version   # should be v22.5.0 or newer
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

## 3. Configure the backend

```bash
sudo cp /path/to/phonelink/deploy/backend.env.example /etc/phonelink/backend.env
sudo nano /etc/phonelink/backend.env
```

Set at least:

```bash
PHONELINK_PORT=7842
PHONELINK_BIND=127.0.0.1
PHONELINK_DASHBOARD_URL=http://192.168.1.50/
PHONELINK_QR_HOST=192.168.1.50
PHONELINK_QR_PORT=80
PHONELINK_SERVE_WEB=0
PHONELINK_DB_PATH=/opt/phonelink/data/phonelink.db
PHONELINK_JWT_SECRET=replace-with-openssl-rand-hex-48
PHONELINK_TOP_ADMIN_PASSWORD=replace-with-a-strong-password
PHONELINK_ALLOW_REGISTER=0
```

Replace `192.168.1.50` with the server's LAN IP or hostname. Setting
`PHONELINK_ALLOW_REGISTER=0` disables public admin signup; create admin accounts
from the Android app before locking it down, or call `POST /api/auth/register`
directly. The Top Admin account is seeded on first boot — if you leave
`PHONELINK_TOP_ADMIN_PASSWORD` empty, the generated password is written to
`/opt/phonelink/data/top-admin-bootstrap.txt`.

Then lock down the env file:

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

## 5. Install the nginx site

```bash
sudo cp /path/to/phonelink/deploy/nginx/phonelink.conf /etc/nginx/sites-available/phonelink.conf
sudo nano /etc/nginx/sites-available/phonelink.conf
```

Change `server_name` and the `listen` address if needed. Then enable it:

```bash
sudo ln -s /etc/nginx/sites-available/phonelink.conf /etc/nginx/sites-enabled/
sudo rm -f /etc/nginx/sites-enabled/default
sudo nginx -t
sudo systemctl reload nginx
```

## 6. Open only the LAN port

```bash
sudo ufw allow from 192.168.1.0/24 to any port 80 proto tcp
sudo ufw status
```

Do not open `7842` when nginx proxies everything. If you intentionally run the
relay without nginx, set `PHONELINK_BIND=0.0.0.0` and allow `7842` from the LAN
only.

## 7. Verify

```bash
curl http://192.168.1.50/api/info
sudo systemctl status phonelink-backend
sudo nginx -t
```

Open `http://192.168.1.50/` on a computer on the same network. `api/info` should
report `version: 2` and the dashboard should reach the admin WebSocket at
`/ws/admin`.

Test from the phone:

1. On the Client phone enter `http://192.168.1.50` (port `80`) and choose
   **Continue as Client**; grant the requested permissions.
2. On an Admin phone or the dashboard, claim the Client's pairing QR/token.
3. Confirm the phone shows as online in the fleet list.
4. Open the Screen tab, start mirroring, and approve the phone prompt.
5. Confirm files, commands, and screen streaming work through nginx.

## Updating

```bash
sudo systemctl stop phonelink-backend
sudo rm -rf /opt/phonelink/backend /opt/phonelink/web
sudo cp -r backend /opt/phonelink/backend
sudo cp -r web /opt/phonelink/web
sudo chown -R phonelink:phonelink /opt/phonelink
cd /opt/phonelink/backend && sudo -u phonelink npm ci --omit=dev
sudo systemctl start phonelink-backend
sudo systemctl reload nginx
```

## Production WAN / HTTPS deployment

To expose PhoneLink beyond the LAN (so any phone on any network can reach it), terminate TLS at nginx and proxy WSS to the relay:

1. Point a public DNS name (e.g. `phonelink.example.com`) at the server's public IP.
2. Obtain a certificate (certbot Let's Encrypt) and uncomment the `443 ssl http2` server block in `deploy/nginx/phonelink.conf`.
3. Set `PHONELINK_BIND=127.0.0.1` so the Node relay only listens locally; nginx forwards to it.
4. Set `PHONELINK_DASHBOARD_URL=https://phonelink.example.com/`, `PHONELINK_QR_HOST=phonelink.example.com`, `PHONELINK_QR_PORT=443`.
5. Set `PHONELINK_CORS_ORIGIN=https://phonelink.example.com` and disable open registration (`PHONELINK_ALLOW_REGISTER=0`) — create admin accounts manually instead.
6. Set a strong `PHONELINK_JWT_SECRET` (generate with `openssl rand -hex 48`) and `PHONELINK_TOP_ADMIN_PASSWORD`.
7. Open only ports 80 and 443 on the firewall; keep 7842 firewalled off (nginx proxies it).

```bash
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp
# do NOT open 7842
```

The Android client derives `wss://` automatically from `https://` server URLs via `httpToWsUrl`, and the foreground service now reconnects on network changes (Wi-Fi <-> mobile roaming), so devices stay reachable across networks.

## Notes

- Durable state (users, devices, pairing sessions, locations, policies, audit logs) is stored in SQLite at `PHONELINK_DB_PATH`. Live sockets and the latest screen frame are in memory; restarting the relay disconnects phones and dashboards, but both reconnect.
- One admin can manage multiple phones, and multiple admins can share one server. Each admin sees only their own devices; the Top Admin sees everything and can suspend admin accounts.
- Authentication is admin-login based (public registration is optional). Use TLS + strong passwords when exposed on WAN; on a trusted LAN or VPN the HTTP deployment is acceptable.
- Back up `/opt/phonelink/data/` (SQLite database and JWT secret) along with the env file.
