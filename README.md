# PhoneLink

Wireless Android fleet management from an Ubuntu/Linux desktop, a browser, or the terminal — without USB, ADB (except one-time Device Owner provisioning) or a Google API key.

PhoneLink is split into four folders:

- **`mobile/`** — Android app built with Expo/React Native, plus the Kotlin module in `mobile/modules/phone-lock/`. One app has two roles: **Client** (the phone being managed) and **Administrator** (the phone that manages a fleet). The native module runs the persistent foreground service, `MediaProjection` screen capture, the `AccessibilityService` remote control, Device Owner policy, file access and background location.
- **`backend/`** — Node.js relay + CLI (`backend/server.js`, `backend/cli.js`). SQLite persistence, JWT auth, multi-admin accounts, QR pairing, command dispatch, command audit logs, location history and screen relay.
- **`web/`** — static web dashboard (`web/index.html`, `web/app.js`, `web/style.css`). Served by Caddy (or nginx) in production, or by the backend for local development.
- **`deploy/`** — systemd, Caddy/nginx and environment examples for running the relay and dashboard on an Ubuntu home server.

## Roles and multi-device management

PhoneLink is multi-tenant and multi-device:

- **Administrator** — signs in (or creates an account when registration is allowed) and manages **any number of paired Client phones**. Each admin only sees their own devices. The Admin app and the web dashboard both show a fleet list, device selector and per-device control screens.
- **Top Admin** — a global account seeded on first server start. It sees every admin, every phone and the global audit log, and can suspend other admin accounts.
- **Client** — registers to one admin via QR/token pairing, grants the requested system permissions, then locks to a clean Time Clock screen. The Kotlin foreground service keeps the WebSocket connection, command execution, telemetry (every 60 s) and background location (every 5 min) running even when the UI is closed or the device reboots.

Pairing:

1. On the Client phone choose **Continue as Client**. It shows a QR payload (`type: "phonelink-pair"`, server URL + one-time pairing token) and a copyable token.
2. On the Admin phone choose **Continue as Administrator → + Link Phone**, then scan the QR (manual token fallback is available). In the web dashboard use **+ Link Phone by Token** and paste the pairing token.
3. The client receives its device token over the pairing WebSocket (or by polling) and starts the background service.

Pairing sessions expire after 10 minutes by default. Device tokens are stored hashed in SQLite.

## Quick start

Requires **Node.js 22.5 or newer** (the backend uses the built-in `node:sqlite` module).

Install dependencies in each project:

```bash
cd backend
npm install

cd ../mobile
npm install
```

Start the relay and dashboard:

```bash
cd backend
npm start          # relay + dashboard on http://localhost:7842
```

From the repository root you can also use:

```bash
npm run backend
npm run mobile
npm run mobile:android
npm test
```

On first start the backend creates `backend/data/phonelink.db`, generates `backend/data/.jwt_secret`, and seeds the Top Admin account. Set `PHONELINK_TOP_ADMIN_PASSWORD` to choose its password; otherwise one is generated and written to `backend/data/top-admin-bootstrap.txt` (mode `0600`). The Top Admin email is defined in `backend/src/config/env.js`.

Create an admin account from the Android app (**Continue as Administrator → Create Account**), or by calling the registration endpoint while open registration is enabled:

```bash
curl -s -X POST http://localhost:7842/api/auth/register \
  -H 'Content-Type: application/json' \
  -d '{"email":"admin@example.com","name":"Admin","password":"change-me"}'
```

Then open `http://localhost:7842`, sign in, and link a phone.

Make the CLI available as `phonelink`:

```bash
cd backend
npm link
phonelink --help
phonelink --host localhost login admin@example.com change-me
```

You can also run it directly: `node backend/cli.js`.

## What works today

