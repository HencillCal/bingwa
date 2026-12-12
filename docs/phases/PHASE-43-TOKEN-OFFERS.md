# Phase 43 — Admin-set token & subscription offers

Osijo clarified (2026-12-13): the offers he meant are the ones sellers
buy tokens/subscriptions from, not the bundle catalog (Phase 42 stays).

## What shipped
- `tokenOffers` table (migration 0030): kind TIME/TOKENS, label,
  durationDays, tokensGranted, amountKes, badge, published, sortOrder.
  `ussdPurchases` gains a durationDays snapshot and wider planCode;
  `ussdSubscriptions.planCode` is now varchar.
- Admin panel "Token & subscription offers": add/edit/delete token
  packs and time plans, publish/unpublish, badge text; seeded live with
  the current 6 offers (Daily 20, Weekly 120, Monthly 400, tokens
  150/300/600), all published.
- Sellers see published offers on the Subscription page (server-fed);
  buying resolves the published offer server-side — unpublished offers
  cannot be bought. The callback activates the purchase snapshot, so
  editing an offer never changes what a paid seller receives.
