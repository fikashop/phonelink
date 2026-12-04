# PhoneLink

Wireless Android remote management from an Ubuntu/Linux desktop, without USB, ADB or a Google API key.

PhoneLink is split into three folders:

- **`mobile/`** — Android app built with Expo/React Native, plus the Kotlin module in `mobile/modules/phone-lock/`. It links to the relay, exposes device APIs, captures the screen through `MediaProjection`, and performs gestures through an Android `AccessibilityService`.
- **`backend/`** — Node.js relay + CLI (`backend/server.js`, `backend/cli.js`). Relays commands, receives the live screen/audio stream, and serves the `/api/info` endpoint.
- **`web/`** — static web dashboard (`web/index.html`, `web/app.js`, `web/style.css`). Served by nginx in production, or by the backend for local development.
- **`deploy/`** — systemd and nginx files for running the relay and dashboard on an Ubuntu home server.

## Quick start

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

In another terminal, make the CLI available as `phonelink`:

```bash
cd backend
npm link
phonelink --help
```

You can also run it directly: `node backend/cli.js`.

## What works today

- Pair by entering the PC address or scanning the dashboard QR code; connects over the local network.
- Auto-reconnect, heartbeat, connection log, battery/device information.
- Screen mirroring: real `MediaProjection` capture, streamed as JPEG over a dedicated WebSocket (runs in a foreground service, so it keeps running in the background).
- Phone playback audio during mirroring (Android 10+): captured with `AudioPlaybackCaptureConfiguration`, sent as PCM over the same WebSocket, and played by the dashboard. Enable with the **Audio** checkbox before starting; mute/volume are available in the Screen tab.
- Remote control: tap, swipe, scroll, Back/Home/Recents/Notifications, and typing into the focused field, via `AccessibilityService`.
- Screenshots of the latest streamed frame.
- File browsing, upload, download, rename, delete, folder creation, image/text preview.
- Lock/wake, ring, clipboard, toast, open URL, location (OpenStreetMap), system/storage/memory/display/network monitoring.

## Backend

The relay is a foreground process. Stop it with `Ctrl+C`.

```bash
cd backend
npm start          # relay + dashboard on port 7842
npm test           # relay, CLI, screen frame cache and screenshot tests
npm run cli -- --help
```

Optional environment variables:

| Variable | Purpose | Default |
| --- | --- | --- |
| `PHONELINK_PORT` | Relay/dashboard port (CLI arg overrides it) | `7842` |
| `PHONELINK_BIND` | Bind address | `0.0.0.0` |
| `PHONELINK_WEB_DIR` | Dashboard directory served by the relay | `../web` |
| `PHONELINK_SERVE_WEB` | Set to `0` to disable relay static serving | enabled |
| `PHONELINK_DASHBOARD_URL` | Public dashboard URL shown in `/api/info` and QR | local address |
| `PHONELINK_QR_HOST` | Override host encoded in the QR code | detected LAN IP |
| `PHONELINK_QR_PORT` | Override port encoded in the QR code | `7842` |

See `backend/.env.example` for a complete example.

## Web dashboard

The dashboard is plain HTML/CSS/JS with no build step. It uses relative URLs, so
it can be served by the backend:

```bash
cd backend
npm start
# open http://localhost:7842
```

Or served independently by nginx while the backend runs behind it. See
`deploy/README.md` for the Ubuntu home-server setup.

`GET /api/info` returns `dashboard`, `connectUrl`, `qr`, `phoneWs`, `qrHost` and
`qrPort`. The QR encodes `phonelink://?host=<host>&port=<port>` so it opens the
app's root route, where the existing deep-link handler pre-fills the address and
connects automatically. The dashboard QR modal shows these values.

For a public deployment, point DNS at the relay host, terminate TLS with a
reverse proxy and forward `/`, `/api/*` and the `/phone`, `/dashboard`, `/screen`
WebSocket upgrades to the backend. The phone currently uses `ws://`, so
internet-wide TLS also needs `wss://` support in the Android client and native
screen-capture service.

## Mobile app

The standalone release APKs are in `mobile/releases/` (for example
`PhoneLink-v1.1.0-screen.apk`, JavaScript bundled). Install one on the phone:

```bash
adb install -r mobile/releases/PhoneLink-v1.1.0-screen.apk
```

To rebuild the standalone APK:

```bash
cd mobile
npx expo prebuild --platform android
cd android && NODE_ENV=production ./gradlew :app:assembleRelease
# output: mobile/android/app/build/outputs/apk/release/app-release.apk
```

