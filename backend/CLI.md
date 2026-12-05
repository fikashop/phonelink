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

The CLI defaults to `http://192.168.1.6:7842`, but the address is only a default:
use `--host` and `--port` to point any installed copy at another relay. The
chosen host/port are saved with the login session in `~/.phonelink/session.json`.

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
```

`unlock` uses the PhoneLink accessibility service to reveal the secure lock
screen and submit the credential. Numeric PINs use the on-screen keypad;
alphanumeric passwords are typed into the password field and submitted with the
keyboard Enter key. The credential is redacted from server audit logs. It
requires Accessibility to be enabled on the phone; lock screens that draw a
custom keypad without accessible buttons may reject the tap sequence.

## Logout

```bash
phonelink logout
```

Logout clears the saved session. After logging out, every command requires authentication again — run `phonelink login <email> <password>` to continue.

## Flags

| Flag | Description |
|------|-------------|
| `--host <host>` | Relay host (default `192.168.1.6`) |
| `--port <port>` / `-p` | Relay port (default `7842`) |
| `--tls` | Use HTTPS/WSS |
| `--token <jwt>` | Auth token (overrides saved session) |
| `--email <e>` / `--password <p>` | Login credentials |
| `--device <id>` / `-d` | Active device id |
| `--json` | Machine-readable output |
| `--help` / `-h` | Show help |

Credentials can also be set via env vars: `PHONELINK_TOKEN`, `PHONELINK_EMAIL`, `PHONELINK_PASSWORD`, `PHONELINK_DEVICE_ID`, `PHONELINK_SESSION_FILE`.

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
