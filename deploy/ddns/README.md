# Public access via DuckDNS + Let's Encrypt

Stable public name: **phonelink.duckdns.org** → this PC's dynamic
public IP → router WAN 443 → nginx 443 (`deploy/nginx/phonelink-ddns.conf`)
→ Next (pages) / backend loopback (API+WS). FikaStudio keeps its own 443
server block; SNI/Host routing separates them.

## One-time setup (your hands, needs your DuckDNS token)

1. Subdomain `phonelink` is registered (points at the current public IP).
   Copy your DuckDNS token from the account page for the env file below.
2. Create the env file **yourself** (never paste the token into git issues):
   ```bash
   sudo install -d -m 750 /etc/phonelink
   sudo nano /etc/phonelink/ddns.env   # then paste:
   # DUCKDNS_TOKEN=<your-token>
   # DUCKDNS_DOMAIN=phonelink
   sudo chmod 600 /etc/phonelink/ddns.env
   sudo install -m 755 deploy/ddns/update-duckdns.sh /usr/local/bin/phonelink-update-duckdns.sh
   sudo install -m 755 deploy/ddns/certbot-duckdns-auth.sh /usr/local/bin/phonelink-certbot-duckdns-auth.sh
   sudo install -m 755 deploy/ddns/certbot-duckdns-cleanup.sh /usr/local/bin/phonelink-certbot-duckdns-cleanup.sh
   sudo install -m 644 deploy/systemd/phonelink-ddns.service /etc/systemd/system/
   sudo install -m 644 deploy/systemd/phonelink-ddns.timer /etc/systemd/system/
   sudo systemctl daemon-reload
   sudo systemctl enable --now phonelink-ddns.timer
   sudo systemctl start phonelink-ddns.service   # first update right now
   getent hosts phonelink.duckdns.org    # should show your public IP
   ```
3. Router: reserve this PC at `192.168.0.100` (DHCP reservation by MAC),
   forward **WAN TCP 443 → 192.168.0.100:443**, UPnP off. Check the router
   WAN IP equals the egress public IP (e.g. from `curl ifconfig.me`) —
   if the WAN IP is in `100.64.0.0/10`, you're behind CGNAT and port
   forwarding cannot work; use a tunnel (Cloudflare) instead.
4. Certificate (DNS-01, no port-80 needed):
   ```bash
   sudo apt install -y certbot
   sudo certbot certonly --manual --preferred-challenges dns \
     --manual-auth-hook /usr/local/bin/phonelink-certbot-duckdns-auth.sh \
     --manual-cleanup-hook /usr/local/bin/phonelink-certbot-duckdns-cleanup.sh \
     -d phonelink.duckdns.org --agree-tos -m <your-email> --no-eff-email
   sudo certbot renew --dry-run   # hooks are stored for automatic renewal
   ```
5. Install the nginx site and open the firewall:
   ```bash
   sudo install -m 644 deploy/nginx/phonelink-ddns.conf /etc/nginx/sites-available/phonelink-ddns
   sudo ln -sfn /etc/nginx/sites-available/phonelink-ddns /etc/nginx/sites-enabled/phonelink-ddns
   sudo ufw allow 443/tcp
   sudo nginx -t && sudo systemctl reload nginx
   ```
6. Phones/browsers (outside visitors) use `https://phonelink.duckdns.org`.
   Existing LAN IP access (`https://192.168.0.100:8443`, local CA) stays as
   fallback until retired. Setup docs for that listener are in
   `deploy/nginx/phonelink-ip.conf`.

## Notes
- The updater runs every 5 minutes and only calls DuckDNS when the public
  IP actually changes (state in `/run/phonelink-ddns/last-ip`).
- Password registration policy: `PHONELINK_MIN_PASSWORD_LENGTH` (backend
  env; this deployment sets 12 via PM2).
- Access logs for both nginx sites are redacted (no query strings, so WS
  tokens never hit disk).
