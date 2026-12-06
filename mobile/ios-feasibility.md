# iOS feasibility report

Research date: December 2026. No iOS implementation exists yet.

## Bottom line

iOS cannot match the Android client. There is no Device Owner equivalent, no
general accessibility/input injection, no silent screen capture, and no reliable
24/7 background WebSocket. The practical options are an iOS Admin console, a
limited iOS Client, or MDM-based management — not a port of the Kotlin client.

## Capability matrix

| Capability | iOS reality |
|---|---|
| Manage Android phones from iPhone | **Yes** — reuse the existing backend, API, and admin UI |
| Pair iPhone as a managed client | **Yes** — pairing/telemetry code can be reused |
| Remote tap/swipe/typing | **No** — third-party apps cannot inject input into other apps or system UI |
| Remote unlock/lock | **No in-app** — only supervised MDM commands (lock, clear passcode, Lost Mode) |
| Screen mirroring | **View-only** — user must start a ReplayKit/ScreenCaptureKit broadcast; no remote start |
| Background service | **No persistent socket** — APNs wake-ups, throttled, best-effort, ~30s execution |
| Location tracking | **Yes** — with “Always” permission; continuous tracking drains battery and needs review justification |
| File browsing | **App sandbox only** — document picker; no all-files access |
| App install/removal | **MDM/VPP only** — the app cannot install or remove other apps |
| Kiosk/time-clock mode | **Yes via MDM** — Single App Mode / Guided Access, usually supervised |
| Device management | **MDM protocol only** — requires Apple Business Manager, supervision, APNs certificate |

## Current code impact

- `mobile/` has no `ios/` project. Expo SDK 56 targets **iOS 16.4+**, requires
  **Xcode 26.4+**, and can build via **EAS Build from Linux** with a paid Apple
  Developer account.
- The **Admin UI is mostly portable**: Expo Router, SecureStore, AsyncStorage,
  camera QR scanning, REST and WebSocket calls all work on iOS. `src/lib/link.ts`
  already disables Android-only native calls on other platforms.
- The **Client role is not portable**: almost everything lives in the Android
  Kotlin module (`PhoneLinkAccessibilityService`, `DeviceOperations`, foreground
  service, MediaProjection, Device Owner). An iOS client needs a new Swift module
  and a different feature set.
- `app.json` needs an iOS `bundleIdentifier`; no `eas.json` exists yet.

## Viable product shapes

### 1. iOS Admin console — recommended

- Manage existing Android clients from an iPhone.
- Reuses nearly all admin JavaScript and the backend.
- Review-friendly; no MDM capability needed.
- Rough effort: **2–4 weeks** including prebuild, signing, device testing, and
  App Store submission.

### 2. iOS Client lite

- Pairing, device/battery info, location, notifications, basic commands via APNs.
- No remote control, mirroring, file access, or remote unlock.
- Requires backend APNs support and clear consent/privacy UX.
- Rough effort: **6–10 weeks**, plus review risk.

### 3. MDM-based iOS management

- Real lock, wipe, passcode clear, Lost Mode, app deployment, kiosk.
- Requires Apple Business Manager, supervised devices, an MDM push certificate,
  MDM server work, and an Apple capability request.
- The Apple Developer Enterprise Program is **$299/year** and generally requires
  **100+ employees**; ordinary App Store distribution is **$99/year**.
- Rough effort: **3–6+ months**, or integrate a third-party MDM such as
  Jamf/Intune.

## Recommendation

Build the **iOS Admin console first**. It delivers real value quickly without
fighting iOS restrictions. Treat the iOS Client and MDM management as separate
products; do not promise Android parity.

## Sources

- [Apple device supervision](https://support.apple.com/guide/deployment/about-device-supervision-dep1d89f0bff/web)
- [MDM commands and queries](https://developer.apple.com/documentation/devicemanagement/commands-and-queries)
- [App Review Guidelines, section 5.5 MDM](https://developer.apple.com/app-store/review/guidelines/)
- [Pushing background updates to your app](https://developer.apple.com/documentation/usernotifications/pushing-background-updates-to-your-app)
- [Expo SDK 56 changelog](https://expo.dev/changelog/sdk-56)
- [Expo iOS submission](https://docs.expo.dev/submit/ios)
- [Apple Developer Program](https://developer.apple.com/programs/)
- [Apple Developer Enterprise Program](https://developer.apple.com/programs/enterprise/)
