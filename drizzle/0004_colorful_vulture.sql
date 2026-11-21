ALTER TABLE `catalogueProducts` ADD `ownerStorefrontId` int;--> statement-breakpoint
ALTER TABLE `catalogueProducts` ADD CONSTRAINT `catalogue_products_owner_name_unique` UNIQUE(`ownerStorefrontId`,`name`);--> statement-breakpoint
ALTER TABLE `sellerOffers` ADD CONSTRAINT `seller_offers_storefront_product_unique` UNIQUE(`storefrontId`,`productId`);