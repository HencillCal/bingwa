# Phase 48 — Encrypted Backup & Restore

Osijo sent Bingwa Auto videos and asked to add every feature missing
from our app. Phase 48 ports Backup & Restore, with real encryption.

## What was added
- Advanced Setup → Backup & restore. The seller picks collections —
  Plans/offers, Settings (including message templates), Customers,
  Schedules (pending only) — sets a backup password (min 8, confirmed),
  and downloads a `.bingwa-backup` file.
- Encryption happens in the browser: AES-GCM-256, key from
  PBKDF2-SHA256 (210,000 iterations, random 16-byte salt, 12-byte IV).
  The file is a JSON envelope `{format:"bingwa-backup", version:1,
  kdf:"PBKDF2-SHA256", iterations, salt, iv, data}` (base64). The
  server never sees the password or the file.
- Restore: pick the file, enter the password, decrypt in the browser
  (wrong password = clean error, nothing restored), review the summary
  counts, confirm. Only then is the plaintext JSON sent to the server.
- Server endpoints `seller.backup.export` / `seller.backup.restore`,
  tenant-scoped through `requireSellerStorefront` like every seller
  function. Pure validation/planning lives in `shared/backup.ts`.

## Hard boundary
Tokens, token balances, subscriptions, orders and payments are NEVER
exported and NEVER restored — they are server-ledger money state, not
shop configuration. A restore payload that even mentions token /
balance / subscription / orders / payments fields is rejected whole
(fail closed). Customer purchase totals are likewise never backed up.
Row ids and storefront ids are stripped; identity is re-derived
(plans by name + category, customers by phone, schedules by plan
name + category), so a backup can move to a fresh shop.

## Restore semantics
- Strict validation before any write: known collections/fields only
  (unknown fields stripped), caps of 1,000 plans / 5,000 customers /
  1,000 schedules, duplicate plan names or customer phones refused.
  One invalid item refuses the whole file — no half-applied restores.
- Plans matched by name + category update price/USSD/etc. and replace
  active-time windows; missing plans are created. Fallback plans
  re-link by name + category. A name clash with a different category
  refuses the restore up front with a plain message.
- Customers matched by phone: status (incl. blacklist) restores, a
  blank backup name never erases an existing name. New customers are
  an imported list (`source: "contacts"`, totals 0) — restoring never
  fabricates purchases.
- Settings merge through `validateSellerSettingsInput`.
- Schedules insert only when the plan exists (after plans from the
  same file restore), the time is still future, the customer is not
  blacklisted, and no identical pending sale exists; the rest are
  skipped and counted. Restoring sends no SMS to anyone.
- Returns `{offersCreated, offersUpdated, customersCreated,
  customersUpdated, settingsApplied, schedulesCreated,
  schedulesSkipped}` and the page shows the counts.

## Also fixed
`seller.settings.update`'s strict input was missing the Phase 47
customer-message fields, so saving Advanced Setup with them present
was rejected. They are now accepted (same validation as before).

## Tests
`shared/backup.test.ts` (11): unknown/id stripping, token/balance/
subscription/order/payment rejection, caps, duplicates, offer/customer
matching, schedule skip reasons, encrypt/decrypt round-trip, wrong
password, tampered/downgraded envelope refusal. Stored-settings suite
re-run; typecheck and client build clean.

## Not verified
No live deploy or real-database restore in this phase (deploy is
handled separately). The DB write paths reuse the Phase 11 import
patterns but have only been typechecked, not run against MySQL.
