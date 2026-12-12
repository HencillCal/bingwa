# Phase 45 — Admin cannot be bypassed; decided server-side

Osijo: admin must not be bypassable, server-sided too.

Audit findings:
- Session token is a server-signed JWT carrying only the user id; the
  user and role are loaded from the database on every request.
- Dev login is disabled in production.
- Real gap: password signup granted admin immediately when the typed
  email matched OWNER_EMAILS — anyone could claim an owner email that
  was not registered yet.

Fixes:
- Password signup always creates a seller. Admin promotion requires a
  verified email: Google-verified profile, email code verification, or
  an already-verified account at password login.
- adminProcedure re-reads the role fresh from the database on every
  request and logs denied attempts; a forged/stale client role and a
  demoted admin both fail on the next request.
- Tests: forged admin role rejected on admin reads incl. token offers.
