CREATE TABLE `entitlement` (
	`id` text PRIMARY KEY,
	`createdAt` integer NOT NULL,
	`updatedAt` integer NOT NULL,
	`userId` text NOT NULL,
	`product` text NOT NULL,
	`status` text NOT NULL,
	`checkoutSessionId` text UNIQUE,
	`paymentIntentId` text UNIQUE,
	CONSTRAINT `fk_entitlement_userId_user_id_fk` FOREIGN KEY (`userId`) REFERENCES `user`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `stripeEvent` (
	`id` text PRIMARY KEY,
	`type` text NOT NULL,
	`createdAt` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `entitlement_user` ON `entitlement` (`userId`,`status`);