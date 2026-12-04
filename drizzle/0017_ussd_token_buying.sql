CREATE TABLE `ussdPurchases` (
	`id` int AUTO_INCREMENT NOT NULL,
	`storefrontId` int NOT NULL,
	`kind` enum('TIME','TOKENS') NOT NULL,
	`planCode` varchar(16) NOT NULL,
	`amountKes` int NOT NULL,
	`tokensGranted` int DEFAULT 0 NOT NULL,
	`status` enum('PENDING','PAID','FAILED','CANCELLED') DEFAULT 'PENDING' NOT NULL,
	`darajaCheckoutRequestId` varchar(64),
	`darajaMerchantRequestId` varchar(64),
	`phone` varchar(32) NOT NULL,
	`receipt` varchar(64),
	`resultDescription` varchar(255),
	`paidAt` timestamp,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `ussdPurchases_id` PRIMARY KEY(`id`),
	CONSTRAINT `ussdPurchases_darajaCheckoutRequestId_unique` UNIQUE(`darajaCheckoutRequestId`)
);
--> statement-breakpoint
CREATE TABLE `ussdSubscriptions` (
	`id` int AUTO_INCREMENT NOT NULL,
	`storefrontId` int NOT NULL,
	`planCode` enum('DAILY','WEEKLY','MONTHLY') NOT NULL,
	`ussdPurchaseId` int,
	`startsAt` timestamp NOT NULL,
	`expiresAt` timestamp NOT NULL,
	`status` enum('ACTIVE','EXPIRED') DEFAULT 'ACTIVE' NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `ussdSubscriptions_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `ussdTokenBalances` (
	`id` int AUTO_INCREMENT NOT NULL,
	`storefrontId` int NOT NULL,
	`balance` int DEFAULT 0 NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `ussdTokenBalances_id` PRIMARY KEY(`id`),
	CONSTRAINT `ussdTokenBalances_storefrontId_unique` UNIQUE(`storefrontId`)
);
--> statement-breakpoint
CREATE TABLE `ussdTokenDebits` (
	`id` int AUTO_INCREMENT NOT NULL,
	`storefrontId` int NOT NULL,
	`attemptKey` varchar(128) NOT NULL,
	`tokensDebited` int NOT NULL,
	`balanceAfter` int NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `ussdTokenDebits_id` PRIMARY KEY(`id`),
	CONSTRAINT `ussdTokenDebits_attemptKey_unique` UNIQUE(`attemptKey`)
);
