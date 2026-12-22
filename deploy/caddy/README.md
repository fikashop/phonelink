# Caddy site for phonelink.fikashop.app (VPS)

Caddy is already installed and configured on the VPS. **Append** the site
from [`Caddyfile.example`](Caddyfile.example) to the existing
`/etc/caddy/Caddyfile` — never overwrite other sites:

```bash
sudo cp /etc/caddy/Caddyfile /etc/caddy/Caddyfile.bak
cat deploy/caddy/Caddyfile.example >> /tmp/phonelink-site.caddyfile
sudo sh -c 'cat /tmp/phonelink-site.caddyfile >> /etc/caddy/Caddyfile'
sudo caddy fmt --overwrite /etc/caddy/Caddyfile
sudo caddy validate --config /etc/caddy/Caddyfile
sudo systemctl reload caddy
sudo journalctl -u caddy -n 30 --no-pager   # watch for certificate issuance
```

Routing (both upstreams loopback-only, managed by PM2):

| Path | Upstream |
|---|---|
| `/` (web console) | `127.0.0.1:4173` (Next, `phonelink-web`) |
| `/api/*`, `/download/*` | `127.0.0.1:7842` (backend, `phonelink`) |
| `/ws/admin`, `/ws/device`, `/ws/screen`, `/ws/pairing` (+ legacy) | `127.0.0.1:7842` |

Notes:

- Caddy auto-obtains/renews the Let's Encrypt certificate once DNS
  `phonelink.fikashop.app` resolves to the VPS and ports 80/443 are open.
- Access logs are query-string-redacted (`token` never written to disk) to
  `/var/log/caddy/phonelink.access.log` — Caddy needs write access to that
  directory.
- X-Forwarded-For: Caddy appends the real client IP as the **last** entry;
  the backend rate limiter trusts exactly that (spoof-proof).
- Full deployment steps: [`../VPS_DEPLOY.md`](../VPS_DEPLOY.md).
