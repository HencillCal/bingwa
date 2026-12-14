# Phase 50 — Executor Google sign-in fix (2026-12-15)

## Problem

Osijo: signing in with Google inside the executor app never showed as
signed in. Password login worked.

Root cause: Phase 46 hardened the shop WebView so only Bingwa's own
hosts (`bingwa.hencill.com`, `bingwa.jinwiiltech.co.uk`) load in-app;
every other https page was handed to Chrome via `openUrl`. "Continue
with Google" navigates to `accounts.google.com`, so the whole OAuth
flow ran in Chrome and the `webdev_app_session` cookie landed in
Chrome's cookie jar. The executor WebView never received it, so
`hasSession()` stayed false and the profile screen kept showing
"Sign in". Password login never leaves the Bingwa host, which is why
it worked.

## Fix (executor 0.4.8, code 25)

All in `android-executor/.../MainActivity.kt`:

1. **Google sign-in hosts load in-app.** `shouldOverrideUrlLoading`
   now also allows `accounts.google.com` (and
   `oauth2.googleapis.com`, listed defensively — the token exchange is
   server-to-server and is never navigated to). Every other external
   host still opens in the browser, preserving the Phase 46
   anti-phishing rule.
2. **User-agent.** Google blocks OAuth in embedded WebViews
   (`disallowed_useragent`) when the UA contains the `; wv` marker.
   The WebView UA now has just that token stripped; the rest is
   identical. Honest limit: Google may still challenge the sign-in —
   if `disallowed_useragent` persists on a real device, the next step
   is a Custom Tab + deep-link callback.
3. **Cookies.** `CookieManager.setAcceptCookie(true)` and
   `setAcceptThirdPartyCookies(webView, true)` (the callback arrives
   cross-site from Google), and `flush()` in `onPageFinished` so the
   session cookie persists immediately.
4. **State refresh.** `syncWebRoute` always refreshes the header when
   landing back on a Bingwa host (e.g. the Google callback redirect),
   and the profile screen already re-reads `hasSession()` on show and
   on resume, so it reflects the sign-in.

## Verification

- APK built on the VPS (`assembleDebug`), published to
  `~/bingwa/apks/bingwa-executor.apk`, `.env` bumped to 0.4.8/25,
  `/api/executor/version` and download checksum verified (see deploy
  report).
- NOT verified here: the real Google sign-in round-trip needs
  Osijo's phone. Google can still present challenges in a WebView;
  if sign-in is refused with `disallowed_useragent`, move the flow to
  a Custom Tab with a deep-link return.
