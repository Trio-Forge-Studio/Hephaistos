ALTER TABLE `projects` ADD `icon` text DEFAULT '{"kind":"automatic"}' NOT NULL;--> statement-breakpoint
ALTER TABLE `projects` ADD `defaultModel` text;--> statement-breakpoint
ALTER TABLE `threads` ADD `defaultModel` text;