The generated project signs release builds with the local debug keystore, which is fine for testing but not for publishing. A debug build (`assembleDebug`) expects Metro and will show “Unable to load script” when installed on its own.

Run the app from the `mobile/` folder:

```bash
cd mobile
npm start
npm run android
npm run web
```

## Deploy on an Ubuntu home server

Use `deploy/README.md` for the full guide. In short:

1. Install Node.js 20+ and nginx.
2. Copy `backend/` and `web/` to `/opt/phonelink/`.
3. Copy `deploy/systemd/phonelink-backend.service` to `/etc/systemd/system/`.
4. Copy `deploy/backend.env.example` to `/etc/phonelink/backend.env` and set the server IP.
5. Copy `deploy/nginx/phonelink.conf` to `/etc/nginx/sites-available/`.
6. Enable the service and nginx, then open port `80` only to the LAN.

With this setup the backend listens on `127.0.0.1:7842`, nginx serves `web/` and
proxies `/api/`, `/dashboard`, `/phone` and `/screen`, and the phone/browser use
only port `80`.

## Connect

1. Start the relay on the PC.
2. Open the dashboard and click **QR**, or note the PC's LAN IP shown in the terminal.
3. Open PhoneLink on the phone, enter the PC IP and port (usually `7842`, or `80` behind nginx), and press **connect**.
4. On the phone, grant the setup items you need:
   - **All-files access** for file browsing.
   - **Device admin** for remote lock.
   - **Remote control** for taps/swipes/typing (Android Settings → Accessibility → PhoneLink remote control).
5. Run `phonelink status` (or check the dashboard) to confirm the link.

Screen capture permission is requested on the phone the first time you start mirroring.

## Device Owner / Admin setup

Device Owner grants PhoneLink its highest privilege level on Android: silent reboot, silent wipe, password policy enforcement without prompts, and full DPC control. Set it once per device via ADB.

### Prerequisites

- ADB installed on the PC (`sudo apt install adb` on Ubuntu).
- Phone USB-connected with **USB debugging** enabled (Developer Options → USB debugging).
- The PhoneLink APK installed on the phone.
- **No other accounts enrolled** on the device — Android blocks Device Owner provisioning if a Google or other account is already added. Remove all accounts in Settings → Accounts before running this command, then re-add them afterwards.

### Set Device Owner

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
| **App restrictions** | ✗ | ✅ enable/disable apps |
| **Network config** | ✗ | ✅ enforce Wi-Fi, VPN |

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
| `Unknown admin: ComponentInfo{...}` | App not installed or wrong package name | Install the APK first: `adb install -r mobile/releases/PhoneLink-v2.1.0-release.apk` |
| `java.lang.IllegalStateException: Trying to set device owner but device is already provisioned` | Device was set up with an account before | Factory reset the device, install PhoneLink before adding any account, then set device owner |

### Dashboard tour

- **Files** — browse, upload, download, rename and delete files.
- **Screen** — start/stop mirroring, audio, FPS/quality and screenshot controls.
- **Commands** — device info, battery, power, lock, ring, clipboard, toast and open-URL actions.
- **Log** — recent commands and responses.
- **QR** — show the host/port QR code used by the phone app.

## Screen mirroring and control

From the dashboard, open the **Screen** tab and click **Start mirroring**, then approve the prompt on the phone.

From the CLI:

```bash
phonelink screen start [width] [fps] [quality]   # start capture (default 720/8/70)
phonelink screen stop                            # stop capture
phonelink screen status                          # check status
phonelink screen screenshot [output.jpg]         # save screenshot to file
phonelink screen resolution <px>                 # change resolution (running)
phonelink screen fps <fps>                       # change FPS (running)
phonelink screen quality <low|medium|high|45-90> # change quality (running)
phonelink tap <x> <y>                            # tap coordinates
phonelink swipe <x1> <y1> <x2> <y2> [duration]   # swipe gesture
phonelink scroll <x> <y> [up|down|left|right]    # scroll at coordinates
phonelink type "text"                            # type text on phone
phonelink search "query"                         # type into search box
phonelink key <name|code>                        # back|home|recents|notifications|quicksettings|lock
```

## Other CLI commands

