# Bingwa Executor (Android)

Native Kotlin app installed on the seller's phone — the phone whose Safaricom SIM balance buys the bundles. Since 2026-11-16 the same APK also opens the seller website, so one install covers both jobs. The 2026-11-16 evening build (v0.2.0) replaced the two tabs with a dark shell and a left hamburger drawer.

## Drawer modules

- **Home** — native dashboard: readiness banner (pairing, accessibility, server), the selected SIM line, executor counts, shortcuts and recent fulfilment attempts.
- **Setup checklist** — six checks with a one-tap fix: pairing details, accessibility, SIM line, battery optimisation, notifications, server reachability.
- **Online Store / Data Plans Manager / Till & payments / Your shop / Executor phones / Profile** — WebView pages on the seller area (`/seller/dashboard`, `/seller/plans`, `/seller/till`, `/seller/shop`, `/seller/devices`, `/seller/profile`). They load from the server URL saved in *Executor & pairing*.
- **Executor & pairing** — server URL, pairing token, live status and permission rows.
- **SIM lines** — lists the phone's active SIM subscriptions (slot, carrier, number when Android shares it), lets the seller pick the line that dials USSD, and can read the line's own number by USSD (e.g. `*100#`, `*100*4*1*1#`). A number found in the reply is saved on the device and reported to `POST /api/device/line` when paired.
- **USSD console** — runs any code on the selected line and shows the raw reply; offers to save a detected number.
- **App settings / Updates** — service shortcuts, battery and notification settings, version and server check.

## How it works

1. Seller opens **Executor phones** (`/seller/devices`) on the web dashboard and generates a pairing token.
2. Seller installs this APK, enters the server URL + token in **Executor & pairing**, grants `CALL_PHONE` / `READ_PHONE_STATE` / `READ_PHONE_NUMBERS`, and enables the **Bingwa** accessibility service. The service reads the system USSD dialog and classifies the result; it is required because `TelephonyManager.sendUssdRequest` is a system API. The app cannot grant this itself — *Turn on* opens a dialog whose "Open settings" button goes to the system accessibility screen.
3. A foreground service polls `GET /api/device/next-job` every ~15s, dials the job's USSD code on the plan's SIM slot (SIM 1/SIM 2, falling back to the line selected in **SIM lines** when that slot has no SIM), waits for the USSD dialog (45s timeout), then reports `DELIVERED` / `FAILED` / `UNKNOWN` to `POST /api/device/report`. The server retries failed jobs per the plan's auto-retry setting.
4. `GET /api/device/status` feeds the Home cards with the storefront, pending/fulfilled/failed counts and the six latest attempts.

## Build

A Gradle wrapper is committed, so building from the command line works without Android Studio (JDK 17 + Android SDK required; point `local.properties` `sdk.dir` at your SDK, forward slashes). Debug build:

```
./gradlew assembleDebug
```

Output: `app/build/outputs/apk/debug/app-debug.apk`. The last verified build (2026-11-16, v0.2.0 build 2) is copied to the repo root as `apks/bingwa-executor.apk`. Install by direct APK sideloading — Play Store policy restricts accessibility-based USSD automation.

## Phone requirements

- Android 8.0+ (API 26), dual-SIM capable
- The Safaricom line that purchases bundles inserted; mobile data or Wi-Fi online
- Battery unrestricted for the app; keep the phone powered
- Accessibility service enabled and kept enabled (some OEMs revoke it on reboot)
- Notification permission on Android 13+ so foreground status is visible

## Notes

- USSD dialog layouts vary by manufacturer; success/failure patterns live in `ussd/UssdResult.kt` and may need tuning per device.
- USSD reply text also varies, so number detection (`sim/SimLines.kt`, `PhoneNumbers`) only accepts Kenyan mobile shapes and never writes to the server unless paired.
- If a token is rejected (HTTP 401) the app clears it; generate a fresh token and re-pair.
