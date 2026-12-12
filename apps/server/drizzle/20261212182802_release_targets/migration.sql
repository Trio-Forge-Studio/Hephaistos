ALTER TABLE `publications` ADD `target` text DEFAULT 'staging' NOT NULL;--> statement-breakpoint
ALTER TABLE `publications` ADD `stagedId` text;--> statement-breakpoint
ALTER TABLE `publications` ADD `artifactSha256` text;