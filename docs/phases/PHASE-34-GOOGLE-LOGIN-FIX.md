# Phase 34 — Google login state-cookie fix

Date: 2026-12-12. Osijo created a fresh Google OAuth client (project
bingwa-517512, both domains registered) and tested sign-in on both
domains. Google accepted and returned correctly, but Bingwa answered
`{"error":"invalid oauth state"}` on both.

## Root cause

`handleGoogleStart` set the OAuth state cookie with `maxAge: 600`.
Express `maxAge` is **milliseconds**, so the cookie expired after
0.6 seconds — before anyone could pick a Google account. Every real
Google sign-in since Phase 21 would have failed this way; it was never
round-trip tested until today.

## Fix

- State cookie `maxAge: 600_000` (10 minutes), with a comment.
- Callback failures (missing code/state, state mismatch, unverified
  Google email, exchange failure) now redirect to
  `/login?error=google_state|google_unverified|google_failed` instead
  of raw JSON, and the login page shows a friendly message for each.
- Tests: invalid-state and unverified expectations updated to the
  redirects; new test pins the state cookie maxAge at 600_000.
  googleAuth suite 11/11.

## Verification

- Live `GET /api/auth/google` Set-Cookie shows `Max-Age=600`.
- Real round-trip: Osijo to click Continue with Google on
  bingwa.hencill.com and confirm he lands on the seller dashboard.
