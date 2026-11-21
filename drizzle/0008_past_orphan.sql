CREATE TABLE `backgroundJobs` (
	`id` int AUTO_INCREMENT NOT NULL,
	`kind` enum('PAYMENT_RECONCILIATION','FULFILLMENT','NOTIFICATION','ORDER_REVIEW') NOT NULL,
	`status` enum('QUEUED','RUNNING','SUCCEEDED','FAILED','MANUAL_REVIEW') NOT NULL DEFAULT 'QUEUED',
	`dedupeKey` varchar(160) NOT NULL,
	`payload` text NOT NULL,
	`attempts` int NOT NULL DEFAULT 0,
	`maxAttempts` int NOT NULL DEFAULT 3,
	`availableAt` timestamp NOT NULL DEFAULT (now()),
	`lockedAt` timestamp,
	`lockToken` varchar(64),
	`lastErrorCode` varchar(64),
	`lastErrorMessage` text,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `backgroundJobs_id` PRIMARY KEY(`id`),
	CONSTRAINT `background_jobs_kind_dedupe_unique` UNIQUE(`kind`,`dedupeKey`)
);