- Multi-admin, multi-device server with SQLite persistence.
- Client QR/token pairing with automatic delivery of the device token, plus QR refresh and pending-pairing resume.
- 24/7 background connection on the Client phone: WebSocket reconnect, network-change handling, boot restart, battery-optimization exemption, status every 60 s and background location every 5 min.
- Admin fleet view on Android and the web dashboard, with per-device detail pages and live online/offline state.
- Screen mirroring: real `MediaProjection` capture streamed as JPEG over a dedicated WebSocket, in a foreground service, with 480/720/1080p, 2–15 FPS, quality 45–90 and screenshots of the cached frame.
- Phone playback audio during mirroring (Android 10+): captured with `AudioPlaybackCaptureConfiguration`, sent as PCM over the same WebSocket, and played by the dashboard. Enable with the **Audio** checkbox before starting; mute/volume are available in the Screen tab.
- Remote control: tap, swipe, scroll, Back/Home/Recents/Notifications, key codes, and typing into the focused field, via `AccessibilityService`.
- File browsing, upload, download, rename, delete, folder creation, image/text preview and video streaming to `mpv`.
- Location: current fix, last known fix, live polling, stored history on the server (latest 5 per device in the UI), and Device Owner location on/off control that can lock the switch on.
- Lock/unlock, wake, ring, vibrate, clipboard, toast, open URL, volume, power/system/storage/memory/display/network monitoring.
- Security controls: screen-lock password/PIN, password rules, silent reboot, silent wipe, Device Owner restrictions (block uninstall/safe boot/account changes), plus a global command audit trail.

## Backend

The relay is a foreground process. Stop it with `Ctrl+C`.

```bash
cd backend
npm start          # relay + dashboard on port 7842
npm test           # relay, CLI, pairing, multi-device, screen cache and audit tests
npm run cli -- --help
```

Configuration is read from the environment (see `backend/.env.example` and `deploy/backend.env.example`):

| Variable | Purpose | Default |
| --- | --- | --- |
| `PHONELINK_PORT` | Relay/dashboard port (CLI arg overrides it) | `7842` |
| `PHONELINK_BIND` | Bind address | `0.0.0.0` |
| `PHONELINK_WEB_DIR` | Dashboard directory served by the relay | `../web` |
| `PHONELINK_SERVE_WEB` | Set to `0` to disable relay static serving | enabled |
| `PHONELINK_DASHBOARD_URL` | Public dashboard URL advertised by `/api/info` | request host |
| `PHONELINK_QR_HOST` | Host advertised in pairing/QR metadata | request host / LAN IP |
| `PHONELINK_QR_PORT` | Port advertised in pairing/QR metadata | relay port |
| `PHONELINK_DB_PATH` | SQLite database path | `backend/data/phonelink.db` |
| `PHONELINK_JWT_SECRET` | JWT signing secret (auto-generated if unset) | `backend/data/.jwt_secret` |
| `PHONELINK_JWT_TTL` | Admin session lifetime in seconds | `2592000` (30 days) |
| `PHONELINK_PAIRING_TTL_MS` | Pairing QR validity | `600000` (10 min) |
| `PHONELINK_PROVISIONING_INVITE_TTL_MS` | Device Owner provisioning invite validity | `86400000` (24 h) |
| `PHONELINK_APK_PATH` | Legacy release APK path (fallback when nothing is published) | repo `mobile/android/.../app-release.apk` |
| `PHONELINK_APK_DIR` | Versioned client APK store written by `npm run publish-apk` | `backend/data/apk` |
| `PHONELINK_APK_KEEP` | Published APK builds kept on disk | `3` |
| `PHONELINK_APK_URL` | Override the APK download URL embedded in the QR | `/download/phonelink.apk` |
| `PHONELINK_APK_SIGNATURE_CHECKSUM` | base64url signing-cert SHA-256 (auto-detected when empty) | auto |
| `PHONELINK_APKSIGNER_PATH` | Explicit `apksigner` path for signature checksum detection | auto from Android SDK |
| `PHONELINK_TOP_ADMIN_PASSWORD` | Password for the seeded Top Admin | generated + saved to file |
| `PHONELINK_TOP_ADMIN_NAME` | Display name for the Top Admin | `Top Admin` |
| `PHONELINK_ALLOW_REGISTER` | Set to `0` to disable public admin registration | enabled |
| `PHONELINK_MAX_LOCATIONS` | Location history retained per device | `100` |
| `PHONELINK_CORS_ORIGIN` | Allowed dashboard origin (`*` for LAN testing) | `*` |
| `PHONELINK_RATE_LIMIT_LOGIN` | Login/register attempts per IP per minute | `20` |
| `PHONELINK_RATE_LIMIT_PAIRING` | Pairing requests per IP per minute | `30` |
| `PHONELINK_RATE_LIMIT_COMMAND` | Command limit placeholder (not yet enforced) | `120` |

### HTTP API

