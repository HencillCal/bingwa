CREATE TABLE `catalogueProducts` (
	`id` int AUTO_INCREMENT NOT NULL,
	`category` varchar(64) NOT NULL,
	`name` varchar(160) NOT NULL,
	`value` varchar(64) NOT NULL,
	`validity` varchar(64) NOT NULL,
	`description` text,
	`active` boolean NOT NULL DEFAULT true,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `catalogueProducts_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `orderItems` (
	`id` int AUTO_INCREMENT NOT NULL,
	`orderId` int NOT NULL,
	`offerId` int,
	`productNameSnapshot` varchar(160) NOT NULL,
	`categorySnapshot` varchar(64) NOT NULL,
	`valueSnapshot` varchar(64) NOT NULL,
	`validitySnapshot` varchar(64) NOT NULL,
	`unitPriceKes` int NOT NULL,
	`quantity` int NOT NULL DEFAULT 1,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `orderItems_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `orders` (
	`id` int AUTO_INCREMENT NOT NULL,
	`publicId` varchar(48) NOT NULL,
	`userId` int,
	`storefrontId` int,
	`payingPhone` varchar(16) NOT NULL,
	`receivingPhone` varchar(16) NOT NULL,
	`totalKes` int NOT NULL,
	`status` enum('CREATED','AWAITING_PAYMENT','PAID','FULFILLMENT_QUEUED','FULFILLMENT_PROCESSING','FULFILLED','FAILED','CANCELLED','REFUND_PENDING','REFUNDED','MANUAL_REVIEW') NOT NULL DEFAULT 'CREATED',
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `orders_id` PRIMARY KEY(`id`),
	CONSTRAINT `orders_publicId_unique` UNIQUE(`publicId`)
);
--> statement-breakpoint
CREATE TABLE `paymentTransactions` (
	`id` int AUTO_INCREMENT NOT NULL,
	`orderId` int NOT NULL,
	`provider` enum('daraja') NOT NULL DEFAULT 'daraja',
	`state` enum('INITIATED','PENDING','SUCCESS','FAILED','CANCELLED','UNKNOWN','RECONCILIATION_REQUIRED') NOT NULL DEFAULT 'INITIATED',
	`amountKes` int NOT NULL,
	`merchantRequestId` varchar(128),
	`checkoutRequestId` varchar(128),
	`resultCode` varchar(32),
	`resultDescription` text,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `paymentTransactions_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `sellerOffers` (
	`id` int AUTO_INCREMENT NOT NULL,
	`storefrontId` int NOT NULL,
	`productId` int NOT NULL,
	`priceKes` int NOT NULL,
	`available` boolean NOT NULL DEFAULT true,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `sellerOffers_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `storefronts` (
	`id` int AUTO_INCREMENT NOT NULL,
	`ownerUserId` int,
	`slug` varchar(96) NOT NULL,
	`name` varchar(160) NOT NULL,
	`supportPhone` varchar(32),
	`status` enum('draft','open','paused') NOT NULL DEFAULT 'draft',
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `storefronts_id` PRIMARY KEY(`id`),
	CONSTRAINT `storefronts_slug_unique` UNIQUE(`slug`)
);
--> statement-breakpoint
ALTER TABLE `users` MODIFY COLUMN `role` enum('user','seller','admin') NOT NULL DEFAULT 'user';