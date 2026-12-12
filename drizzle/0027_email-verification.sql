ALTER TABLE `accountVerificationCodes` MODIFY COLUMN `purpose` enum('device_security','email_signup') NOT NULL DEFAULT 'device_security';--> statement-breakpoint
ALTER TABLE `users` ADD `emailVerifiedAt` timestamp;--> statement-breakpoint
UPDATE `users` SET `emailVerifiedAt` = NOW() WHERE `emailVerifiedAt` IS NULL;
