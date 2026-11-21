CREATE TABLE `sellerApplications` (
	`id` int AUTO_INCREMENT NOT NULL,
	`userId` int NOT NULL,
	`storeName` varchar(160) NOT NULL,
	`requestedSlug` varchar(96) NOT NULL,
	`supportPhone` varchar(32) NOT NULL,
	`notes` text,
	`status` enum('pending','approved','rejected','suspended') NOT NULL DEFAULT 'pending',
	`reviewedByUserId` int,
	`reviewedAt` timestamp,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `sellerApplications_id` PRIMARY KEY(`id`),
	CONSTRAINT `seller_applications_user_pending_unique` UNIQUE(`userId`,`status`)
);
--> statement-breakpoint
CREATE TABLE `sellerMemberships` (
	`id` int AUTO_INCREMENT NOT NULL,
	`userId` int NOT NULL,
	`storefrontId` int NOT NULL,
	`membershipRole` enum('owner','manager','editor') NOT NULL DEFAULT 'owner',
	`status` enum('active','suspended') NOT NULL DEFAULT 'active',
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `sellerMemberships_id` PRIMARY KEY(`id`),
	CONSTRAINT `seller_memberships_user_storefront_unique` UNIQUE(`userId`,`storefrontId`)
);
