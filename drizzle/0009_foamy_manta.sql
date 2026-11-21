CREATE TABLE `ledgerEntries` (
	`id` int AUTO_INCREMENT NOT NULL,
	`postingId` int NOT NULL,
	`accountCode` varchar(96) NOT NULL,
	`direction` enum('DEBIT','CREDIT') NOT NULL,
	`amountKes` int NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `ledgerEntries_id` PRIMARY KEY(`id`),
	CONSTRAINT `ledger_entries_posting_account_direction_unique` UNIQUE(`postingId`,`accountCode`,`direction`)
);
--> statement-breakpoint
CREATE TABLE `ledgerPostings` (
	`id` int AUTO_INCREMENT NOT NULL,
	`publicId` varchar(48) NOT NULL,
	`idempotencyKey` varchar(160) NOT NULL,
	`storefrontId` int,
	`sourceType` varchar(64) NOT NULL,
	`sourceReference` varchar(128) NOT NULL,
	`currency` varchar(3) NOT NULL DEFAULT 'KES',
	`memo` varchar(255),
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `ledgerPostings_id` PRIMARY KEY(`id`),
	CONSTRAINT `ledgerPostings_publicId_unique` UNIQUE(`publicId`),
	CONSTRAINT `ledgerPostings_idempotencyKey_unique` UNIQUE(`idempotencyKey`),
	CONSTRAINT `ledger_postings_source_unique` UNIQUE(`sourceType`,`sourceReference`)
);
