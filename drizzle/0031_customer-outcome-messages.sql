ALTER TABLE `sellerAutoSms` MODIFY COLUMN `kind` enum('WELCOME','CONFIRMATION','CHECKING','FAILED','UNAVAILABLE','DISABLED','ALREADY_RECOMMENDED','AUTO_SCHEDULED') NOT NULL;--> statement-breakpoint
ALTER TABLE `sellerSettings` ADD `failedSms` boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `sellerSettings` ADD `failedSmsText` varchar(500) DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `sellerSettings` ADD `unavailableSms` boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `sellerSettings` ADD `unavailableSmsText` varchar(500) DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `sellerSettings` ADD `disabledSms` boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `sellerSettings` ADD `disabledSmsText` varchar(500) DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `sellerSettings` ADD `alreadyRecommendedSms` boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `sellerSettings` ADD `alreadyRecommendedSmsText` varchar(500) DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `sellerSettings` ADD `autoScheduledSms` boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `sellerSettings` ADD `autoScheduledSmsText` varchar(500) DEFAULT '' NOT NULL;