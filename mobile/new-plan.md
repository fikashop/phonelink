PhoneLink v2 — Multi-Device Client/Admin MDM & Remote Management Plan
Overview

PhoneLink will evolve from a single-phone, unauthenticated LAN tool into a multi-tenant, internet-capable Client/Admin device management platform powered by:

One unified Android app (mobile/) with first-launch role registration (Client vs Administrator).
Account-first authentication & QR linking (Client shows QR → Admin scans QR → Client binds to Admin on the server).
Stealth/Clock-only Client UX after registration, while persistent Android foreground services run all monitoring and MDM capabilities in the background.
Extended Device Admin / MDM permissions (remote lock, wipe all data, screen-lock password rules, screen-lock change, file access, live + last 5 internet locations, screen mirroring, shutdown, and toast).
Structured, persistent backend (backend/) supporting multiple phones per Admin, historical telemetry (including last 5 locations), command auditing, wss:// over the internet, and a seeded Top Admin (stevengiki201@gmail.com) with full global visibility and control.
Updated Web Dashboard (web/) & CLI (backend/cli.js) aligned with authenticated Admin / Top Admin multi-device access.
1. Unified Mobile App: Role Selection & Registration Flow (mobile/)

On first launch (stored in expo-secure-store + AsyncStorage), the app checks whether a role and registration state exist.

