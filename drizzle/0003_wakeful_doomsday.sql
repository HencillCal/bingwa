ALTER TABLE `sellerApplications` DROP INDEX `seller_applications_user_pending_unique`;--> statement-breakpoint
ALTER TABLE `sellerApplications` ADD CONSTRAINT `seller_applications_user_unique` UNIQUE(`userId`);--> statement-breakpoint
ALTER TABLE `sellerApplications` ADD CONSTRAINT `seller_applications_slug_unique` UNIQUE(`requestedSlug`);