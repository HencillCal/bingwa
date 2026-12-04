CREATE TABLE `sellerSettings` (
	`id` int AUTO_INCREMENT NOT NULL,
	`storefrontId` int NOT NULL,
	`ussdSim` enum('AUTO','SIM1','SIM2') DEFAULT 'AUTO' NOT NULL,
	`ussdTimeoutSeconds` int DEFAULT 40 NOT NULL,
	`senderFilter` varchar(200) DEFAULT 'MPESA,Paybill' NOT NULL,
	`processPaybillSales` boolean DEFAULT true NOT NULL,
	`delayAfterPaymentSeconds` int DEFAULT 0 NOT NULL,
	`autoRetry` boolean DEFAULT true NOT NULL,
	`autoRetryMax` int DEFAULT 5 NOT NULL,
	`speedMode` enum('SLOW','NORMAL','FAST','ULTRA') DEFAULT 'NORMAL' NOT NULL,
	`remoteControl` boolean DEFAULT false NOT NULL,
	`cloudSync` boolean DEFAULT false NOT NULL,
	`keepScreenOn` boolean DEFAULT false NOT NULL,
	`autoSaveContacts` boolean DEFAULT false NOT NULL,
	`resolveMaskedNumbers` boolean DEFAULT false NOT NULL,
	`welcomeSms` boolean DEFAULT false NOT NULL,
	`welcomeSmsText` varchar(500) DEFAULT '' NOT NULL,
	`globalAutoConfirmationSms` boolean DEFAULT false NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `sellerSettings_id` PRIMARY KEY(`id`),
	CONSTRAINT `sellerSettings_storefrontId_unique` UNIQUE(`storefrontId`)
);
--> statement-breakpoint
ALTER TABLE `deviceLinks` ADD COLUMN `permissionState` text;
--> statement-breakpoint
ALTER TABLE `deviceLinks` ADD COLUMN `permissionStateUpdatedAt` timestamp;
