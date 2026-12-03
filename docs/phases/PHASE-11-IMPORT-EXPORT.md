# Phase 11 — Import/Export Offers + Signatures

Port of the Bingwa Auto APK (ke.co.bingwa.companion) Offers-screen overflow
menu into the Bingwa seller app: **Insert Default Catalog & Signatures,
Import Offers, Export Offers, Import Signatures, Export Signatures**.

## What was built

| Piece | Files |
|---|---|
| Shared conversion + validation | `shared/offers.ts`, `shared/offers.test.ts` |
| Schema + migration | `drizzle/schema.ts` (new fields + `offerSchedules`, `offerSignatures`, `signatureSteps`), `drizzle/0016_noble_import_export.sql` |
| Seed data (verbatim) | `server/data/default-offers.json` (30 offers, from `offers__4.json`), `server/data/default-signatures.json` (17 signatures, from the APK's `assets/default_signatures.json`) |
| Server | `server/db.ts` (`importSellerOffers*`, `exportSellerOffers`, `importSellerSignatures*`, `exportSellerSignatures`, `insertDefaultCatalog`, schedule-aware `claimNextDeviceJob`), `server/routers.ts` (`seller.catalogue.importOffers/exportOffers/importSignatures/exportSignatures/insertDefaultCatalog`) |
| Client | `client/src/pages/SellerPlans.tsx` (overflow menu, file pickers, result summary, default-catalog confirmation, Tunukiwa/schedule/alternative/signature badges) |
| Tests | `shared/offers.test.ts`, `server/import-export.test.ts` |

## Format

Import/export uses the APK's `offers__4.json` format:

```json
[{ "id": "b1", "name": "1GB - 1Hr", "type": "data", "priceKes": 19,
   "safPriceKes": 20, "ussdCode": "*180*5*2*pppp*1*1#", "isTunukiwa": true,
   "alternativeOfferId": "b3", "schedules": [{ "startTime": "23:00", "endTime": "19:00" }],
   "confirmationSmsEnabled": true,
   "confirmationSmsTemplate": "Confirmed! You have received {bundle}. Thank you for choosing us. ",
   "confirmationSmsSimSlot": 2 }]
```

Signatures use the APK's `default_signatures.json` format:
`[{ "offerId": "b1", "ussd": "", "sim": 1, "approved": true,
"verificationEnabled": true, "steps": [{ "stepIndex": 0, "selectedOption": "5",
"expectedLabel": "Bingwa Sokoni", "fullScreenText": "..." }] }]`.

## Decisions

- **`pppp` -> `pn`, not `*pn*`.** The APK placeholder is `pppp` inside the
  asterisks already present in the code, so replacing the literal substring
  `pppp` with `pn` gives the repo's canonical `*pn*` placeholder
  (`*180*5*2*pppp*1*1#` -> `*180*5*2*pn*1*1#`). Export reverses it
  (`*pn*` -> `*pppp*`). All repo code keeps `*pn*` canonical.
- **External key.** Imported offers keep the APK id in
  `sellerOffers.externalKey`, unique per storefront. Imports upsert by
  (storefront, externalKey): re-importing updates instead of duplicating.
  Offers created manually in the web app have no external key and are
  excluded from export (the export result reports how many were excluded)
  so an export always round-trips exactly through import.
- **Two-pass alternatives.** Alternative links are resolved after all offers
  are upserted, so an alternative may point forward in the file. Unknown
  alternatives are left unset with a warning; cyclic chains are detected
  and their links left unset. An alternative pointing at an inactive offer
  is still linked at import but skipped at fulfilment time.
- **Overnight schedules.** A window whose start is after its end wraps
  midnight: `23:00 -> 19:00` is active 23:00-19:00 next day. `19:00 ->
  23:00` is same-day. No schedules means always active. Windows are
  evaluated in local time. At claim time (`claimNextDeviceJob`), an offer
  outside its window (or unavailable) falls back to its alternative chain;
  if nothing in the chain is active, the ordered offer is used as before
  rather than failing fulfilment on schedule configuration.
- **Validation is strict on errors, lenient on warnings.** Invalid USSD,
  bad prices (outside 1-100000 KES), bad schedule times, unknown types and
  duplicate ids are rejected per-offer with an error entry; the rest of the
  file still imports. Within-file duplicates (same name + price + USSD) are
  skipped with a warning. Same USSD at different prices only warns.
- **Signatures never orphan.** A signature whose offer does not exist in
  the storefront is rejected with an error entry. Re-importing a signature
  for an offer replaces the previous one (delete + insert in one
  transaction).
- **Default catalog is idempotent.** Insert Default runs the same import
  path over the committed seed files, so running it twice adds nothing.

## Known data-quality findings (from the seed files)

- `ts3` (1000SMS - 7Days, KES 30) has USSD `**188*8*2*2*pppp*1*2#` —
  a doubled leading asterisk. It is rejected on import and its signature
  is skipped (the offer does not exist). The seed files are kept verbatim;
  fix the code in the source APK export if the offer should be included.
- `b7` (KES 55), `b8` (KES 99), `b9` (KES 105) and
  `custom_1793487453800` (KES 110) share the base USSD code
  `*180*5*2*pppp*5*1#`; price is the only differentiator. Import warns
  about this but keeps all four.
- Near-duplicate names differing only by case exist (`250MB - 24Hrs` vs
  `250mb - 24hrs`); they are distinct offers keyed by their external ids.
- `custom_1793487665979` chains its alternative through
  `custom_1793485761010`, which is itself `b5`'s alternative; chains are
  followed at fulfilment time and guarded against cycles.

## Out of scope (deliberately not built here)

Subscriptions, token packages, customers, bulk SMS and the job scheduler
are separate phases. The edit-plan form does not yet edit Tunukiwa,
schedules, alternatives or confirmation-SMS fields (they are shown as
badges and preserved by edits); that is a follow-up, not a gap in this
phase. No SMS is sent by the confirmation-SMS fields yet — there is no SMS
provider wired in the repo (see `docs/OPEN_DECISIONS.md`).

## Incidental fix: `shared/ussd.ts` (pre-existing, blocking this phase)

Two of the repo's own tests in `shared/ussd.test.ts` failed at this ref
before this phase started, in code this phase depends on:

- `renderUssdCode` split on the whole `*pn*` token, swallowing one
  asterisk: `*180*5*2*pn*7*1#` rendered as `*180*5*22547123456787*1#`.
  Every imported offer would have dialled a corrupted code at fulfilment
  time (`claimNextDeviceJob` renders through this function). It now
  replaces the placeholder letters `pn` only, preserving the separators.
- `validateUssdCode` rejected a terminal placeholder (`*544*1*pn#`,
  where `#` terminates the code so there is no trailing asterisk). It now
  accepts `*pn*` mid-code and `*pn#` as the final segment, matching the
  repo's own tests.

Note the conflict: `docs/phases/PHASE-10B.md` says the server rejects
`*544*1*pn#` and the form example was "corrected" to `*pn*`. The tests
assert the opposite, and the tests are the executable contract, so the
code now follows the tests. If the project prefers the stricter rule, the
test (not the validator) should be changed and the terminal-placeholder
case re-decided.

## Verification

Run in the local mirror (`~/workspace/bingwa-work/repo`, ref `dcfbfd61`)
on 2026-12-03. Dependencies were installed with
`npm install --legacy-peer-deps` because the mirror has no
`pnpm-lock.yaml` (it was deliberately not fetched) and a fresh `pnpm
install` fails on the `wouter@3.7.1` patch version; `node_modules/` and
the generated `package-lock.json` were removed afterwards.

- `vitest run` — **101 passed, 0 failed** (15 files), including the 31
  new Phase 11 tests (`shared/offers.test.ts` 24, `server/import-export.test.ts` 7).
  Before the `shared/ussd.ts` fix above, the suite had 2 failures in
  `shared/ussd.test.ts` (pre-existing at this ref).
- `tsc --noEmit` — **0 errors**. (Before the fix, the only errors were
  the two schema self-reference errors below; the mirror was also missing
  the 53 `client/src/components/ui/*` files, which were fetched from the
  same ref — all 53 sizes match the inventory tree — to make `tsc`
  meaningful.)
- `npm run build` (`vite build` + esbuild server bundle) — **passes**
  (7.15s; `dist/index.js` 240 KB, seed JSONs inlined; the built
  `SellerPlans` chunk contains the new menu items).
- `prettier --check` was **not** used as a gate: untouched repo files
  (e.g. `server/billing.ts`, `shared/ussd.test.ts`) fail it at this ref,
  so the repo is not prettier-clean; new code follows surrounding style
  instead of reformatting whole files.
- **Not yet verified against a live database.** The DB functions
  (`importSellerOffersWithDb`, `claimNextDeviceJob` fallback) need
  `pnpm db:push` (migration 0016) and a dev-server run of Insert Default
  Catalog before merge. The `drizzle/meta` snapshot was not regenerated
  here (it requires `drizzle-kit generate` with `DATABASE_URL`); regenerate
  it when applying the migration to the real repo. Note also that the
  self-referencing FK on `sellerOffers.alternativeOfferId` is enforced in
  migration 0016 only (see `drizzle/schema.ts` comment): an inline
  `.references(() => sellerOffers.id)` trips TS7022, so if `drizzle-kit
  generate` is run from this schema it may emit a drop-FK migration —
  hand-check the generated migration before applying it.
