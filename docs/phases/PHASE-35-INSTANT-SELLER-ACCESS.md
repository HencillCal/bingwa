# Phase 35 — Instant seller access (no approval gate)

Date: 2026-12-12. Osijo signed in with Google successfully and landed on
"Seller access required — Complete seller onboarding". His direction:
remove that gate; anyone who joins can start using Bingwa seller
immediately.

## Why it happened

Password signup already created seller + shop + membership instantly.
Google sign-in created a plain `user` account with no shop, so every
seller page showed the access gate and the only path was the old
application + admin-approval flow.

## Change

- `db.ensureSellerAccess(account)`: idempotent provisioning — a plain
  `user` account gets role `seller`, a draft storefront (generated
  unique slug from the email/name, editable later), and an active owner
  membership. Existing members are untouched. Accounts an admin
  suspended keep role `seller` with a suspended membership and are
  deliberately NOT resurrected (provisioning only fires at role `user`).
- `auth.me` provisions plain accounts on first ask and returns role
  `seller`, so existing sessions (including Osijo's Google account)
  open the dashboard on refresh with no re-login.
- Google sign-in (`resolveGoogleUser`, new and linked paths) provisions
  immediately, before the dashboard redirect.
- The client gate component stays as a fallback for suspended accounts;
  normal joiners never see it. The seller-application flow and admin
  page remain for records, but nothing waits on approval anymore.
- Payment gating is unchanged: executor automation still needs an
  active subscription/tokens (Phase 12).

## Verification

- Typecheck clean; googleAuth + seller.authorization tests 17/17.
- Live: Osijo refreshes the dashboard and lands inside his shop.
