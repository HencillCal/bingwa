ALTER TABLE `sellerAutoSms` MODIFY COLUMN `kind` enum('WELCOME','CONFIRMATION','CHECKING') NOT NULL;--> statement-breakpoint
ALTER TABLE `orders` ADD `manualDeliveredByUserId` int;--> statement-breakpoint
ALTER TABLE `orders` ADD `manualDeliveredAt` timestamp;