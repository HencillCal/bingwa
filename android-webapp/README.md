# Bingwa Web (Android wrapper)

Installable app shell that opens the Bingwa web platform in a WebView — the "website as an app" for sellers who manage everything from a phone.

## How it works

1. Start the web platform (`pnpm dev` or a hosted deployment) so it listens on `0.0.0.0:<port>`.
2. Install this APK on the phone and open **Bingwa**.
3. Enter the server address once — for a phone on the same Wi-Fi as the dev machine use the machine's LAN address, e.g. `http://192.168.0.101:3000` (find it with `ipconfig`); for a hosted deployment use its `https://` URL. The address is remembered; edit the top bar and tap **Open** to switch servers.
4. Sign in (Manus OAuth on hosted environments, or the local dev sign-in on dev machines).

## Build

`./gradlew assembleDebug` (after generating the wrapper with `gradle wrapper`) → `app/build/outputs/apk/debug/app-debug.apk`. Debug-signed; sideload directly.

## Notes

- `usesCleartextTraffic` is enabled because dev/LAN servers are plain `http://`; remove it (and use `https://`) before any production distribution.
- The Windows Firewall must allow inbound connections to the dev port for phones on the LAN.
