# Phase 38 — Seller access self-heal for existing accounts

Date: 2026-12-12. After Phase 35 (instant seller access), Osijo still
saw "Seller access is not active" on the dashboard with his Google
account (onginjokelvin31@gmail.com).

## Root cause (verified in the live database)

His Google account was promoted to role `admin` by OWNER_EMAILS before
it ever had a shop, so it had no storefront and no membership.
Phase 35 provisioning only fired for role `user`, and `auth.me` only
called it for role `user` — so the account stayed locked out while new
joiners were fine.

## Fix

- `ensureSellerAccess` now provisions any account with no active
  membership, whatever its role — except accounts with a suspended
  membership row (a deliberate admin block, never resurrected). Role is
  only raised from `user` to `seller`; admins keep their role and gain
  a shop.
- `auth.me` ensures access for every signed-in account.
- `requireSeller` self-heals: on a missing membership it provisions
  before rejecting, so no seller page can lock out an unprovisioned
  account again.

## Verification

- Typecheck clean; googleAuth + seller.authorization +
  emailVerification tests pass.
- Live database check after deploy: Osijo's Google account has an
  active membership and storefront; dashboard loads on refresh.
