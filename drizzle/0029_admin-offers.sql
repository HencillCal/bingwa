CREATE TABLE `adminOffers` (
	`id` int AUTO_INCREMENT NOT NULL,
	`externalKey` varchar(64) NOT NULL,
	`name` varchar(160) NOT NULL,
	`type` enum('data','minutes','sms') NOT NULL DEFAULT 'data',
	`priceKes` int NOT NULL,
	`safPriceKes` int,
	`ussdCode` varchar(128) NOT NULL,
	`isTunukiwa` boolean NOT NULL DEFAULT false,
	`published` boolean NOT NULL DEFAULT false,
	`sortOrder` int NOT NULL DEFAULT 0,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `adminOffers_id` PRIMARY KEY(`id`),
	CONSTRAINT `adminOffers_externalKey_unique` UNIQUE(`externalKey`)
);
