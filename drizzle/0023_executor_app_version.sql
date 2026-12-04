-- Phase 22 — Executor download on the dashboard + update notice (Bingwa Auto APK port).
--
-- 1. deviceLinks.appVersionName / appVersionCode / appVersionUpdatedAt:
--    the version the executor phone last reported when it polled for jobs.
--    The phone sends its BuildConfig version on every GET /api/device/next-job
--    (DeviceApi.nextJob); the server stores it only when it changed, so a
--    poll every 15s does not rewrite the row. Null until the phone reports
--    (0.4.0 and older never report, so their version stays unknown — the
--    dashboard shows "Unknown" for those and never guesses).
ALTER TABLE `deviceLinks` ADD COLUMN `appVersionName` varchar(32) NULL;
--> statement-breakpoint
ALTER TABLE `deviceLinks` ADD COLUMN `appVersionCode` int NULL;
--> statement-breakpoint
ALTER TABLE `deviceLinks` ADD COLUMN `appVersionUpdatedAt` timestamp NULL;
