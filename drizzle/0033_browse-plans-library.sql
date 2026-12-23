ALTER TABLE `adminOffers` ADD `category` varchar(64);--> statement-breakpoint
ALTER TABLE `sellerSettings` ADD `globalExecuteSim` enum('PLAN','SIM1','SIM2') DEFAULT 'PLAN' NOT NULL;--> statement-breakpoint
ALTER TABLE `sellerSettings` ADD `globalMessageSim` enum('PLAN','SIM1','SIM2') DEFAULT 'PLAN' NOT NULL;--> statement-breakpoint
ALTER TABLE `sellerSettings` ADD `globalAutoRetry` enum('PLAN','ON','OFF') DEFAULT 'PLAN' NOT NULL;--> statement-breakpoint
ALTER TABLE `sellerSettings` ADD `globalPoints` enum('PLAN','ON','OFF') DEFAULT 'PLAN' NOT NULL;