ALTER TABLE `turns` ADD `restart` text;--> statement-breakpoint
ALTER TABLE `turns` ADD `restartOf` text REFERENCES turns(id);--> statement-breakpoint
CREATE UNIQUE INDEX `turns_restart_source` ON `turns` (`restartOf`) WHERE ("turns"."restartOf" is not null);--> statement-breakpoint
CREATE UNIQUE INDEX `turns_pending_restart` ON `turns` (`threadId`) WHERE ("turns"."restart" is not null);