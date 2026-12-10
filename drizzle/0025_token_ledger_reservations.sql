-- Phase 28 — Token Wallet 2.0 foundation (Bingwa 2.0, Phase 1).
-- Immutable token ledger, atomic token reservations and raw STK
-- callback retention. Written by hand: the Drizzle journal still ends
-- at 0015 (migrations 0016–0024 were applied to live TiDB by raw SQL),
-- so `drizzle-kit generate` cannot be trusted until the journal is
-- reconciled (see docs/phases/PHASE-28-TOKEN-LEDGER.md). This file
-- follows the exact style of migrations 0016–0024 and is applied by
-- raw SQL after that reconciliation. Deploy pre-check: confirm no two
-- PAID ussdPurchases share a non-null receipt, or the receipt unique
-- index below fails (see the phase doc for the query).
CREATE TABLE `tokenLedgerEntries` (
	`id` int AUTO_INCREMENT NOT NULL,
	`storefrontId` int NOT NULL,
	`kind` enum('CREDIT','DEBIT','RESERVE','RELEASE','SETTLEMENT','ADJUSTMENT') NOT NULL,
	`tokens` int NOT NULL,
	`balanceAfter` int NOT NULL,
	`reservedAfter` int NOT NULL,
	`referenceType` varchar(32) NOT NULL,
	`referenceId` varchar(128) NOT NULL,
	`actorUserId` int,
	`reason` varchar(255),
	`idempotencyKey` varchar(128) NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `tokenLedgerEntries_id` PRIMARY KEY(`id`),
	CONSTRAINT `tokenLedgerEntries_idempotencyKey_unique` UNIQUE(`idempotencyKey`)
);
--> statement-breakpoint
CREATE TABLE `tokenReservations` (
	`id` int AUTO_INCREMENT NOT NULL,
	`storefrontId` int NOT NULL,
	`attemptKey` varchar(128) NOT NULL,
	`tokens` int DEFAULT 1 NOT NULL,
	`status` enum('HELD','SETTLED','RELEASED') DEFAULT 'HELD' NOT NULL,
	`expiresAt` timestamp NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `tokenReservations_id` PRIMARY KEY(`id`),
	CONSTRAINT `tokenReservations_attemptKey_unique` UNIQUE(`attemptKey`)
);
--> statement-breakpoint
CREATE TABLE `stkCallbacks` (
	`id` int AUTO_INCREMENT NOT NULL,
	`checkoutRequestId` varchar(64),
	`merchantRequestId` varchar(64),
	`rawPayload` text NOT NULL,
	`receivedAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `stkCallbacks_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE INDEX `stkCallbacks_checkoutRequestId_idx` ON `stkCallbacks` (`checkoutRequestId`);
--> statement-breakpoint
ALTER TABLE `ussdPurchases` ADD COLUMN `idempotencyKey` varchar(64) NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX `ussdPurchases_storefrontId_idempotencyKey_unique` ON `ussdPurchases` (`storefrontId`, `idempotencyKey`);
--> statement-breakpoint
CREATE UNIQUE INDEX `ussdPurchases_receipt_unique` ON `ussdPurchases` (`receipt`);
