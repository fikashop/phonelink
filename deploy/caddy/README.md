# Deploy PhoneLink with Caddy

This is the Caddy-based alternative to the nginx setup in
[`../README.md`](../README.md). Caddy terminates TLS (automatic Let's Encrypt
certificates), serves the static web dashboard from `/opt/phonelink/web`, and
proxies `/api/*`, `/download/*` (the Device Owner provisioning APK) and every
WebSocket endpoint to the Node relay on `127.0.0.1:7842`.

You do **not** need nginx for this deployment. If nginx is installed, stop and
disable it so Caddy can own ports `80`/`443`:

```bash
sudo systemctl disable --now nginx
```

The systemd service (`deploy/systemd/phonelink-backend.service`) has no nginx
dependency — it only binds the loopback port — so nothing else changes.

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

## 2. Install the backend

Follow steps 2–4 of the [main deploy guide](../README.md#2-create-the-service-user-and-copy-the-project):

```bash
sudo useradd --system --home /opt/phonelink --shell /usr/sbin/nologin phonelink
sudo mkdir -p /opt/phonelink /etc/phonelink

sudo cp -r backend /opt/phonelink/backend
sudo cp -r web /opt/phonelink/web
sudo chown -R phonelink:phonelink /opt/phonelink

cd /opt/phonelink/backend
sudo -u phonelink npm ci --omit=dev

sudo cp /path/to/phonelink/deploy/systemd/phonelink-backend.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now phonelink-backend
sudo systemctl status phonelink-backend
```

## 3. Configure the backend for TLS behind Caddy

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
PHONELINK_JWT_SECRET=replace-with-openssl-rand-hex-48
PHONELINK_TOP_ADMIN_PASSWORD=replace-with-a-strong-password
```

Replace `phonelink.example.com` with your public hostname. Generate the secret
with `openssl rand -hex 48`. Lock the file down and restart:

```bash
sudo chown root:phonelink /etc/phonelink/backend.env
sudo chmod 640 /etc/phonelink/backend.env
sudo systemctl restart phonelink-backend
```

`PHONELINK_SERVE_WEB=0` keeps the relay API-only; Caddy serves the static files.

## 4. Install the Caddy site

```bash
sudo cp /path/to/phonelink/deploy/caddy/Caddyfile.example /etc/caddy/Caddyfile
sudo nano /etc/caddy/Caddyfile    # change phonelink.example.com
```

Validate and (re)load:

```bash
sudo caddy fmt --overwrite /etc/caddy/Caddyfile
sudo caddy validate --config /etc/caddy/Caddyfile
sudo systemctl reload caddy
```

Caddy's graceful reload applies the new config without dropping connections
where possible. Use `sudo systemctl restart caddy` if a reload is not picked up.

### Files the `caddy` user must read

Caddy runs as the `caddy` user. It needs read access to the web root and
traverse access to the parent directory. Do **not** widen permissions on the
database or backend directories.

```bash
sudo chmod 755 /opt/phonelink
sudo chmod -R a+rX /opt/phonelink/web
```

## 5. DNS and firewall

1. Point an `A`/`AAAA` record for your hostname at the server's public IP.
2. Open `80` (HTTP-01 challenge + redirect) and `443` (HTTPS/WSS).
3. Keep `7842` closed — Caddy proxies to it over loopback.

```bash
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp
# do NOT open 7842
```

Caddy obtains and renews certificates automatically once DNS resolves and port
`80`/`443` are reachable.

## 6. Verify

```bash
curl https://phonelink.example.com/api/info   # expect version: 2
sudo systemctl status phonelink-backend
sudo systemctl status caddy
journalctl -u caddy -f                         # TLS + request logs
```

Open `https://phonelink.example.com/` in a browser; the dashboard should reach
the admin WebSocket at `/ws/admin`. Then test from a phone:

1. On the Client phone enter `https://phonelink.example.com` — the Android
   client derives `wss://` automatically.
2. Claim the pairing QR/token from an Admin phone or the dashboard.
3. Confirm the phone shows online, then test screen mirroring, files, and
   commands.

## LAN-only deployment (no public DNS)

If the server is not reachable from the internet, automatic HTTPS cannot
complete. Run the site on plain HTTP instead by changing the site address in
the Caddyfile to an explicit HTTP address:

```caddy
http://192.168.1.50 {
    root * /opt/phonelink/web
    encode gzip zstd

    handle /api/* {
        reverse_proxy 127.0.0.1:7842
    }

    handle /download/* {
        reverse_proxy 127.0.0.1:7842
    }

    @ws {
        path /ws/admin /ws/device /ws/screen /ws/pairing
        path /dashboard /phone /screen
    }
    handle @ws {
        reverse_proxy 127.0.0.1:7842 {
            flush_interval -1
            transport http {
                read_timeout 1h
                write_timeout 1h
            }
        }
    }

    handle {
        try_files {path} /index.html
        file_server
    }
}
```

Then match the backend env to HTTP:

```bash
PHONELINK_DASHBOARD_URL=http://192.168.1.50/
PHONELINK_QR_HOST=192.168.1.50
PHONELINK_QR_PORT=80
PHONELINK_CORS_ORIGIN=http://192.168.1.50
```

Keep this on a trusted LAN or VPN. Do not use Caddy's internal CA for phone
clients — Android will not trust it without a manual CA install.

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

Update `deploy/caddy/Caddyfile.example` and re-copy it only when the routing
config changes.

## Troubleshooting

| Symptom | Likely cause / fix |
| --- | --- |
| `502 Bad Gateway` | `phonelink-backend` is down or not on `127.0.0.1:7842`. Check `systemctl status` and `journalctl -u phonelink-backend`. |
| Certificate not issued | DNS not pointing at the server, or ports 80/443 blocked. Check `journalctl -u caddy`. |
| `403`/`404` on the dashboard | Caddy cannot read `/opt/phonelink/web`, or `PHONELINK_WEB_DIR` mismatch. Fix permissions/`root`. |
| WebSockets drop immediately | Ensure the `reverse_proxy` keeps `flush_interval -1` and the `1h` read/write timeouts. |
| Port already in use | nginx (or another server) still bound to 80/443. `sudo systemctl disable --now nginx`. |
| Phone can't connect | `PHONELINK_QR_HOST`/`PHONELINK_QR_PORT` or `PHONELINK_CORS_ORIGIN` still point at HTTP/LAN values. |

## Notes

- Caddy upgrades WebSockets automatically inside `reverse_proxy`; no manual
  `Upgrade`/`Connection` headers are required.
- Back up `/opt/phonelink/data/` (SQLite database and JWT secret) and
  `/etc/phonelink/backend.env`.
- Durable state lives in SQLite; live sockets and the latest screen frame are
  in memory, so restarting the relay disconnects phones briefly — they
  reconnect automatically.
