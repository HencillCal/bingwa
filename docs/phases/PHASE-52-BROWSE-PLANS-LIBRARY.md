# Phase 52 — Browse plans library

Osijo sent reference videos (2026-12-24): sellers add data plans from a
ready-made library, with search, category chips/groups, profit on plan
cards, signature badges, instant on/off toggles, and a "For all plans"
global settings card. Ported to Bingwa's green identity; the reference
app's duplicate category groups/chips (DATA twice, MINUTES 3×, case
duplicates) are merged into one group/chip per normalised category.

## What shipped

- **Data plans page**: search by name or price; "Browse plans —
  Ready-made plans, checked by Bingwa" card with "Checked for plan
  changes just now / Check now"; "+ Add plan" (existing); category
  chips with counts (All N, Daily Data, Data, Minutes, SMS, …,
  Uncategorized for plans without a category); plans grouped by
  category with counts.
- **Check now** re-fetches the library and toasts honestly: changes to
  already-added plans (price / Safaricom price / USSD code, old → new),
  else new plans waiting, else "Checked: no changes to your plans."
  It never changes the seller's plans.
- **Browse plans screen**: "N plans in the library · M new", All/New
  filter chips, Clear selection, grouped checkbox cards (name, KES
  price · USSD with `pppp`, New/Added badge), footer "Added plans
  arrive switched off. Adding plans doesn't change the plans you
  already have." + big "Add N" button (disabled at 0). Adding inserts
  selected admin-catalog offers **switched off**, dedupes already-added
  (marked Added, not re-addable, never overwritten), applies verified
  signatures, toasts "Added N plans, switched off. Test each, then
  switch it on."
- **Delivery success line is real data only**: anonymised aggregate
  from recorded fulfilment attempts across shops (terminal outcomes
  only): "X% delivery success · N phones · M recorded sales". No
  recorded sales → "No sales data yet". Numbers are never invented.
- **Plan cards**: "KES price · costs X · +Y/-Y" profit (+ green,
  − red, +0 muted; omitted when Safaricom cost unknown), blue
  "Signature" badge or amber "⚠ No signature", SIM badge, instant
  one-tap on/off switch (optimistic, rollback + toast on server
  error, no confirmation); off plans dimmed with "· off" suffix.
- **"For all plans" global settings** (Change sheet, styled dropdowns):
  Bundles sent from / Customer messages from (Each plan's SIM / SIM 1 /
  SIM 2), Auto retry / Points (Each plan's setting / On / Off). Stored
  per storefront (`sellerSettings` migration 0033, defaults PLAN =
  previous per-plan behaviour), validated server-side, two-way sync via
  the same settings row the executor reads. Honoured server-side where
  the executor gets its orders: job claim puts the effective
  execute/notification SIM in the job (the phone dials that SIM),
  retry resolution applies the global switch under the shop master
  cap, customer-message campaigns queue on the effective message SIM
  (global → plan confirmation SIM → AUTO), and the effective points
  flag rides the job. Points award rules remain the pre-existing open
  decision — the flag now resolves globally, no award machinery was
  invented.
- **Library source** = admin catalog offers (Phase 42; Osijo sets
  prices — unchanged). New `adminOffers.category` (migration 0033) +
  admin UI "Library category" dropdown (Auto/Daily Data/Hourly
  Data/Data/Minutes/SMS); null derives from type/name (24Hrs/daily →
  Daily Data). Seed mapping writes categories. Bundled catalog remains
  the pre-seed fallback, same as Insert Default Catalog. Library
  categories round-trip through offer export/import.
- **Executor**: Data plans is the website in the app WebView, so no
  native change was needed and the executor version stays 0.4.9. The
  phone already dials/messages on the SIM the server puts in each job
  and reads settings from the same row.

## Tests

- `shared/plansLibrary.test.ts` (12): category normalisation/grouping
  merge + Uncategorized, category derivation, profit +N/−N/+0,
  delivery-stats aggregation (terminal only, no-data = absent),
  bulk-add dedupe, change detection, switched-off import with library
  category, global SIM/switch/retry resolution, settings validation.
- Focused suites: plansLibrary + settings + deviceSettings +
  stored-settings + import-export + fulfillment = 73/73. `tsc --noEmit`
  clean; Vite client build passes.

## Not verified here

- Real-device look/tap feel in the executor WebView (Osijo's phone).
- Library stats with production sales volume (logic tested; live data
  shows whatever is recorded, or "No sales data yet").