```bash
phonelink devices
phonelink use <deviceId>
phonelink status
phonelink ping
phonelink info
phonelink battery
phonelink power
phonelink uptime
phonelink storage
phonelink memory
phonelink display
phonelink network
phonelink grants
phonelink locate
phonelink locate last
phonelink locate live [count]
phonelink locate history [limit]
phonelink lock
phonelink wake
phonelink shutdown
phonelink restart
phonelink set-pin <pin>
phonelink password-rules <minLen> [numeric|alphanumeric]
phonelink wipe <adminPassword>
phonelink ring
phonelink stop
phonelink mute
phonelink unmute
phonelink volume <0-100>
phonelink vol+ [steps]
phonelink vol- [steps]
phonelink clip [text]
phonelink toast "message"
phonelink open <url>
phonelink system

phonelink ls [path]
phonelink cd [path]
phonelink pwd
phonelink cat <file>
phonelink download <remote> [local]
phonelink play <remote>                 # stream video to mpv (buffers then plays)
phonelink upload <local-file> [remote-name]
phonelink mkdir <name>
phonelink rm <path>
phonelink mv <path> <new-name>
```

Run `phonelink help` for the current authoritative list. Global flags are `--host`, `--port`/`-p`, `--timeout`/`-t`, `--json`, `--device`/`-d`, `--token`, `--tls` and `--help`, e.g. `phonelink --host 192.168.1.10 --port 7842 --json status`.

## Architecture

```
Android app ──ws /phone──▶ Node relay ──ws /dashboard──▶ browser dashboard
     │                         ▲
     └──ws /screen (JPEG)──────┘──cached frame──▶ CLI screenshots
```

- `/phone` carries JSON commands and responses.
- `/screen` carries base64 JPEG frames from the phone's foreground capture service.
- `/dashboard` relays frames and commands to the web UI.
- The relay keeps the latest frame so `screen screenshot` works without re-capturing.

## Android permissions and limits

| Feature | Requirement |
| --- | --- |
| File access | `MANAGE_EXTERNAL_STORAGE` (All-files access) |
| Remote lock | Device admin (`force-lock`) |
| Screen capture | User approval for `MediaProjection`; foreground service |
| Playback audio during mirroring | Android 10+ (API 29), `RECORD_AUDIO`, `MediaProjection` approval, and the playing app allowing capture |
| Remote gestures / typing | Accessibility service enabled by the user |
| Location | Foreground location permission |
| Wake screen | `WAKE_LOCK`; OEM power-management support varies |

Typing uses Android's `ACTION_SET_TEXT` on the focused editable node, so it works in most text fields but not every custom-drawn input. Gestures use Accessibility `dispatchGesture`, so they target whatever is on screen at that moment. The accessibility service does not read notification or app content.

Playback audio capture is Android 10+ only. It captures media/game/unknown-usage audio from apps in the same Android user profile; DRM-protected content and apps that opt out of `ALLOW_CAPTURE_BY_ALL` remain silent. The verified physical test device is Android 9, so audio must be checked on an Android 10+ device.

## Security limitations (important)

This build is a **trusted-LAN tool**, not the finished secure remote platform:

- Traffic is plain WebSocket (`ws://`), not TLS or end-to-end encrypted. Use a trusted VPN (Tailscale/WireGuard) for remote access.
- Do not expose the relay directly to the internet without TLS termination (see `deploy/nginx/phonelink.conf`).

## Not implemented yet

Cloud relay, WebRTC, media controls, app management, notification access, camera, automation, shell completion, tray integration, AI/voice features.

## Verification

- `cd backend && npm test` — relay, CLI, screen frame cache and screenshot tests pass.
- `cd mobile && npx tsc --noEmit` — passes (one pre-existing template error in `app-tabs.web.tsx` for the unused `/explore` route).
- `cd mobile && npx expo lint` — may report pre-existing `set-state-in-effect` warnings.
- `./gradlew :app:assembleRelease` from `mobile/android` — passes, output at `mobile/android/app/build/outputs/apk/release/app-release.apk`.
- Installed `PhoneLink-v2.1.0-release.apk` on a physical device via `adb install -r`.
- Set Device Owner via `adb shell dpm set-device-owner com.phonelink.app/expo.modules.phonelink.PhoneLinkReceiver` — confirmed with `adb shell dumpsys device_policy`.
- Ran `phonelink status`, `ping`, `info`, `battery`, `system`, `ls`, `cd`, `cat`, `download`, `upload`, `mkdir`, `rm`, `lock`, `wake`, `shutdown`, `restart`, `locate`, `toast`, `ring`, `mute`, `unmute`, `volume`, `vol+`, `vol-`, `scroll`, `password-rules`, `screen start`, `screen screenshot`, `screen stop` successfully against the device.
