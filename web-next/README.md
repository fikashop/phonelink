# PhoneLink Web Console (Next.js)

Central security management console for PhoneLink — the routed-pages redesign
of the legacy dashboard in `../web`. Administrators who registered on
PhoneLink manage only their own devices; the Top Admin sees the whole server.

## Information architecture (routed pages per class)

| Route | Class | Contents |
|---|---|---|
| `/console/dashboard` | Command Center | Fleet/security posture widgets with drill-downs |
| `/console/devices`, `/console/devices/[id]/*` | Devices | Group tree (status/model/owner), device table, device 360° tabs: Overview, Security & Policies, Files, Location, Screen Mirror, Activity |
| `/console/enroll` | Enrollment | Link by QR invite, link by client pairing token, provisioning guidance |
| `/console/policies` | Policies & Compliance | Fleet compliance rules from reported grants; console-side policy presets applied per device |
| `/console/apps` | Apps & Packages | Client APK/server info (standalone download endpoint currently disabled backend-side), fleet client versions |
| `/console/content` | Content & Files | Per-device file explorer entry points |
| `/console/location` | Location Intelligence | Fleet location view (per-device panel) |
| `/console/reports` | Reports & Insights | CSV fleet/device/location/audit reports |
| `/console/audit` | Audit Log | Global audit trail (Top Admin) |
| `/console/users` | Identity (Top Admin) | Administrator accounts, suspend/activate |
| `/console/top-admin` | Administration (Top Admin) | Server overview, all devices |
| `/console/settings` | Administration | Server info, session, change password, CLI access |

All admin console pages live under the `/console` prefix; landing/marketing and
developer-docs pages (`/`, `/enterprise`, `/docs`, `/developers`, `/api`) stay at
the root. Old unprefixed console URLs return 404.

Backend/Phase-2 items intentionally **not** faked in the UI: persisted
policy-profile objects and group assignment, installed-app inventory,
custom/scheduled reports, geofences, automations, custom roles, multi-tenant
organizations.

## Run

The console needs its own Next server because device routes are dynamic:

```bash
cd web-next
npm install
npm run build
npm start            # http://<host>:3000 (use PORT=<free-port> if 3000 is taken)
```

On this PC ports 3000/3001/3100 are already taken by other services, so the
console is running with `PORT=4173 npm start` during development. The runtime
API-origin derivation works for any console port. For LAN access from phones
or other machines, allow the port in the firewall, e.g.
`sudo ufw allow from 192.168.1.0/24 to any port 4173 proto tcp`.

API/WebSocket origin is derived at runtime: when served on port 3000/3001 the
console talks to the PhoneLink backend on the same hostname port 7842, so a
changed LAN IP never requires a rebuild. Override with
`NEXT_PUBLIC_API_BASE=http://<backend>:7842` at build time when needed.

## Serving from the backend port (takeover)

Run this console on loopback and point the backend at it — the backend then
proxies all page requests to the console while keeping `/api` and `/ws` on
its own port, so the console **replaces the legacy HTML dashboard at the
backend address** (default `http://<host>:7842/`):

```bash
# terminal 1 — console (loopback only)
cd web-next && PORT=4173 HOSTNAME=127.0.0.1 npm start

# terminal 2 — backend with console proxy
cd backend && PHONELINK_WEB_PROXY=http://127.0.0.1:4173 node server.js
# PM2: ecosystem.config.cjs at the repo root (see ../deploy/VPS_DEPLOY.md)
```

If the console process is stopped, the backend falls back to serving the
legacy static dashboard in `../web`, so the old UI is the rollback path.
Direct access to the console port (`:4173`) also works for development; in
that mode the browser derives the backend origin as the same hostname on
port 7842.

## Screen stream encryption (E2E)

Screen frames and audio are encrypted **end-to-end between the phone and the
admin browser/CLI** (`AES-256-GCM`, ephemeral ECDH P-256 + HKDF-SHA256 per
session; see `src/lib/screenCrypto.ts` and the client's `ScreenCrypto.kt`).
The relay forwards ciphertext only, drops plaintext frames once a session is
negotiated, and serves only encrypted frames for screenshots. A phone running
an older client without E2E support will show as “negotiating/unsupported” in
the Mirror tab — update the client app. Note the E2E session is single-viewer:
starting a second encrypted viewer renegotiates the stream epoch.

## Develop

```bash
npm run dev          # http://localhost:3000 (backend expected on :7842)
npm run build
```
