# Phase 37 — Email verification (Hencill kit style)

Date: 2026-12-12. Osijo asked for email verification in Bingwa using
his Email Verification Hencill Style kit
(github.com/HencillCal/Email-Verification-Hencill-Style).

## What was built

- 6-digit code flow from the kit, reusing Bingwa's existing protected
  code system: hashed at rest, 10-minute expiry, one request per
  minute, five attempts. New purpose `email_signup` in
  accountVerificationCodes; `users.emailVerifiedAt` records success
  (migration 0027, existing accounts backfilled as verified).
- Kit-style email: dark card, big spaced code, expiry note — mailer now
  sends multipart text + HTML.
- Password signup emails the code immediately (best effort; signup
  never fails on mail). Dashboard shows a "Verify your email" banner
  with code entry and resend until verified; it only appears when SMTP
  is configured.
- Google sign-in marks the email verified automatically (Google
  already proved it).
- No hard lock: consistent with instant seller access (Phase 35),
  verification is a banner, not a gate.

## Activation

Sending needs SMTP in the VPS .env (Gmail app password for Bingwa,
same process as Nyx/Hencill Hosting: SMTP_HOST=smtp.gmail.com,
SMTP_USER, SMTP_PASS, SMTP_FROM matching the Gmail address). Until
then the banner stays hidden and codes cannot be sent.