- `GET /api/info` — `version`, `ips`, `port`, `qrHost`, `qrPort`, `scheme`, `allowRegistration`, `topAdminEmail`, `dashboard`.
- `POST /api/auth/register`, `POST /api/auth/login`, `GET /api/auth/me`, `POST /api/auth/change-password`.
- `POST /api/pairing/init`, `GET /api/pairing/status/:id?token=`, `POST /api/pairing/claim`.
- `GET /api/device/me` — Client self-check using its device token.
- `GET /api/devices`, `GET|PATCH|DELETE /api/devices/:id`, `GET /api/devices/:id/locations`, `GET /api/devices/:id/logs`, `GET /api/devices/:id/screen/latest`, `POST /api/devices/:id/command`.
- `GET /api/top-admin/overview`, `GET /api/top-admin/users`, `PATCH /api/top-admin/users/:id`, `GET /api/top-admin/devices`, `GET /api/top-admin/audit`.

`PATCH /api/devices/:id` accepts `alias` and, for a Top Admin, `adminId` to reassign a device to another administrator. Destructive commands (`wipe`) require the calling admin's password in `confirmPassword`.

### WebSockets

- `/ws/device` (alias `/phone`) — Client command channel and telemetry.
- `/ws/admin` (alias `/dashboard`) — Admin devices snapshot, live state, logs and commands.
- `/ws/screen` (alias `/screen`) — Client JPEG/audio stream and admin frame subscription.
- `/ws/pairing` — pairing status delivery.

The relay keeps the latest frame per device, so screenshots work without re-capturing.

## Web dashboard

The dashboard is plain HTML/CSS/JS with no build step. It uses relative URLs, so it can be served by the backend:

```bash
cd backend
npm start
# open http://localhost:7842
```

Or served independently by Caddy (or nginx) while the backend runs behind it. See `deploy/README.md` for the Ubuntu home-server setup.

The dashboard requires an admin login. It shows a live fleet sidebar and device selector, then per-device tabs:

- **Overview** — device info, rename/unlink, battery, grants/permissions, quick actions.
- **Files** — browse, upload, download, rename and delete files.
- **Location** — turn location on/off, track the current/last fix, view stored history on an OpenStreetMap panel.
- **Screen** — start/stop mirroring, size/FPS/quality, audio, screenshot, fullscreen, remote keys, typing and mouse tap/drag/scroll control.
- **Security** — password rules, screen-lock PIN, shutdown/restart/wipe confirmation, toast messages.
- **Logs** — per-device command history.

Top Admins also get a **Top Admin** panel with server overview, admin accounts (suspend/enable), all devices on the server, and the global audit log. New phones are linked with the pairing token generated on the Client phone.

`GET /api/info` returns `dashboard`, `ips`, `port`, `qrHost`, `qrPort`, `scheme`, `allowRegistration`, `topAdminEmail` and `version`. The old URL-style QR/`connectUrl`/`phoneWs` fields are gone — pairing now uses a JSON payload with a one-time token.

For a public deployment, point DNS at the relay host, terminate TLS with a reverse proxy and forward `/`, `/api/*`, `/ws/admin`, `/ws/device`, `/ws/screen` and `/ws/pairing` to the backend. The Android client derives `wss://` automatically from an `https://` server URL, so WAN/TLS deployments work; plain `ws://` remains the default for LAN use.

## Mobile app

The standalone release APKs are in `mobile/releases/` (ignored by git). Install one on the phone:

```bash
adb install -r mobile/releases/PhoneLink-v<version>-release.apk
```

To rebuild the standalone APK:

```bash
cd mobile
npx expo prebuild --platform android
cd android && NODE_ENV=production ./gradlew :app:assembleRelease
# output: mobile/android/app/build/outputs/apk/release/app-release.apk
```

