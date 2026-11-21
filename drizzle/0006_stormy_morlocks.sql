ALTER TABLE `paymentTransactions` ADD `providerReference` varchar(64);--> statement-breakpoint
ALTER TABLE `paymentTransactions` ADD `callbackReceivedAt` timestamp;--> statement-breakpoint
ALTER TABLE `paymentTransactions` ADD CONSTRAINT `payment_transactions_checkout_request_unique` UNIQUE(`checkoutRequestId`);--> statement-breakpoint
ALTER TABLE `paymentTransactions` ADD CONSTRAINT `payment_transactions_provider_reference_unique` UNIQUE(`providerReference`);