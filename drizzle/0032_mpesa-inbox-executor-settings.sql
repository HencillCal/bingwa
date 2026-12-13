CREATE TABLE `mpesaInboxMessages` (
	`id` int AUTO_INCREMENT NOT NULL,
	`storefrontId` int NOT NULL,
	`deviceLinkId` int,
	`sender` varchar(64) NOT NULL,
	`body` text NOT NULL,
	`receiptCode` varchar(32),
	`amountKes` int,
	`phone` varchar(16),
	`receivedAt` timestamp NOT NULL,
	`dedupeHash` varchar(128) NOT NULL,
	`status` enum('NEW','MATCHED','IGNORED','RERUN_QUEUED') NOT NULL DEFAULT 'NEW',
	`matchedOrderId` int,
	`rerunNote` varchar(500),
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `mpesaInboxMessages_id` PRIMARY KEY(`id`),
	CONSTRAINT `mpesa_inbox_storefront_dedupe_unique` UNIQUE(`storefrontId`,`dedupeHash`)
);
--> statement-breakpoint
ALTER TABLE `sellerSettings` MODIFY COLUMN `senderFilter` varchar(200) NOT NULL DEFAULT 'MPESA,SAFARICOM,BINGWA-PAY,334';--> statement-breakpoint
ALTER TABLE `sellerSettings` ADD `mpesaInboxSync` boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `sellerSettings` ADD `scanMissedSmsOnLaunch` boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `sellerSettings` ADD `offersAutoReply` boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `sellerSettings` ADD `retryDelaySeconds` int DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `sellerSettings` ADD `keyInputDelayMs` int DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `sellerSettings` ADD `autoCloseDialogs` boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE `sellerSettings` ADD `notifyOnFailed` boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `sellerSettings` ADD `notifyOnProcessing` boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE `sellerSettings` ADD `hapticFeedback` boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `sellerSettings` ADD `theme` enum('LIGHT','DARK','SYSTEM') DEFAULT 'SYSTEM' NOT NULL;--> statement-breakpoint
ALTER TABLE `sellerSettings` ADD `weekStart` enum('MONDAY','SUNDAY') DEFAULT 'MONDAY' NOT NULL;--> statement-breakpoint
ALTER TABLE `sellerSettings` ADD `homeDataRange` enum('TODAY','LAST_7_DAYS','LAST_30_DAYS','ALL_TIME') DEFAULT 'LAST_7_DAYS' NOT NULL;--> statement-breakpoint
ALTER TABLE `sellerSettings` ADD `autoDeleteDays` int DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `sellerSettings` ADD `newClientDays` int DEFAULT 7 NOT NULL;--> statement-breakpoint
ALTER TABLE `sellerSettings` ADD `churnClientDays` int DEFAULT 30 NOT NULL;--> statement-breakpoint
ALTER TABLE `sellerSettings` ADD `signatureLearningNumber` varchar(32) DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `sellerSettings` ADD `clientToContactsSync` boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `sellerSettings` ADD `pushNotifications` boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE `sellerSettings` ADD `eddyPayApiToken` varchar(255) DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `storefronts` ADD `organization` varchar(160);--> statement-breakpoint
CREATE INDEX `mpesa_inbox_storefront_received_idx` ON `mpesaInboxMessages` (`storefrontId`,`receivedAt`);;--> statement-breakpoint
-- Phase 49: rows still holding the old stored-only sender-filter default
-- (never active) move to the verified-senders default. A seller who
-- later saves MPESA,PAYBILL explicitly keeps it.
UPDATE `sellerSettings` SET `senderFilter` = 'MPESA,SAFARICOM,BINGWA-PAY,334' WHERE `senderFilter` IN ('MPESA,Paybill', 'MPESA,PAYBILL');
