ALTER TABLE `orders` ADD `idempotencyKey` varchar(96);--> statement-breakpoint
ALTER TABLE `orders` ADD `fulfillmentStatus` enum('NOT_STARTED','QUEUED','PROCESSING','SUBMITTED','SUCCESS','FAILED','UNKNOWN','MANUAL_REVIEW') DEFAULT 'NOT_STARTED' NOT NULL;--> statement-breakpoint
ALTER TABLE `orders` ADD CONSTRAINT `orders_idempotencyKey_unique` UNIQUE(`idempotencyKey`);