CREATE TABLE `tokenOffers` (
	`id` int AUTO_INCREMENT NOT NULL,
	`code` varchar(64) NOT NULL,
	`kind` enum('TIME','TOKENS') NOT NULL DEFAULT 'TOKENS',
	`label` varchar(80) NOT NULL,
	`durationDays` int,
	`tokensGranted` int,
	`amountKes` int NOT NULL,
	`badge` varchar(40),
	`published` boolean NOT NULL DEFAULT false,
	`sortOrder` int NOT NULL DEFAULT 0,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `tokenOffers_id` PRIMARY KEY(`id`),
	CONSTRAINT `tokenOffers_code_unique` UNIQUE(`code`)
);
--> statement-breakpoint
ALTER TABLE `ussdPurchases` MODIFY COLUMN `planCode` varchar(64) NOT NULL;--> statement-breakpoint
ALTER TABLE `ussdSubscriptions` MODIFY COLUMN `planCode` varchar(64) NOT NULL;--> statement-breakpoint
ALTER TABLE `ussdPurchases` ADD `durationDays` int;