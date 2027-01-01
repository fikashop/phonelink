# PhoneLink CLI

A downloadable, git-like command-line tool to manage your PhoneLink devices from any machine.

## Install

```bash
# Public install (once published to npm):
npm install -g phonelink-cli

# Or, from the PhoneLink repo (backend folder):
cd backend
npm install -g .
```

After install, the `phonelink` command is available everywhere.

## Server

The default relay is the production server **`https://phonelink.fikashop.app`**
(HTTPS on port 443, no flags needed). The address is resolved per run, in this
order: `--host`/`--port` flags → `PHONELINK_HOST`/`PHONELINK_PORT` env vars →
the host/port saved with the login session in `~/.phonelink/session.json` →
the production default above. Pass `--host` (and usually `--port`) to target
any other relay exactly as before — that choice is saved at login, so when a
server IP changes, log in once with the new address and later commands reuse it:

```bash
phonelink --host 192.168.1.NEW login you@example.com yourpassword
phonelink devices   # no flag needed — saved host is reused
```

## Quick start (like git push)

```bash
# 1. Login to your PhoneLink server (session saved to ~/.phonelink/session.json)
phonelink login you@example.com yourpassword

# 2. List every phone you manage
phonelink devices

# 3. Select a device (saved as active)
phonelink use <deviceId>

# 4. Run commands — one-shot, like `git push`
phonelink ring
phonelink stop
phonelink status
phonelink locate live
phonelink --device <deviceId> battery   # override active device per-call

# Link another phone using the token shown on its Client registration screen
phonelink claim <pairingToken> [alias]
```

One admin can manage any number of phones. Device selection is per-command or
saved as the active device; the server enforces that each admin can only command
their own devices (the Top Admin can command any device).

## Location

```bash
phonelink locate on       # turn the phone's location switch on (device owner, no touch)
phonelink locate off      # turn it off and release the lock
phonelink locate status   # show switch state, permission, and owner status
phonelink locate          # current fix
phonelink locate last     # last known fix
phonelink locate live 5   # poll 5 fixes
phonelink locate history  # recent stored fixes
```

`locate on` uses the Device Owner policy, grants the location permissions silently,
and applies `no_config_location` so the switch cannot be turned back off. Run
`locate off` to release that restriction.

## Lock and unlock

```bash
phonelink lock              # lock the screen immediately
phonelink unlock <pin>      # wake the phone and enter its lock-screen PIN
phonelink set-pin <pin>     # change the lock-screen PIN/password
phonelink lock-password [pin]    # lock and block the client from changing the password
phonelink unlock-password        # release that block so the client can change it again
```

`unlock` uses the PhoneLink accessibility service to reveal the secure lock
screen and submit the credential. Numeric PINs use the on-screen keypad;
alphanumeric passwords are typed into the password field and submitted with the
keyboard Enter key. The credential is redacted from server audit logs. It
requires Accessibility to be enabled on the phone; lock screens that draw a
custom keypad without accessible buttons may reject the tap sequence.

`lock-password` requires Device Owner. It locks the phone and switches the
screen lock to a managed credential so the client user cannot change it. The
optional PIN is applied before the lock is frozen.

`unlock-password` (alias `unfreeze`) is the inverse: it needs Device Owner, clears
the managed password quality and complexity constraints, and drops the stored
reset token so the client can change the screen lock again. It does **not** unlock
the screen — use `unlock <pin>` for that. If the device reports
`still frozen`, the managed lock could not be cleared (check the returned
warning).

`set-pin` uses Android's **secure passcode reset** on Device Owner devices: the
app provisions a 32-byte reset token (stored privately on the device) and calls
`resetPasswordWithToken()`, because `resetPassword()` is blocked on API 26+. If a
device already has a lock credential and the token has not been activated, the
device user must confirm the current screen lock once; after that, remote
`set-pin` works without prompts.

## Device Owner QR provisioning

Provisioning is started from the console Enroll page (**Factory-reset Device Owner QR**) and requires a published agent APK (`npm run publish-apk` in `backend/`, served at `/download/*` over HTTPS). The QR is only valid from a **factory-reset** phone's Setup Wizard — a normal scanner app cannot grant Device Owner. QR provisioning complements ADB provisioning above; either path ends with `PhoneLinkReceiver` as Device Owner and the same invite-based linking. See the main README for the full flow and environment variables.

## Device Owner / policy

```bash
phonelink policy                       # owner/admin/provisioned status (alias: dpc)
phonelink policy accessibility         # show active/enabled/locked state
phonelink policy accessibility on|off|block|allow  # service on/off, or lock/clear permitted-services policy
phonelink policy restrictions on|off   # apply or clear Device Owner restrictions
phonelink policy provision             # print the ADB device-owner provisioning command
phonelink policy audit                 # show the on-device DPC audit log
phonelink policy complexity <none|low|medium|high>   # required password complexity
phonelink policy min-length <1-16>     # minimum lock credential length
phonelink policy unenroll <recoveryToken>   # remove Device Owner
phonelink accessibility [status|on|off|block|allow]  # shorthand for the accessibility actions
phonelink storage-grant                # silently grant storage permissions (Device Owner)
```

The four accessibility actions are separate so the names match what they do:

- `on` force-enables the PhoneLink accessibility service (Device Owner secure setting)
  and verifies it becomes active. It does not change the permitted-services lock.
- `off` disables the PhoneLink accessibility service. It does not clear the lock —
  while locked, enforcement may turn PhoneLink back on.
- `block` locks permitted accessibility services to PhoneLink only through Device
  Owner policy; Android greys out other services' controls. On/off state is unchanged.
- `allow` clears that lock and restores service selection. On/off state is unchanged.

`lock`/`unlock`/`enable`/`disable`/`clear` remain accepted as aliases
(lock = block, unlock = allow, enable = on, disable = off).

