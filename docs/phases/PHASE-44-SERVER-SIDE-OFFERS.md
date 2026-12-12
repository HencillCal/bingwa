# Phase 44 — Offers enforced server-side, no bypass

Osijo: make the offers server-side so no one can edit them using a bypass.

- Buy requests carry only an offer code + phone; price, tokens and
  duration are read from the admin-published offer row on the server.
- Once admin offers exist, unpublished or deleted offers cannot be
  bought — the bundled catalogue is only a pre-seed fallback, never a
  side door around an admin unpublish. Unpublishing everything hides
  everything from sellers.
- Admin offer endpoints require an admin account server-side
  (adminProcedure); sellers have no route to create/edit offers.
- Payment callbacks verify amount + phone against the purchase and
  activate the buy-time snapshot.
- Tests: admin price charged, unpublished refused, unknown code refused.
