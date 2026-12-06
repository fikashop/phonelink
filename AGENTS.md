# PhoneLink repository layout

- `mobile/` — Expo / React Native Android app. Run Expo commands from this folder.
- `backend/` — Node.js relay server and CLI.
- `web/` — static web dashboard served by Caddy (or nginx) or the relay.
- `deploy/` — systemd, Caddy/nginx and environment examples for the Ubuntu home server.

# Expo HAS CHANGED

Read the exact versioned docs at https://docs.expo.dev/versions/v56.0.0/ before writing any code.

# Useful commands

```bash
cd mobile && npx tsc --noEmit
cd mobile && npx expo lint
cd backend && npm test
```
