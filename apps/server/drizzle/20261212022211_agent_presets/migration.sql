CREATE TABLE `presets` (
	`projectId` text NOT NULL,
	`name` text NOT NULL,
	`settings` text NOT NULL,
	CONSTRAINT `presets_pk` PRIMARY KEY(`projectId`, `name`),
	CONSTRAINT `fk_presets_projectId_projects_id_fk` FOREIGN KEY (`projectId`) REFERENCES `projects`(`id`)
);
--> statement-breakpoint
ALTER TABLE `threads` ADD `preset` text;