1.1 First-Open Role Chooser
Screen: src/app/onboarding/role.tsx
Two options:
Continue as Client (this phone will be managed by an Admin)
Continue as Administrator (this phone will manage one or more Client phones)
Once a Client completes registration and enters Clock mode, the role screen cannot be re-opened casually (requires an Admin-PIN / hidden gesture or server-side unpair).
1.2 Account-First & Registration Flows
Flow A — Administrator Registration & Login
Admin enters Server URL (e.g., https://phonelink.yourdomain.com or LAN http://192.168.x.x:7842).
Admin Creates an Account (POST /api/auth/register with email, name, password) or Signs In (POST /api/auth/login), receiving a JWT access/refresh token stored in expo-secure-store.
If signed in as stevengiki201@gmail.com, the UI unlocks Top Admin Mode (global fleet tab + Admin management).
Admin lands on the Admin Fleet Console where they can tap "Add Phone (Scan QR)" to link multiple Client devices.
Flow B — Client Registration, Permissions & QR Linking
Server Setup: Client connects to the configured Server URL (or pre-configured default server URL via env/build config).
Client Device Registration: Client registers a provisional device record (POST /api/pairing/init) with device metadata (brand, model, osVersion, hardware fingerprint) and receives a short-lived pairingToken + pairingId. (Optionally supports creating/attaching a Client label/owner name first.)
Permissions Setup Checklist (must be reviewed/granted before finalizing):
Device Administrator (Android Settings → Security → Device admin apps / Installed services): force-lock, wipe-data, limit-password, reset-password.
All-Files Access (MANAGE_EXTERNAL_STORAGE).
Accessibility Service (PhoneLinkAccessibilityService for remote control, banners/toasts, fallback lock, and power dialog shutdown).
Location (ACCESS_FINE_LOCATION + ACCESS_BACKGROUND_LOCATION — "Allow all the time").
Notifications & Battery Optimization Exemption (POST_NOTIFICATIONS, ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS) so background services stay alive.
QR Code Display:
Client displays a QR code encoding JSON/URI: phonelink-pair://link?server=<url>&token=<pairingToken>&deviceId=<clientDeviceId>
Client listens on a temporary pairing WebSocket (or polls /api/pairing/status).
Admin Scans QR:
Admin taps Scan Client QR (expo-camera barcode scanner) → sends POST /api/pairing/claim with Admin JWT + pairingToken.
Server binds device.admin_id = admin.id, issues a persistent deviceToken to the Client, and pushes { t: 'paired', deviceToken, adminEmail } to the Client.
Lock-In to Clock Mode:
Client stores deviceToken in expo-secure-store, marks client_registered = true, starts the native background service, and immediately switches to the Clock-Only Screen.
2. Client Mode: Clock-Only UI & Persistent Background Services
2.1 Clock-Only Interface (src/app/client/clock.tsx)
When a registered Client opens the app, the router (src/app/_layout.tsx) redirects straight to the Time Clock screen (no tabs, no file manager, no server IP inputs, no disconnect button).
Displays large digital clock (HH:MM:SS), AM/PM, day of week, full date, and subtle optional theme toggle (AMOLED dark / light).
Hidden technician/setup access (e.g., 5 rapid taps on the date + Admin verification PIN or temporary server-granted unlock window) only if re-granting an OS permission is required later.
2.2 Native Android Background Architecture (mobile/modules/phone-lock/)

Currently LinkClient runs only in React Native JS memory, which Android kills when the app is closed or backgrounded. We will build a native background layer:

PhoneLinkForegroundService.kt (Android Service, foregroundServiceType="dataSync|location"):
Maintains a persistent OkHttpClient WebSocket connection to wss://<server>/ws/device using deviceToken (works even when the UI is closed or screen is locked).
Holds a controlled PARTIAL_WAKE_LOCK / heartbeat ping to survive Doze mode as reliably as Android permits.
Exposes a neutral persistent notification (required by Android 8+ for background services).
Bridges incoming server commands to native handlers (lock, wipe, password rules, file ops, toast, shutdown, screen capture trigger) or headless JS task / native Kotlin executors so commands work even if the React Native Activity is not in the foreground!
BootCompletedReceiver.kt:
Listens for android.intent.action.BOOT_COMPLETED and MY_PACKAGE_REPLACED to restart PhoneLinkForegroundService automatically after reboot.
Background Location Reporter:
Uses Android FusedLocationProviderClient / LocationManager inside the foreground service to push periodic location updates (e.g. every 5–15 minutes or on significant movement, plus on-demand locate) to the server, ensuring the last 5 locations are always saved on the internet.
3. Android Permissions, MDM Policies & OS Constraints
3.1 device_admin.xml & PhoneLinkReceiver.kt Expansion

Update mobile/plugins/with-phone-link.js and PhoneLinkReceiver.kt to declare all requested policies:

xml
<device-admin xmlns:android="http://schemas.android.com/apk/res/android">
  <uses-policies>
    <force-lock />
    <wipe-data />
    <limit-password />
    <reset-password />
  </uses-policies>
</device-admin>

New native methods in PhoneLinkModule.kt / DevicePolicyBridge.kt:

lockScreen() → dpm.lockNow()
wipeDevice(flags) → dpm.wipeData(0) (requires double confirmation + Admin password verification on server before dispatch!)
setPasswordRules({ minLength, quality, minNumeric }) → dpm.setPasswordQuality(...), dpm.setPasswordMinimumLength(...), dpm.setPasswordMinimumNumeric(...)
resetLockPassword(newPin) → dpm.resetPassword(newPin, 0) (or dpm.resetPasswordWithToken(...) when Device Owner)
isDeviceOwner() → dpm.isDeviceOwnerApp(packageName)
3.2 Critical Android Version Constraints & Mitigation Strategy

IMPORTANT

Android OS Security Restrictions (Android 8.0–15+):

Remote Lock (lockNow) and Factory Wipe (wipeData) work via standard Device Admin (ACTION_ADD_DEVICE_ADMIN).
resetPassword() and limit-password were deprecated/restricted by Google for standard (non-Device-Owner) Device Admins starting in Android 8.0 (API 26) / 9.0 (API 28): on modern Android phones, calling dpm.resetPassword() without Device Owner throws a SecurityException, and password complexity rules require Device Owner or Profile Owner.
Silent Power Off (shutdown): PowerManager.shutdown() is a system/signature-only API on Android; standard apps and Device Admins cannot call it directly.
Unattended Screen Mirroring: MediaProjection displays a system consent dialog on Android unless granted for the active session (and Android 14+ requires re-consent per projection session).

Planned Engineering Mitigations:

Dual-Tier MDM Support:
Standard Device Admin (activated in-app via Android Settings): handles lockNow, wipeData, and password policies on compatible Android versions (<= Android 7.1/8.x or permissive OEMs), clearly reporting OS-level rejections if blocked on Android 9+.
Full Device Owner Provisioning (Recommended for full MDM): Document & support one-time provisioning via adb shell dpm set-device-owner com.phonelink.app/expo.modules.phonelink.PhoneLinkReceiver (or NFC/QR provisioning on fresh reset). When isDeviceOwner == true, resetPasswordWithToken(), setRequiredPasswordComplexity(), dpm.reboot(), and anti-uninstall protection work across Android 8–15+.
Layered shutdown Command:
Tier 1: If rooted, execute su -c "svc power shutdown" (or reboot -p).
Tier 2: Use PhoneLinkAccessibilityService → performGlobalAction(GLOBAL_ACTION_POWER_DIALOG) to open the Android power menu, then inspect accessibility nodes for "Power off" / "Shut down" and perform ACTION_CLICK (with tap fallback).
Tier 3: If Device Owner, offer reboot (dpm.reboot(adminComponent)), or return a clear diagnostic if power dialog could not be auto-confirmed.
Screen Mirroring Session Persistence:
Keep ScreenCaptureService alive as a foreground service once approved during an active session; if consent is needed on the Client, display a neutral prompt or allow the Client operator to approve once.
4. Admin Mobile App & Web Dashboard Features
4.1 Admin Mobile UI (src/app/admin/)

Built using Expo Router tabs/stacks when signed in as Admin or Top Admin:

Devices Fleet (devices.tsx):
List of all linked Client phones (model, alias, online/offline badge, battery %, network type, last seen timestamp).
"Link New Phone" button → QR Scanner (scan-qr.tsx) using expo-camera.
Top Admin Extra Tab/Toggle: Switch between "My Devices" and "All Server Devices & Admins" (visible only to stevengiki201@gmail.com).
Device Detail & Monitoring (device/[id].tsx):
Overview: Live battery, storage, RAM, network, grants status (admin, deviceOwner, storage, accessibility, location), quick Send Toast bar, Remote Lock, Ring/Wake.
Files Explorer: Browse /storage/emulated/0, preview text/images, download to Admin phone, upload, rename, create folder, delete files/folders.
Location & 5 Final Locations:
Interactive map/card showing Live Location (on-demand locate) + the Last 5 Final Locations stored on the server (with timestamps, accuracy, coordinates, and "Open in Maps" links) — available even when the Client phone is offline.
Live Screen Mirroring:
Start/Stop mirroring, audio toggle, FPS/quality selector, full-screen live viewer with touch-to-tap, drag-to-swipe, Back/Home/Recents, and remote text input.
MDM Security & Power:
Set Password Rules: Minimum length, PIN-only / alphanumeric policy.
Change Screen Lock PIN/Password: Set/reset lock screen PIN.
Shut Down Phone: Triggers layered shutdown command (with confirmation).
Erase All Data (Factory Wipe): Protected by Admin password re-entry + typed device name confirmation.
4.2 Web Dashboard (web/)
Add Login Screen (Email/Password login, supporting both standard Admins and Top Admin stevengiki201@gmail.com).
Add Multi-Device Sidebar/Selector (replacing single global phoneConnected).
Add Location History Panel displaying the last 5 locations from the server with OpenStreetMap embeds.
Add MDM Security Panel (password rules, change lock, shutdown, wipe with strict confirmation).
Add Top Admin Panel (visible only to top_admin: all devices across all admins, admin user list, audit logs).
5. Structured Backend Architecture (backend/)

Replace the monolithic backend/server.js with a modular architecture backed by SQLite (better-sqlite3) so data persists across restarts and scales cleanly for multiple admins and devices.

5.1 Directory Structure
text
backend/
  server.js                 # Entry point (HTTP + WS bootstrap & graceful shutdown)
  cli.js                    # Updated CLI supporting --token / admin login & --device
  src/
    config/
      env.js                # Ports, DB path, JWT secrets, Top Admin seed config
    db/
      database.js           # SQLite connection, WAL mode, pragma setup
      migrations/
        001_init.sql        # Schema creation & indexes
      repositories/
        usersRepo.js        # Admins + Top Admin CRUD
        devicesRepo.js      # Devices, tokens, telemetry snapshots, grants
        pairingRepo.js      # QR pairing sessions (create, claim, expire)
        locationsRepo.js    # Store & fetch latest 5 (and history) per device
        commandsRepo.js     # Command audit log & pending state
        policiesRepo.js     # Applied lock/password policies per device
    auth/
      password.js           # Node crypto.scrypt hashing + timingSafeEqual
      jwt.js                # Signed JWT access/refresh tokens + device tokens
      middleware.js         # requireAuth, requireTopAdmin, requireDeviceAccess
    services/
      topAdminSeed.js       # Idempotent bootstrap of stevengiki201@gmail.com
      deviceRegistry.js     # Active WS connections Map<deviceId, ws> & screen Map
      commandDispatcher.js  # Routes commands from Admin/TopAdmin -> Device WS
      auditService.js       # Redacts sensitive args (PINs) & logs every action
    routes/
      authRoutes.js         # /api/auth/register, /login, /me, /change-password
      pairingRoutes.js      # /api/pairing/init, /status/:id, /claim
      deviceRoutes.js       # /api/devices, /api/devices/:id, /locations (last 5), /logs, /policies
      adminRoutes.js        # /api/top-admin/users, /api/top-admin/devices, /api/top-admin/audit
      infoRoutes.js         # /api/info (public server capabilities, no sensitive leaks)
    ws/
      gateway.js            # Upgrade router for /ws/device, /ws/admin, /ws/screen
      deviceSocket.js       # Device auth, hello, status, location pings, cmd responses
      adminSocket.js        # Admin/TopAdmin subscriptions, scoped broadcasts, cmds
      screenSocket.js       # Per-device screen frame cache & audio relay
5.2 Database Schema Highlights
users: id, email (UNIQUE), name, password_hash, role ('top_admin' | 'admin'), is_active, created_at, last_login_at
devices: id, admin_id (FK → users.id), alias, model, brand, os_version, sdk, token_hash, grants_json, battery_json, network_json, system_json, is_online, last_seen_at, paired_at
pairing_sessions: id, device_id, token_hash, device_meta_json, status ('pending' | 'claimed' | 'expired'), claimed_by_user_id, issued_device_token_encrypted (short-lived retrieval), expires_at, created_at
device_locations: id, device_id (FK → devices.id), latitude, longitude, accuracy, altitude, speed, heading, source, recorded_at
Indexed on (device_id, recorded_at DESC).
GET /api/devices/:id/locations?limit=5 returns the 5 most recent ("five final") locations instantaneously, even when offline.
Configurable retention (e.g., keep last 50 or last 5 per device, or archive older ones).
command_logs: id, device_id, actor_user_id, actor_role, cmd, args_redacted_json, ok, result_summary, error, created_at, completed_at
device_policies: device_id (PK), min_length, pin_only, quality, updated_by_user_id, updated_at
5.3 Top Admin Bootstrap (stevengiki201@gmail.com)
On server startup, topAdminSeed.js checks for email = 'stevengiki201@gmail.com'.
If absent, inserts role = 'top_admin' using PHONELINK_TOP_ADMIN_PASSWORD from environment (or generates a strong one-time bootstrap password printed to server stdout/setup log if env is unset).
Ensures role = 'top_admin' and is_active = 1 are enforced.
Authorization helper canAccessDevice(user, device) always returns true when user.role === 'top_admin', granting view, monitoring, and full command permissions across every device on the server.
5.4 Internet & TLS (wss:// / https://) Support
Update mobile/src/lib/link.ts and ScreenCaptureService.kt so they accept full URLs (https:// → wss://, http:// → ws://) rather than hardcoding ws://.
Update deploy/nginx/phonelink.conf template to include /ws/device, /ws/admin, /ws/screen and HTTPS/Let's Encrypt TLS guidance so internet location tracking ("five final location on internet") and remote admin work securely over cellular/WAN.
6. Phased Implementation Roadmap
Phase 1 — Backend Core, Database & Top Admin
Add better-sqlite3, jsonwebtoken (or native HMAC/JWT), and structured backend/src/ modules.
Implement schema migrations, usersRepo, devicesRepo, pairingRepo, locationsRepo, commandsRepo.
Seed stevengiki201@gmail.com as top_admin.
Build REST API (/api/auth/*, /api/pairing/*, /api/devices/*, /api/top-admin/*) and multi-device WebSocket gateway (/ws/device, /ws/admin, /ws/screen).
Update backend/test/smoke.js with multi-device, auth, Top Admin, pairing, and 5-location persistence tests.
Phase 2 — Native Android Background Services & Extended MDM
Update mobile/plugins/with-phone-link.js with wipe-data, limit-password, reset-password, RECEIVE_BOOT_COMPLETED, ACCESS_BACKGROUND_LOCATION, FOREGROUND_SERVICE_LOCATION, FOREGROUND_SERVICE_DATA_SYNC, REQUEST_IGNORE_BATTERY_OPTIMIZATIONS.
Implement PhoneLinkForegroundService.kt, BootCompletedReceiver.kt, and background location reporter.
Extend PhoneLinkModule.kt & PhoneLinkAccessibilityService.kt with wipeDevice, setPasswordRules, resetLockPassword, isDeviceOwner, and layered shutdown.
Update ScreenCaptureService.kt to support wss:// and deviceToken/deviceId headers/query params.
Phase 3 — Mobile App: Role Onboarding, QR Linking & Client Clock UI
Install expo-camera, expo-secure-store, react-native-qrcode-svg (compatible with Expo SDK 56).
Build Role Selection (Client vs Administrator), Account Auth screens, Client Permission Setup + QR generator, and Clock-Only Client Screen.
Wire LinkClient to support wss://, deviceToken auth, and background service sync.
Phase 4 — Mobile Admin Fleet Console & Web Dashboard Upgrade
Build Mobile Admin screens: Fleet list, QR Scanner pairing, File Explorer (view/delete/download/upload), Map/Last 5 Locations viewer, Live Screen Mirroring + Remote Control, Security Policies & Wipe/Shutdown controls, Toast sender, and Top Admin global view.
Upgrade web/ dashboard with login, multi-device selector, last-5-locations viewer, MDM policy controls, and Top Admin view.
Phase 5 — Verification & Deployment Docs
Run cd backend && npm test, cd mobile && npx tsc --noEmit, cd mobile && npx expo lint, and Android Gradle build (./gradlew :app:assembleRelease).
Update deploy/ nginx & systemd configs for TLS (https/wss) and SQLite data directory permissions.