# Phase 23 — Settings sync both ways, styled dropdowns, back button

## User ask (2026-12-05 02:30 EAT)

Four things, from screenshots of the Bulk SMS page and the Advanced
Setup page:

1. **Shop sync.** "The Bingwa executor has Bingwa shop in also — when
   one updates anything from Bingwa shop in Bingwa executor, it should
   update or show on the website." Checked: this already works. The
   executor's "Your shop" and "Online Store" menu items open the
   website itself in a WebView (same pages, same server data), and the
   executor's native Data plans screen creates plans through
   POST /api/device/plans ("Create a plan on this phone and it saves
   to your Bingwa account straight away"). There is only one shop —
   no separate copy to sync.
2. **Remove the shop from the website.** Asked, but NOT done — it
   needs the user's answer first (see below). Removing the public
   storefront would stop customers buying, and removing /seller/shop
   would break the executor's own "Your shop" screen, which opens
   that very page. Awaiting clarification.
3. **Settings from anywhere, synced both ways.** "Some of these
   setups supposed to be inside executor app and not in website, or
   set one can set these settings from anywhere and they should fetch
   them — if set from app the website should fetch, if set from
   website the app should fetch." Done: the executor's App settings
   screen now has an **Automation settings** section (SIM, speed,
   USSD timeout, delay after payment, keep screen on, Remote Control,
   Cloud Sync) backed by a new POST /api/device/settings endpoint.
   The same server-side validation runs as for the website form, so a
   bad value from the phone is rejected the same way. A change made
   in the app saves to the shop and shows on the website immediately
   (same row); a change on the website is picked up by the phone on
   its next settings refresh. The executor service applies an
   app-side change immediately via a one-shot override, so Remote
   Control off does not block the seller's own phone from applying
   its own change. Server-only settings (auto-retry, sender filter,
   welcome SMS, etc.) stay on the website — the phone never uses
   them.
4. **Decorate all dropdowns.** Done: the site already had a polished
   custom Select component (used only by the Shop and Till pages).
   All 9 remaining native `<select>` elements now use it — template
   + SIM + status filter (Bulk SMS), SIM + speed (Advanced Setup),
   customer status (Customers), device picker (Permissions), bundle
   offer (Scheduler), and the three admin fields (Seller accounts).
   The component gained `disabled` (saves in flight) and `size="sm"`
   (compact rows). Zero native `<select>` elements remain in the
   client.
5. **Back button on every page.** Done: a shared BackButton
   component (history back, with a fallback) is now in SellerShell
   (all 16 seller pages), the two admin pages, and Seller
   Onboarding. The public storefront already had one.

## Files

- `client/src/components/Select.tsx` — `disabled`, `size`
- `client/src/components/BackButton.tsx` (new)
- `client/src/components/SellerShell.tsx`
- `client/src/pages/AdminSellers.tsx`, `AdminBilling.tsx`,
  `SellerOnboarding.tsx`, `SellerAdvancedSetup.tsx`,
  `SellerBulkSms.tsx`, `SellerCustomers.tsx`,
  `SellerPermissions.tsx`, `SellerScheduler.tsx`
- `server/db.ts` — `updateSellerSettingsForDevice`
- `server/_core/index.ts` — POST /api/device/settings
- `server/deviceSettings.test.ts` (new, 3 tests)
- `android-executor/.../api/DeviceApi.kt` — `updateSettings`
- `android-executor/.../executor/ExecutorService.kt` — settingsOverride
- `android-executor/.../MainActivity.kt` — Automation settings section
- `android-executor/app/build.gradle.kts` — 19 / 0.4.2

## Verification

- 3 new tests; full suite 306 passed (was 303); tsc clean; build
  passes; zero native `<select>` left.
- NOT live-verified yet: web deploy, the executor 0.4.2 build +
  publish, an in-app settings change showing on the website, a
  website settings change reaching the phone.

## Open question — the shop on the website

The user asked to remove the Bingwa shop from the website "because
it's in Bingwa executor app". Not done: the shop in the app IS the
website (WebView), so removing the website shop would remove it
from the app too, and removing the public storefront would stop
customers buying. Awaiting the user's clarification on which shop
surface they mean.
