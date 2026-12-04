# Phase 22 — Executor download on the dashboard + update notice

## User ask (2026-12-04 ~01:00 EAT)

On the seller dashboard the user saw no app to download, and asked for a
way for the site to show an update when one exists. Two gaps:

1. The Download executor button lived only on the home page. Sellers work
   on the dashboard, so they never saw it.
2. Nothing on the website said whether a seller's phone was behind. The
   phone itself already checks for updates on launch (Phase 20) and shows
   a gold "Update available" banner, but the website had no equivalent.

## Design

- **Dashboard card (website only).** SellerDashboard gains an "Executor
  app" card under the subscription section: latest published version
  (from the server env, the same source as `GET /api/executor/version`)
  plus a Download executor button (`/api/executor/apk`). This is the
  download sellers can always find.
- **Per-phone update notice.** The executor reports the version it runs
  (`BuildConfig.VERSION_NAME` / `VERSION_CODE`) as query params on every
  `GET /api/device/next-job` poll. The server stores it on the device
  link (migration 0023: `appVersionName`, `appVersionCode`,
  `appVersionUpdatedAt`) only when it changed, so a 15s poll does not
  rewrite the row. A new `seller.executor.status` procedure returns the
  latest build plus each linked phone's last reported version; the
  dashboard shows a gold "Update available" banner when any phone's
  reported code is below the latest, "up to date" when all match, and
  "Unknown" for a phone that never reported — never guessed.
- **Honesty limits.** 0.4.0 and older never report, so their version
  stays unknown until they install a build that reports (0.4.1). The
  version report is poll metadata like `lastSeenAt`, not an upload: it is
  recorded even when Cloud Sync is off, because the phone still needs
  update alerts to function. A version is a pair — both parts must be
  sane or neither is stored; a malformed version never breaks job
  claiming (the endpoint swallows reporting errors).
- **Version bump.** Executor 0.4.0 → **0.4.1**, versionCode 17 → **18**
  (the reporting change is in the executor, so it needs a new build).

## Files

- `drizzle/0023_executor_app_version.sql` (new), `drizzle/schema.ts`
- `server/db.ts` — `getExecutorBuildInfo`, `reportDeviceAppVersion[WithDb]`,
  `getSellerExecutorStatus[WithDb]`
- `server/routers.ts` — `seller.executor.status`
- `server/_core/index.ts` — next-job records the reported version (best-effort)
- `server/executorStatus.test.ts` (new, 9 tests)
- `android-executor/.../api/DeviceApi.kt` — nextJob sends the version
- `android-executor/app/build.gradle.kts` — 18 / 0.4.1
- `client/src/pages/SellerDashboard.tsx` — Executor app card

## Verification

- 9 new tests; full suite 303 passed (was 294); tsc clean; build passes;
  the dashboard chunk contains "Update available" and "Download executor".
- NOT live-verified yet: migration 0023 on live TiDB, web deploy, the
  dashboard card on the live site, APK 0.4.1 build + publish, a phone
  reporting its version and the dashboard showing the per-phone banner.
