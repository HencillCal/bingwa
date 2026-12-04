CREATE TABLE `bulkSmsCampaigns` (
	`id` int AUTO_INCREMENT NOT NULL,
	`storefrontId` int NOT NULL,
	`message` text NOT NULL,
	`templateKey` varchar(32),
	`recipientFilter` enum('ALL','ACTIVE_ONLY','FILTERED','MANUAL') DEFAULT 'ALL' NOT NULL,
	`recipientCount` int DEFAULT 0 NOT NULL,
	`blacklistedExcluded` int DEFAULT 0 NOT NULL,
	`simSlot` enum('AUTO','SIM1','SIM2') DEFAULT 'AUTO' NOT NULL,
	`status` enum('DRAFT','QUEUED','RUNNING','COMPLETED','FAILED','CANCELLED') DEFAULT 'QUEUED' NOT NULL,
	`sentCount` int DEFAULT 0 NOT NULL,
	`failedCount` int DEFAULT 0 NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `bulkSmsCampaigns_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `bulkSmsRecipients` (
	`id` int AUTO_INCREMENT NOT NULL,
	`campaignId` int NOT NULL,
	`customerId` int,
	`phone` varchar(16) NOT NULL,
	`status` enum('PENDING','SENT','FAILED','SKIPPED') DEFAULT 'PENDING' NOT NULL,
	`error` varchar(255),
	`sentAt` timestamp,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `bulkSmsRecipients_id` PRIMARY KEY(`id`),
	CONSTRAINT `bulk_sms_recipients_campaign_phone_unique` UNIQUE(`campaignId`,`phone`)
);
