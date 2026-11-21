CREATE TABLE `c2bCallbacks` (
	`id` int AUTO_INCREMENT NOT NULL,
	`transId` varchar(32) NOT NULL,
	`transTime` varchar(32),
	`transAmount` int NOT NULL,
	`businessShortCode` varchar(16) NOT NULL,
	`billRefNumber` varchar(64),
	`invoiceNumber` varchar(64),
	`msisdn` varchar(16) NOT NULL,
	`rawPayload` text NOT NULL,
	`matchState` enum('UNMATCHED','MATCHED','AMBIGUOUS','IGNORED') NOT NULL DEFAULT 'UNMATCHED',
	`matchedOrderId` int,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `c2bCallbacks_id` PRIMARY KEY(`id`),
	CONSTRAINT `c2bCallbacks_transId_unique` UNIQUE(`transId`)
);
--> statement-breakpoint
CREATE TABLE `deviceLinks` (
	`id` int AUTO_INCREMENT NOT NULL,
	`storefrontId` int NOT NULL,
	`label` varchar(64) NOT NULL,
	`tokenHash` varchar(128) NOT NULL,
	`tokenPrefix` varchar(12) NOT NULL,
	`status` enum('active','revoked') NOT NULL DEFAULT 'active',
	`lastSeenAt` timestamp,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `deviceLinks_id` PRIMARY KEY(`id`),
	CONSTRAINT `deviceLinks_tokenHash_unique` UNIQUE(`tokenHash`)
);
--> statement-breakpoint
ALTER TABLE `fulfillmentAttempts` MODIFY COLUMN `status` enum('ACCEPTED','DELIVERED','FAILED','PENDING','PROCESSING','UNKNOWN','MANUAL_REVIEW') NOT NULL DEFAULT 'PENDING';--> statement-breakpoint
ALTER TABLE `fulfillmentAttempts` ADD `deviceLinkId` int;--> statement-breakpoint
ALTER TABLE `fulfillmentAttempts` ADD `claimedAt` timestamp;--> statement-breakpoint
ALTER TABLE `sellerOffers` ADD `ussdCode` varchar(64);--> statement-breakpoint
ALTER TABLE `sellerOffers` ADD `referencePriceKes` int;--> statement-breakpoint
ALTER TABLE `sellerOffers` ADD `paymentMode` enum('TILL_SIM','ALL') DEFAULT 'TILL_SIM' NOT NULL;--> statement-breakpoint
ALTER TABLE `sellerOffers` ADD `executeSim` enum('SIM1','SIM2') DEFAULT 'SIM1' NOT NULL;--> statement-breakpoint
ALTER TABLE `sellerOffers` ADD `notificationSim` enum('SIM1','SIM2') DEFAULT 'SIM1' NOT NULL;--> statement-breakpoint
ALTER TABLE `sellerOffers` ADD `autoRetry` boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE `sellerOffers` ADD `autoRetryMax` int DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE `sellerOffers` ADD `pointsEnabled` boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `storefronts` ADD `c2bShortcode` varchar(16);