Release builds are signed with the key configured in `~/.phonelink/keystore/release.properties` (`releaseSigningProperties` in `mobile/android/app/build.gradle` overrides the path; `RELEASE_KEYSTORE_FILE`, `RELEASE_STORE_PASSWORD`, `RELEASE_KEY_ALIAS` and `RELEASE_KEY_PASSWORD` are environment fallbacks). Keep that key for every build you publish — Android refuses to update an installed app with a different signing key, and provisioning QRs pin its checksum. See [Build and publish the APK used by QR provisioning](#build-and-publish-the-apk-used-by-qr-provisioning). A debug build (`assembleDebug`) expects Metro and will show "Unable to load script" when installed on its own.

Run the app from the `mobile/` folder:

```bash
cd mobile
npm start
npm run android
npm run web
```

### Client phone flow

1. Enter the server address (LAN `http://IP:7842` or `https://domain`) and choose **Continue as Client**.
2. Grant Device Administrator, All-files access, Accessibility, Location (Allow all the time) and unrestricted battery.
3. Show the pairing QR to an admin, or copy the token.
4. Once paired, the app shows only the Time Clock. Tap the date 10 times to open the hidden service-status panel, which can verify the admin password and reset the device link.

### Admin phone flow

1. Enter the server address and choose **Continue as Administrator**; sign in or create an account.
2. The fleet screen lists every phone you manage with online/battery/owner status.
3. **+ Link Phone (Scan QR)** opens the camera scanner (manual token fallback included).
4. Open a device for Overview, Files, Location, Mirror and Security tabs. Top Admins also see **Global Monitor** (server overview, admin accounts, all devices, audit trail).

## CLI

The CLI defaults to the production server `https://phonelink.fikashop.app` (HTTPS): the address is resolved from `--host`/`--port` flags, then `PHONELINK_HOST`/`PHONELINK_PORT`, then the address saved at login, then that default — passing `--host` targets any other relay as before. Login is required; the session (including host/port) is saved to `~/.phonelink/session.json` (mode `0600`) and reused by later commands, so a changed server IP only needs one fresh `login --host …`.

```bash
phonelink --host localhost login admin@example.com change-me
phonelink devices
phonelink use <deviceId>          # or pass --device <id> per command
phonelink status
```

Common commands:

```bash
phonelink claim <pairingToken> [alias]
phonelink logout

phonelink ping | info | battery | grants | system | storage | memory | display | network | uptime
phonelink locate [last|live|history|on|off|status]

phonelink lock | unlock <pin> | wake | shutdown | restart
phonelink set-pin <pin> | lock-password [pin]
phonelink password-rules <minLen> [numeric|alphanumeric]
phonelink policy [status|accessibility <status|on|off|block|allow>|restrictions on|off|provision|audit|complexity <level>|min-length <n>|unenroll <token>]
phonelink accessibility [status|on|off|block|allow] | storage-grant
phonelink wipe <adminPassword>
phonelink ring | stop | vibrate | vibrate-stop | mute | unmute
phonelink volume <0-100> | vol+ [steps] | vol- [steps]
phonelink clip [text] | toast "message" | open <url>

phonelink screen start [width] [fps] [quality]   # start capture (default 720/30/70)
phonelink screen stop | open | status | keyframe
phonelink screen screenshot [output.jpg]
phonelink screen resolution <px> | fps <fps> | quality <low|medium|high|45-90>
phonelink tap <x> <y> | swipe <x1> <y1> <x2> <y2> [duration]
phonelink scroll <x> <y> [up|down|left|right]
phonelink type "text" | search "query" | key <name|code>

phonelink ls [path] | cd [path] | pwd | cat <file>
phonelink download <remote> [local] | upload <local-file> [remote-name]
phonelink play <remote>                 # stream video to mpv (buffers then plays)
phonelink mkdir <name> | rm <path> | mv <path> <new-name>
```

Global flags are `--host`, `--port`/`-p`, `--timeout`/`-t`, `--json`, `--device`/`-d`, `--token`, `--email`, `--password`, `--tls` and `--help`. Run `phonelink help` for the current authoritative list. See `backend/CLI.md` for details.

## Deploy on a VPS (Caddy + PM2)

Use `deploy/VPS_DEPLOY.md` for the full runbook. In short:

1. Clone the repo on the VPS, install Node.js 22.5+, `npm ci` in `backend/` and build `web-next/`.
2. Copy `.env.example` to `.env` at the project root and fill in the secrets (JWT secret, Top Admin password); the database is auto-created on first start.
3. Start both processes with PM2: `pm2 start ecosystem.config.cjs && pm2 save` (backend on loopback `7842`, console on loopback `4173`).
4. Append the `phonelink.fikashop.app` site from `deploy/caddy/Caddyfile.example` to the existing `/etc/caddy/Caddyfile`, validate, and reload Caddy (it terminates TLS and proxies `/` to the console and `/api/`, `/ws/*` to the backend).
5. Open ports `80` and `443` only (keep `7842`/`4173` closed).

Production entry point: `https://phonelink.fikashop.app`.

## Device Owner / Admin setup

Device Owner grants PhoneLink its highest privilege level on Android: silent reboot, silent wipe, password policy enforcement without prompts, location switch control, and full DPC control. Set it once per device via ADB or through a provisioning QR.

### Prerequisites

- ADB installed on the PC (`sudo apt install adb` on Ubuntu).
- Phone USB-connected with **USB debugging** enabled (Developer Options → USB debugging).
- The PhoneLink APK installed on the phone.
- **No other accounts enrolled** on the device — Android blocks Device Owner provisioning if a Google or other account is already added. Remove all accounts in Settings → Accounts before running this command, then re-add them afterwards.

### Build and publish the APK used by QR provisioning

QR provisioning installs a specific APK from the relay, so build and publish it before generating a QR. Each QR embeds the published file URL plus its SHA-256 and signing-cert checksum, so publishing a newer build never invalidates a QR that was already scanned.

1. **Bump the version.** Set `expo.version` and `expo.android.versionCode` in `mobile/app.json`. Android only installs an update over an existing PhoneLink when `versionCode` increases.
2. **Regenerate the native project** so Gradle picks up the new version: `cd mobile && npx expo prebuild --platform android`. If you keep the generated `mobile/android/` project, instead edit `versionCode`/`versionName` in `mobile/android/app/build.gradle` to match `app.json`.
3. **Build the signed release APK:**

   ```bash
   cd mobile/android
   NODE_ENV=production ./gradlew :app:assembleRelease
   # output: mobile/android/app/build/outputs/apk/release/app-release.apk
   ```

   Signing is read from `~/.phonelink/keystore/release.properties`; see the [Mobile app](#mobile-app) section for the overrides. The build fails if the keystore or passwords are missing.

4. **Publish it to the relay:**

   ```bash
   cd backend
   npm run publish-apk                      # uses the default release build output
   npm run publish-apk -- /path/to/app.apk  # or publish an explicit file
   ```

   `publish-apk` copies the APK into `PHONELINK_APK_DIR` (default `backend/data/apk`) under an immutable `PhoneLink-v<version>-<code>-<timestamp>.apk` name, records its size, SHA-256 and signer checksum in `latest.json`, keeps the newest `PHONELINK_APK_KEEP` builds (default 3), and prints the checksums. QRs generated from now on embed that exact file.

5. **Check the artifact before enrollment:**

   ```bash
   aapt2 dump badging mobile/android/app/build/outputs/apk/release/app-release.apk | head -1
   cat backend/data/apk/latest.json
   ```

   The `versionCode` must be higher than the installed build, and `checksum`/`signatureChecksum` must match the values printed by `publish-apk`. `apksigner verify --print-certs <apk>` confirms the signer when a checksum looks wrong.

`/download/phonelink.apk` always serves the newest published build (manual installs and upgrades), while `/download/<published-file>` stays stable for QRs already created. The reverse proxy must forward `/download/*` to the relay.

### QR provisioning during Setup Wizard

The web dashboard and admin app can generate a provisioning QR (**Provision Device Owner (QR)**) instead of using ADB. This **only works on a factory-reset, unprovisioned phone**:

1. Publish the APK as described above, then open **Provision Device Owner (QR)** in the dashboard or admin app. Optionally set a device alias; the provisioning invite is valid for `PHONELINK_PROVISIONING_INVITE_TTL_MS` (default 24 hours).
2. Factory reset the phone. Do not add a Google or work account during setup — Android refuses to make an app Device Owner once accounts exist.
3. On the Setup Wizard welcome screen, connect to a Wi-Fi network that can reach the relay, then tap the screen six times to open the QR reader. Zero-touch or NFC enrollment works the same way.
4. Scan the QR code. Android downloads the APK from the URL in the QR, verifies its SHA-256 and signing-cert checksums, installs `com.phonelink.app`, and provisions it as Device Owner.
5. The app starts automatically. It saves the QR's `serverUrl` and `inviteToken`, generates a recovery token, applies Device Owner defaults (permitted accessibility, restrictions, storage grant), accepts the admin invite, and starts the background service. The phone then appears in the issuing admin's fleet list.

Android 7–11 provisions through `PROVISION_MANAGED_DEVICE`; Android 12+ uses the admin-integrated `GET_PROVISIONING_MODE` / `ADMIN_POLICY_COMPLIANCE` flow. Both are implemented by the client app, so publish a build that contains them (2.1.9 / `versionCode` 10 or newer).

On Android 12+ the Setup Wizard rejects a plain-HTTP APK download, so serve the QR's APK URL over HTTPS: set `PHONELINK_DASHBOARD_URL` or `PHONELINK_APK_URL` to an `https://` URL and make sure the proxy forwards `/download/*`.

A normal QR-scanner app **cannot** grant Device Owner — the QR must be scanned by the Android Setup Wizard. Signature checksums are read from `PHONELINK_APK_SIGNATURE_CHECKSUM`, a `<apk>.sigsha256` sidecar, or computed with `apksigner`.

Confirm the result after setup finishes:

```bash
adb shell dumpsys device_policy | grep -A3 "Device Owner"
# Device Owner:
#   admin=ComponentInfo{com.phonelink.app/expo.modules.phonelink.PhoneLinkReceiver}
```

The invite is single-use: scanning the same QR again is rejected with `409` by the relay and needs a new provisioning invite. The DPC permits PhoneLink's accessibility service, but the user still has to enable it in **Settings → Accessibility** for remote-control features.

### Set Device Owner manually (ADB)

```bash
adb devices                          # confirm phone is listed as "device"

adb shell dpm set-device-owner \
  com.phonelink.app/expo.modules.phonelink.PhoneLinkReceiver
```

Expected output:
```
Success: Device owner set to package ComponentInfo{com.phonelink.app/expo.modules.phonelink.PhoneLinkReceiver}
Active admin set to component {com.phonelink.app/expo.modules.phonelink.PhoneLinkReceiver}
```

Verify it took:
```bash
adb shell dumpsys device_policy | grep -A3 "Device Owner"
# Device Owner:
#   admin=ComponentInfo{com.phonelink.app/expo.modules.phonelink.PhoneLinkReceiver}
#   package=com.phonelink.app
```

### What Device Owner enables

| Capability | Without Device Owner | With Device Owner |
|---|---|---|
| **Restart phone** | Opens power menu, auto-taps (accessibility) | Silent — no dialog |
| **Wipe phone** | Requires accessibility service | Silent — immediate |
| **Password rules** | Best-effort via admin API | Enforced by DPC |
| **Lock screen** | Device admin | Device admin + owner |
| **Location switch** | User-controlled | Can be enabled and locked on |
| **Device restrictions** | ✗ | Blocks uninstall, safe boot and account changes |
| **Accessibility service** | User enables manually | Can be permitted by the DPC |

### Remove Device Owner

If you need to remove it later:

```bash
adb shell dpm remove-active-admin \
  --user 0 \
  com.phonelink.app/expo.modules.phonelink.PhoneLinkReceiver
```

Or from inside the app: **Settings → Remove Device Owner** (available in the Top Admin panel).

> **Note:** Removing Device Owner does not uninstall the app. The app continues to work at standard Device Admin level.

### Troubleshooting

| Error | Cause | Fix |
|---|---|---|
| `Not allowed to set the device owner because there are already some accounts on the device` | Google/work account present | Remove all accounts in Settings → Accounts, run the command, re-add accounts |
| `Unknown admin: ComponentInfo{...}` | App not installed or wrong package name | Install the APK first: `adb install -r mobile/releases/PhoneLink-v<version>-release.apk` |
| `java.lang.IllegalStateException: Trying to set device owner but device is already provisioned` | Device was set up with an account before | Factory reset the device, install PhoneLink before adding any account, then set device owner |
| QR enrollment stalls while downloading the app | Setup Wizard cannot reach the URL or refuses plain HTTP (Android 12+) | Use an `https://` APK URL and check that `/download/*` is proxied and reachable from the phone's network |
| QR enrollment fails on Android 12+ after scanning | Published APK lacks the `GET_PROVISIONING_MODE` / `ADMIN_POLICY_COMPLIANCE` handlers | Publish a 2.1.9+ build and generate a new QR |
| `Checksum mismatch` during install | The APK file was changed or republished under the same name after the QR was generated | Generate a new QR; never overwrite a published APK by hand |
| Invite rejected with `409` after scanning | The QR was already used or the invite expired | Create a new provisioning invite and scan the new QR |

## Architecture

```
Android Client ──ws /ws/device──▶ Node relay (SQLite) ──ws /ws/admin──▶ browser / Admin app
       │                                ▲
       └──ws /ws/screen (JPEG/audio)────┘──cached frame──▶ screenshots
       └──ws /ws/pairing (pairing)──────┘
```

- `/ws/device` carries JSON commands and responses plus status/location events.
- `/ws/screen` carries base64 JPEG frames and PCM audio from the phone's foreground capture service.
- `/ws/admin` relays fleet snapshots, frames and commands to the web UI and Admin app.
- `/ws/pairing` delivers the issued device token when an admin claims a QR.
- The relay keeps the latest frame per device so `screen screenshot` works without re-capturing.
- SQLite stores users, devices, pairing sessions, location history, password policies and command audit logs.

## Android permissions and limits

| Feature | Requirement |
| --- | --- |
| File access | `MANAGE_EXTERNAL_STORAGE` (All-files access) |
| Remote lock | Device admin (`force-lock`) |
| Remote unlock | Accessibility service enabled; enters the lock-screen PIN |
| Screen capture | User approval for `MediaProjection`; foreground service |
| Playback audio during mirroring | Android 10+ (API 29), `RECORD_AUDIO`, `MediaProjection` approval, and the playing app allowing capture |
| Remote gestures / typing | Accessibility service enabled by the user |
| Location | Foreground + background location permission; background service reports every 5 min |
| Background reliability | Unrestricted battery optimization; boot receiver restarts the service |
| Wake screen | `WAKE_LOCK`; OEM power-management support varies |

Typing uses Android's `ACTION_SET_TEXT` on the focused editable node, so it works in most text fields but not every custom-drawn input. Gestures use Accessibility `dispatchGesture`, so they target whatever is on screen at that moment. The accessibility service does not read notification or app content.

`phonelink unlock <pin>` wakes the phone, reveals the secure lock screen, and unlocks it: numeric PINs use the on-screen keypad, while alphanumeric passwords are typed and submitted with the keyboard Enter key. It needs the accessibility service and the correct PIN; OEM lock screens with custom-drawn keypads may not expose tappable keys.

Playback audio capture is Android 10+ only. It captures media/game/unknown-usage audio from apps in the same Android user profile; DRM-protected content and apps that opt out of `ALLOW_CAPTURE_BY_ALL` remain silent. The verified physical test device is Android 9, so audio must be checked on an Android 10+ device.

## Security limitations (important)

- Traffic is plain WebSocket (`ws://`) by default. For remote access use TLS (`wss://`) through a reverse proxy or a trusted VPN (Tailscale/WireGuard). The Android client upgrades to `wss://` automatically when given an `https://` server URL.
- Do not expose the relay directly to the internet without TLS termination (see `deploy/caddy/Caddyfile.example`).
- Open registration is enabled by default. Set `PHONELINK_ALLOW_REGISTER=0` on public deployments and create admin accounts deliberately.
- Use a strong `PHONELINK_TOP_ADMIN_PASSWORD` and `PHONELINK_JWT_SECRET`; the JWT secret is generated automatically under `backend/data/` when unset.
- Per-IP rate limits apply to login, registration and pairing. A command rate-limit setting exists but is not yet enforced.
- This is still a trusted-operator tool: a compromised admin account or device token grants full control of the paired phones.

## Not implemented yet

Cloud relay, WebRTC, media controls, notification access, camera streaming, general automation, shell completion, tray integration, AI/voice features, and per-app management/network policy UI.

## Verification

- `cd backend && npm test` — passes. The smoke test covers multi-admin/multi-device pairing, tenant isolation, top-admin visibility, command dispatch, password confirmation for wipe, location history, screen frames, audit logs and CLI flows.
- `cd mobile && npx tsc --noEmit` and `cd mobile-admin && npx tsc --noEmit` — pass (`src/css.d.ts` in each app declares CSS imports so this also works on a fresh clone before `expo-env.d.ts` is generated).
- `cd mobile && npx expo lint` and `cd mobile-admin && npx expo lint` — pass with no errors or warnings.
- `./gradlew :app:assembleRelease` from `mobile/android` — passes, output at `mobile/android/app/build/outputs/apk/release/app-release.apk`.
- Installed release APK on a physical device via `adb install -r`.
- Set Device Owner via `adb shell dpm set-device-owner com.phonelink.app/expo.modules.phonelink.PhoneLinkReceiver` — confirmed with `adb shell dumpsys device_policy`.
