CREATE TABLE `fulfillmentAttempts` (
	`id` int AUTO_INCREMENT NOT NULL,
	`orderId` int NOT NULL,
	`storefrontId` int NOT NULL,
	`attemptKey` varchar(128) NOT NULL,
	`provider` varchar(64) NOT NULL,
	`status` enum('ACCEPTED','DELIVERED','FAILED','PENDING','UNKNOWN','MANUAL_REVIEW') NOT NULL DEFAULT 'PENDING',
	`providerReference` varchar(128),
	`supplierReference` varchar(128),
	`errorCode` varchar(64),
	`errorMessage` text,
	`retryCount` int NOT NULL DEFAULT 0,
	`lastCheckedAt` timestamp,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `fulfillmentAttempts_id` PRIMARY KEY(`id`),
	CONSTRAINT `fulfillment_attempts_order_attempt_unique` UNIQUE(`orderId`,`attemptKey`),
	CONSTRAINT `fulfillment_attempts_provider_reference_unique` UNIQUE(`providerReference`)
);
