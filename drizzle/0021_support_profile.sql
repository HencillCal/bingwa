ALTER TABLE `storefronts` ADD COLUMN `automationPaused` boolean DEFAULT false NOT NULL;
--> statement-breakpoint
ALTER TABLE `storefronts` ADD COLUMN `automationPausedAt` timestamp;
