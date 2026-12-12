# Phase 36 — Seller store redesign (like the shared storefront video)

Date: 2026-12-12. Osijo shared a screen recording of another Bingwa
store (store.bingwastore.com/billy) and asked for the seller store to
be like that, showing all those features.

## What the store now shows

- Dark shop header: shop initials avatar, shop name, green "Open now",
  EN/SW language toggle, headline "Safaricom data, minutes and SMS
  bundles" and the pay-with-M-Pesa subline. Back button kept.
- Category tabs with counts (Data / Minutes / SMS), bundles visible
  immediately — the old "choose a plan type" step is gone.
- Duration filter chips: All / A few hours / 1 to 3 days / Up to 2
  weeks / Longer, bucketed from each plan's validity (till-midnight
  counts as a few hours; 24h–3d, 4–14d, then longer).
- "Data bundles · N bundles, lowest price first" — offers sorted by
  price ascending.
- Two-column bundle cards: big amount (1 GB, 250 MB, 45 min, 20 SMS),
  validity with clock icon (1 hour, 24 hours, Till midnight, 7 days),
  KES price and an arrow button; selected card is ringed.
- Checkout card below the grid (tap a bundle, it scrolls into view):
  same order + M-Pesa prompt flow as before, unchanged server-side.
- "Message the shop" WhatsApp link from the shop's support phone and
  an "Online shop by Bingwa" footer.
- Full Swahili translation of the store UI, including validity labels
  (Saa 24, Siku 7, Hadi usiku wa manane) and payment states.

## Notes

- Search box and storefront cards from the old store were dropped in
  favour of the tab + duration filtering shown in the video.
- Shop logo image is not a stored field; initials avatar is used.
