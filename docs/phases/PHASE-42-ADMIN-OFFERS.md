# Phase 42 — Admin-set offers published to sellers

Osijo asked (2026-12-13): admin can set offers and publish them to the
sellers.

## What shipped
- `adminOffers` table (migration 0029): name, type data/minutes/sms,
  price, Safaricom price, USSD code (pppp = customer number), Tunukiwa
  flag, published flag, sort order.
- Admin panel "Offers for sellers" section: add/edit/delete offers,
  Publish/Unpublish toggle per offer, published count, and a one-click
  "Load current default offers" that seeds the table from today's
  bundled catalog (29 valid offers, all published).
- Sellers receive the published admin offers when they use Insert
  Default Catalog on Data plans (signatures still applied); the bundled
  file is only a fallback before any admin offers exist. Editing a
  published offer reaches sellers on their next insert; deleting one
  does not remove copies sellers already inserted.
