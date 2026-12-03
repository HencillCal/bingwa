ALTER TABLE `sellerOffers` ADD `externalKey` varchar(64);--> statement-breakpoint
ALTER TABLE `sellerOffers` ADD `isTunukiwa` boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `sellerOffers` ADD `alternativeOfferId` int;--> statement-breakpoint
ALTER TABLE `sellerOffers` ADD `confirmationSmsEnabled` boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `sellerOffers` ADD `confirmationSmsTemplate` varchar(255);--> statement-breakpoint
ALTER TABLE `sellerOffers` ADD `confirmationSmsSimSlot` enum('SIM1','SIM2');--> statement-breakpoint
ALTER TABLE `sellerOffers` ADD CONSTRAINT `sellerOffers_alternativeOfferId_sellerOffers_id_fk` FOREIGN KEY (`alternativeOfferId`) REFERENCES `sellerOffers` (`id`) ON DELETE SET NULL ON UPDATE NO ACTION;--> statement-breakpoint
ALTER TABLE `sellerOffers` ADD CONSTRAINT `seller_offers_storefront_external_key_unique` UNIQUE(`storefrontId`,`externalKey`);--> statement-breakpoint
CREATE TABLE `offerSchedules` (
	`id` int AUTO_INCREMENT NOT NULL,
	`sellerOfferId` int NOT NULL,
	`startTime` varchar(5) NOT NULL,
	`endTime` varchar(5) NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `offerSchedules_id` PRIMARY KEY(`id`),
	CONSTRAINT `offerSchedules_sellerOfferId_sellerOffers_id_fk` FOREIGN KEY (`sellerOfferId`) REFERENCES `sellerOffers` (`id`) ON DELETE CASCADE ON UPDATE NO ACTION
);
--> statement-breakpoint
CREATE TABLE `offerSignatures` (
	`id` int AUTO_INCREMENT NOT NULL,
	`sellerOfferId` int NOT NULL,
	`ussd` varchar(64) DEFAULT '' NOT NULL,
	`sim` int DEFAULT 1 NOT NULL,
	`approved` boolean DEFAULT false NOT NULL,
	`verificationEnabled` boolean DEFAULT false NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `offerSignatures_id` PRIMARY KEY(`id`),
	CONSTRAINT `offer_signatures_seller_offer_unique` UNIQUE(`sellerOfferId`),
	CONSTRAINT `offerSignatures_sellerOfferId_sellerOffers_id_fk` FOREIGN KEY (`sellerOfferId`) REFERENCES `sellerOffers` (`id`) ON DELETE CASCADE ON UPDATE NO ACTION
);
--> statement-breakpoint
CREATE TABLE `signatureSteps` (
	`id` int AUTO_INCREMENT NOT NULL,
	`signatureId` int NOT NULL,
	`stepIndex` int NOT NULL,
	`selectedOption` varchar(64) DEFAULT '' NOT NULL,
	`expectedLabel` varchar(160) DEFAULT '' NOT NULL,
	`fullScreenText` text DEFAULT '' NOT NULL,
	CONSTRAINT `signatureSteps_id` PRIMARY KEY(`id`),
	CONSTRAINT `signatureSteps_signatureId_offerSignatures_id_fk` FOREIGN KEY (`signatureId`) REFERENCES `offerSignatures` (`id`) ON DELETE CASCADE ON UPDATE NO ACTION
);
