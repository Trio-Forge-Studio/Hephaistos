ALTER TABLE `threads` ADD `parentThreadId` text REFERENCES threads(id);--> statement-breakpoint
ALTER TABLE `turns` ADD `senderThreadId` text REFERENCES threads(id);--> statement-breakpoint
ALTER TABLE `turns` ADD `options` text;