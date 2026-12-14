# Phase 51 — Executor security audit + hardening (0.4.9/26)

Osijo: "make sure executor app has security too". Full audit of
android-executor after Phases 46/49/50.

## Already good (verified in code)
- Pairing token: AES-256-GCM, key in Android KeyStore, plain copy
  migrated+erased; never logged (no Log.* calls anywhere; ExecutorLog
  redacts phones/tokens before sharing, file in private filesDir).
- Network: HTTPS only, cleartext off, network_security_config system
  CAs only (no user CA interception), no custom TrustManager/hostname
  verifier, platform address + APK download locked to exact-host
  allowlist (bingwa.hencill.com, bingwa.jinwiiltech.co.uk; exact set
  membership, no suffix matching — evilbingwa.hencill.com cannot pass).
- WebView: no JS bridge (no addJavascriptInterface), mixed content
  NEVER_ALLOW, file/content access off, Safe Browsing on; only Bingwa
  hosts + accounts.google.com/oauth2.googleapis.com load in-app
  (exact host match), everything else to browser; tel/mailto/whatsapp
  handed to Android.
- Manifest: allowBackup=false; ExecutorService + FileProvider not
  exported; accessibility service BIND_ACCESSIBILITY_SERVICE;
  SmsReceiver BROADCAST_SMS; FileProvider cache-path only.
- SMS: only verified senders synced (server re-checks), OFFERS reply
  max 1/hour/sender, SMS body never logged; forged SMS cannot mark an
  order paid (server-side rule, Phase 49).
- Accessibility: acts only while a USSD execution is pending, reads
  only dialogs that look like USSD, clicks only dialog buttons/BACK;
  no network/exfiltration path in the service.

## Fixed in this phase
1. Update download no longer follows redirects (a redirect could have
   bounced the APK fetch off the allowlist after the URL check).
2. Downloaded update APK signature-checked before install: same
   package + same signing certificate SHA-256 as installed app, else
   refused with a clear message.
3. dataExtractionRules: cloud backup + device transfer exclude
   everything (token/settings/logs never leave the phone).
4. BootReceiver now requires RECEIVE_BOOT_COMPLETED permission.
5. WebView: allowFileAccessFromFileURLs /
   allowUniversalAccessFromFileURLs explicitly false; page-triggered
   downloads refused (updates only via checked flow).

## Honest remaining limits
- APK is debug-signed (no release keystore yet) and sideloaded, so no
  Play Protect vetting; signature check above pins updates to the
  same key, but first install trust is the website download.
- Accessibility service is inherently powerful (it can read dialog
  text); scoped to pending USSD runs, but a seller must still trust
  the app — same as every Bingwa Auto-style executor.
- Google sign-in strips the "; wv" UA token (Phase 50 trade-off);
  Google may still challenge. Custom Tab + deep link is the fallback.
- No certificate pinning: system-CA TLS only, so a compromised CA
  could MITM; pinning risks bricking updates on cert rotation.
- READ_SMS/RECEIVE_SMS/READ_CONTACTS are broad by necessity; runtime
  requested only when features are on.
