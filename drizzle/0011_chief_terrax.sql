CREATE TABLE `storefrontCards` (
	`id` int AUTO_INCREMENT NOT NULL,
	`storefrontId` int NOT NULL,
	`category` varchar(64) NOT NULL,
	`title` varchar(160) NOT NULL,
	`description` text,
	`active` boolean NOT NULL DEFAULT true,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `storefrontCards_id` PRIMARY KEY(`id`),
	CONSTRAINT `storefront_cards_storefront_category_unique` UNIQUE(`storefrontId`,`category`)
);
