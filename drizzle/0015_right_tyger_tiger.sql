CREATE TABLE `accountingSettings` (
	`id` int NOT NULL,
	`revenueShareBps` int NOT NULL DEFAULT 500,
	`tokenPriceKes` int NOT NULL DEFAULT 5,
	`tokensPerOrder` int NOT NULL DEFAULT 1,
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `accountingSettings_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `auditEvents` (
	`id` int AUTO_INCREMENT NOT NULL,
	`actorUserId` int NOT NULL,
	`action` varchar(64) NOT NULL,
	`targetType` varchar(32) NOT NULL,
	`targetReference` varchar(128) NOT NULL,
	`storefrontId` int,
	`detail` text,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `auditEvents_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `sellerBillingAccounts` (
	`id` int AUTO_INCREMENT NOT NULL,
	`storefrontId` int NOT NULL,
	`mode` enum('REVENUE_SHARE','TOKENS') NOT NULL DEFAULT 'REVENUE_SHARE',
	`creditBalanceKes` int NOT NULL DEFAULT 0,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `sellerBillingAccounts_id` PRIMARY KEY(`id`),
	CONSTRAINT `sellerBillingAccounts_storefrontId_unique` UNIQUE(`storefrontId`)
);
--> statement-breakpoint
CREATE TABLE `settlementLines` (
	`id` int AUTO_INCREMENT NOT NULL,
	`settlementId` int NOT NULL,
	`orderPublicId` varchar(48),
	`kind` enum('COMMISSION','TOKEN_USAGE','TOKEN_TOPUP','ADJUSTMENT') NOT NULL,
	`amountKes` int NOT NULL,
	`ledgerPublicId` varchar(48),
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `settlementLines_id` PRIMARY KEY(`id`),
	CONSTRAINT `settlement_lines_settlement_order_kind_unique` UNIQUE(`settlementId`,`orderPublicId`,`kind`)
);
--> statement-breakpoint
CREATE TABLE `settlements` (
	`id` int AUTO_INCREMENT NOT NULL,
	`publicId` varchar(48) NOT NULL,
	`storefrontId` int NOT NULL,
	`periodStart` varchar(10) NOT NULL,
	`periodEnd` varchar(10) NOT NULL,
	`status` enum('ISSUED','PAID','VOID') NOT NULL DEFAULT 'ISSUED',
	`commissionKes` int NOT NULL DEFAULT 0,
	`tokenUsageKes` int NOT NULL DEFAULT 0,
	`tokenCreditKes` int NOT NULL DEFAULT 0,
	`amountDueKes` int NOT NULL,
	`orderCount` int NOT NULL DEFAULT 0,
	`issuedAt` timestamp NOT NULL DEFAULT (now()),
	`paidAt` timestamp,
	`paidByUserId` int,
	CONSTRAINT `settlements_id` PRIMARY KEY(`id`),
	CONSTRAINT `settlements_publicId_unique` UNIQUE(`publicId`),
	CONSTRAINT `settlements_storefront_period_unique` UNIQUE(`storefrontId`,`periodStart`)
);
