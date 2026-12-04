# Phase 21 — Continue with Google (replaces Continue with Manus)

## What the user asked (2026-12-04)

On the login page, remove "Continue with Manus" and put "Continue with Google"
instead. The Manus button was the platform template's OAuth login; the user
wants sellers to sign in with their Google account.

## What changed

### Server — `server/_core/googleAuth.ts` (new)

- `GET /api/auth/google` starts the flow. When `GOOGLE_CLIENT_ID` /
  `GOOGLE_CLIENT_SECRET` are missing it returns 503 "Google sign-in is not
  configured on this server." Otherwise it mints a one-time nonce, stores it
  in the same `__Host-oauth_state` cookie the Manus flow uses, and redirects
  to `accounts.google.com/o/oauth2/v2/auth` (scope `openid email profile`,
  `prompt=select_account`).
- `GET /api/auth/google/callback` validates the `state` nonce against the
  cookie (same CSRF guard as the Manus callback), exchanges the code at
  `oauth2.googleapis.com/token`, fetches the profile from
  `openidconnect.googleapis.com/v1/userinfo`, and requires a verified email.
- **Linking (email-first):** email is UNIQUE in `users`, so a Google sign-in
  whose email already belongs to an account signs into THAT account (same
  openId, same shop, loginMethod updated to `google`). A brand-new email gets
  `openId = google_<sub>` with loginMethod `google`. `OWNER_EMAILS`
  promotion runs in both cases.
- Sessions are the same local JWTs (`sdk.createSessionToken`) as email and
  Manus logins, so a Google-signed-in seller works everywhere immediately.
  The callback redirects to `/seller/dashboard`.
- `GOOGLE_REDIRECT_URI` env override; otherwise the callback URL is derived
  from the request (`x-forwarded-proto` / `x-forwarded-host`). Production
  value to register in Google Cloud Console:
  `https://bingwa.jinwiiltech.co.uk/api/auth/google/callback`
- `server/_core/env.ts`: `googleClientId`, `googleClientSecret`,
  `googleRedirectUri` getters. `server/_core/publicConfig.ts`: the browser
  only learns `googleAuthConfigured` (boolean, never the secret).

### Client

- `client/src/const.ts`: `startLogin` (Manus) is gone. `startGoogleLogin()`
  navigates to `/api/auth/google`; `googleConfigured()` reads the public flag.
- `client/src/pages/Login.tsx`: "Continue with Google" button with an inline
  four-colour Google "G" (`components/GoogleMark.tsx`). When Google is not
  configured it shows "Google sign-in is not set up yet — use your email and
  password above." instead of a dead button.
- `AdminBilling.tsx`, `AdminSellers.tsx`, `AccountOrders.tsx`,
  `SellerOnboarding.tsx`: Manus buttons replaced with Google (gated on
  `googleConfigured()`).
- `useAuth`, `main.tsx`, `DashboardLayout.tsx`: unauthenticated redirects now
  go to the `/login` page (where the user picks email or Google) instead of
  straight into the Manus OAuth portal.
- `ManusDialog.tsx` (unused component): copy updated to Google.
- The server Manus callback (`/api/oauth/callback`) is left in place as a
  dormant fallback so existing Manus-issued sessions keep verifying; no
  user-facing Manus login remains anywhere.

## Verification

- `server/googleAuth.test.ts`: 10 tests — auth URL params, redirect-URI
  derivation, new-user creation, existing-email linking (same openId, no
  duplicate row), start 503 when unconfigured, start redirect + nonce cookie,
  callback 403 on state mismatch, callback happy path (session cookie +
  redirect to /seller/dashboard), callback 403 on unverified email.
- Full suite: 30 files, **294 tests, all passed** (was 284, +10).
- `tsc --noEmit` clean. `npm run build` passes.

## NOT live-verified (needs the user)

Google sign-in cannot complete until a Google OAuth client exists. The user
must, in Google Cloud Console: create an OAuth 2.0 client ID (web
application), add the authorized redirect URI above, and give Muse the
client ID + client secret (secure vault, never in chat) to put in the VPS
`.env` as `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET`, then restart. Until
then the login page shows the "not set up yet" note and email sign-in works
unchanged. A real Google sign-in round-trip has not been run.