### Compatibility & deprecations (CLI 2.8.0)

CLI 2.8.0 works against any v2 relay — no server upgrade required. Feature
support depends on the agent build on the target phone:

- Binary-streamed `download`/`play`, `accessibility on|off`, and
  `screen keyframe` need the first agent build after 2.2.9. On older agents
  the CLI falls back automatically: downloads use the legacy chunked path,
  `accessibility on` locks the policy, and `accessibility off` reports that
  an updated agent is required.
- `block`/`allow`, the 30 fps screen-start default, and the
  `policy status` active/locked lines work on older agents too.

Deprecated in 2.8.0 (still accepted, may be removed in a future major):
the pre-2.8.0 `accessibility on|off` permit semantics (on = lock,
off = clear lock), the alias words `lock`/`unlock`/`enable`/`disable`/`clear`,
and the legacy base64 `fs_chunk` download path (fallback for older agents only).

`policy` and `accessibility` require the app to hold Device Owner (or active
Device Admin where noted); otherwise the phone returns a `device_owner_required`
error.

## Vibrate

```bash
phonelink vibrate          # start a continuous vibration (alias: vib)
phonelink vibrate-stop     # stop it
phonelink ring             # alias for vibrate
phonelink stop             # alias for vibrate-stop
```

## Publish an app (push)

Point `push` at a local APK file and it uploads it to your PhoneLink App
Library (streamed, with progress) — like `git push`, but for apps. The server
reads package name, version, and minimum SDK from the APK when SDK tools are
available; override any of them with flags when it cannot.

```bash
phonelink push ./app-release.apk
phonelink push ~/Downloads/checkers.apk --notes "Friday build"

# Top Admin only: wider publish targets (default is your own account only)
phonelink push ./app.apk --target platform
phonelink push ./app.apk --target shared --share-with wiz@example.com,other@example.com
```

- Default target is **your account only**: the app lands in your library,
  invisible to other administrators.
- `--target platform` makes it visible to every administrator on the server;
  `--target shared` limits it to the listed accounts (emails or user IDs).
  Both wider targets require the Top Admin role (enforced server-side too).
- Re-pushing an existing versionCode for the same package fails with a
  duplicate-version error — bump the version code and retry. Versions are
  immutable: an uploaded APK can never be overwritten.
- Afterwards, deploy it from the console (**Fleet → Deployments**) or `apps`
  flows. Requires agent 2.2.1+ on devices for installations.

## Open an app

```bash
phonelink open-app com.whatsapp
phonelink open-app com.android.settings
```

Brings an installed app to the foreground via its launcher intent (direct
launch — no browser or app chooser involved). Requires PhoneLink agent
2.2.1+ on the device; older agents return `unknown command: open_app`.

## Screen sharing

```bash
phonelink screen open               # start sharing + open the selected device's mirror page in your browser
phonelink screen start              # start sharing without opening a browser window
phonelink screen status             # is sharing running? stream stats
phonelink screen screenshot ./shot.jpg   # save the latest frame to a local file
phonelink screen resolution 1080    # set capture width in px
phonelink screen fps 12             # set frames per second
phonelink screen quality high       # low | medium | high (or 20-95)
phonelink screen keyframe           # force an immediate IDR + SPS/PPS resync
phonelink screen stop               # stop sharing
```

`screen open` uses the active device and opens
`<relay>/console/devices/<device-id>/mirror`. When the relay and web console
run on different ports (plain-HTTP LAN dev), pass `--web-port <port>` (or set
`PHONELINK_WEB_PORT`) so the URL reaches the console. Screenshots can contain
sensitive on-screen data — store saved shots accordingly.

## Logout

```bash
phonelink logout
```

Logout clears the saved session. After logging out, every command requires authentication again — run `phonelink login <email> <password>` to continue.

## Flags

| Flag | Description |
|------|-------------|
| `--host <host>` | Relay host (`--host=<host>` also works; overrides env/session; a pasted `http://host:port` URL is normalized) |
| `--port <port>` / `-p` | Relay port (`--port=<port>` also works; default `443` for the production host, `7842` for a custom `--host`) |
| `--tls` | Use HTTPS/WSS (saved with the login session; env `PHONELINK_TLS=1`) |
| `--token <jwt>` | Auth token (overrides saved session) |
| `--email <e>` / `--password <p>` | Login credentials |
| `--device <id>` / `-d` | Active device id |
| `--json` | Machine-readable output |
| `--name <name>` | `push` only: display name override |
| `--package <pkg>` | `push` only: package name override |
| `--version-name <v>` / `--version-code <n>` / `--min-sdk <n>` | `push` only: version metadata overrides |
| `--notes <text>` | `push` only: release notes |
| `--target <owner\|platform\|shared>` | `push` only: publish target (default `owner`; `platform`/`shared` need Top Admin) |
| `--share-with <emails\|ids>` | `push` only: accounts to share with when `--target shared` |
| `--help` / `-h` | Show help |

Credentials and relay address can also be set via env vars: `PHONELINK_TOKEN`, `PHONELINK_EMAIL`, `PHONELINK_PASSWORD`, `PHONELINK_DEVICE_ID`, `PHONELINK_SESSION_FILE`, `PHONELINK_HOST`, `PHONELINK_PORT`.

## How it works

- `phonelink login` authenticates against the server and saves a JWT + server config to `~/.phonelink/session.json` (mode `0600`).
- Every subsequent command reuses the saved session — no need to login again until the token expires or you run `phonelink logout`.
- When run with a command argument (`phonelink ring`), it executes once and exits (one-shot mode).
- Without a command, it opens an interactive REPL.

## Uninstall

```bash
npm uninstall -g phonelink-cli
rm -rf ~/.phonelink
```
