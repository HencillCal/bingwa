CREATE TABLE `customers` (
	`id` int AUTO_INCREMENT NOT NULL,
	`storefrontId` int NOT NULL,
	`phone` varchar(16) NOT NULL,
	`name` varchar(120),
	`status` enum('ACTIVE','AUTO_OFF','BLACKLISTED') DEFAULT 'ACTIVE' NOT NULL,
	`source` enum('order','contacts') DEFAULT 'order' NOT NULL,
	`totalPurchases` int DEFAULT 0 NOT NULL,
	`totalSpentKes` int DEFAULT 0 NOT NULL,
	`lastPurchaseAt` timestamp,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `customers_id` PRIMARY KEY(`id`),
	CONSTRAINT `customers_storefront_phone_unique` UNIQUE(`storefrontId`,`phone`)
);
--> statement-breakpoint
CREATE TABLE `scheduledSales` (
	`id` int AUTO_INCREMENT NOT NULL,
	`storefrontId` int NOT NULL,
	`customerPhone` varchar(16) NOT NULL,
	`customerName` varchar(120),
	`sellerOfferId` int NOT NULL,
	`scheduledFor` timestamp NOT NULL,
	`notes` varchar(500),
	`status` enum('PENDING','EXECUTED','CANCELLED','FAILED') DEFAULT 'PENDING' NOT NULL,
	`blockedReason` varchar(64),
	`failureReason` varchar(255),
	`executedOrderId` int,
	`executedAt` timestamp,
	`lastCheckedAt` timestamp,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `scheduledSales_id` PRIMARY KEY(`id`),
	CONSTRAINT `scheduled_sales_pending_duplicate_unique` UNIQUE(`storefrontId`,`customerPhone`,`sellerOfferId`,`scheduledFor`,`status`)
);
--> statement-breakpoint
ALTER TABLE `storefronts` ADD `contactsSyncRequestedAt` timestamp;
--> statement-breakpoint
ALTER TABLE `storefronts` ADD `contactsLastSyncedAt` timestamp;
