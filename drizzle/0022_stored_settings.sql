-- Phase 18 — Stored-only Advanced Setup features, made real (Bingwa Auto APK port).
--
-- 1. sellerAutoSms: one row per automatic SMS queued on a shop's behalf.
--    WELCOME = once per customer ever (targetKey = canonical phone);
--    CONFIRMATION = once per order ever (targetKey = `order:<id>`). The
--    unique index is the idempotency backstop for duplicate Daraja callbacks.
CREATE TABLE `sellerAutoSms` (
	`id` int AUTO_INCREMENT NOT NULL,
	`storefrontId` int NOT NULL,
	`kind` enum('WELCOME','CONFIRMATION') NOT NULL,
	`targetKey` varchar(64) NOT NULL,
	`campaignId` int NOT NULL,
	`phone` varchar(16) NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `sellerAutoSms_id` PRIMARY KEY(`id`),
	CONSTRAINT `seller_auto_sms_storefront_kind_target_unique` UNIQUE(`storefrontId`,`kind`,`targetKey`)
);
--> statement-breakpoint
-- 2. The Remote Control, Cloud Sync and Auto-Save Contacts toggles were
--    stored-only in Phase 16, so their stored defaults (false) were
--    arbitrary — no behaviour was ever attached to them. Phase 18 gives
--    them real machinery, and the defaults must preserve the behaviour
--    sellers already have: the website already drives the executor
--    remotely, the executor already uploads contacts and permission
--    reports, and customers are already auto-created on orders (Phase 13).
--    So the column defaults move to true, and every existing row is
--    backfilled to true — a stored "false" from the stored-only era never
--    meant "turn this off", because off did nothing then.
UPDATE `sellerSettings` SET `remoteControl` = true, `cloudSync` = true, `autoSaveContacts` = true;
--> statement-breakpoint
ALTER TABLE `sellerSettings` MODIFY COLUMN `remoteControl` boolean DEFAULT true NOT NULL;
--> statement-breakpoint
ALTER TABLE `sellerSettings` MODIFY COLUMN `cloudSync` boolean DEFAULT true NOT NULL;
--> statement-breakpoint
ALTER TABLE `sellerSettings` MODIFY COLUMN `autoSaveContacts` boolean DEFAULT true NOT NULL;
