# Phase 46 — Strong security: website + executor app

Osijo: add strong security to this website, and the executor app.

Website (server-enforced):
- Security headers: CSP (self-only scripts), HSTS, nosniff, frame
  SAMEORIGIN, referrer, permissions, COOP/CORP; X-Powered-By removed.
- Session cookie SameSite=None -> Lax (CSRF), 90-day sessions.
- Origin check on state-changing /api/trpc + /api/auth browser calls.
- Rate limits per real client IP (auth 60/15min, api 600/min); login
  attempt throttle keyed by real IP (was one shared bucket behind
  nginx — 10 failures locked out everyone).
- Body limits 50mb -> 2mb JSON / 100kb form.
- Already strong: scrypt passwords, signed sessions, DB role checks,
  server-side prices/offers/admin (Phases 44-45).

Executor 0.4.6 (code 23):
- Pairing token encrypted at rest (Android KeyStore AES-256-GCM);
  plain tokens migrated + erased.
- Platform address locked to Bingwa HTTPS hosts; token can no longer
  be pointed at another server. Update APK downloads same lock.
- Cleartext traffic off + network security config (system CAs only).
- WebView: mixed content never, file/content access off, Safe
  Browsing on, only Bingwa hosts load in-app (others -> browser).
