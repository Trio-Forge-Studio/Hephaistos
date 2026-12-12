CREATE TABLE `publications` (
	`id` text PRIMARY KEY,
	`projectId` text NOT NULL,
	`threadId` text NOT NULL,
	`commit` text NOT NULL,
	`universeId` text NOT NULL,
	`placeId` text NOT NULL,
	`acceptedBy` text NOT NULL,
	`acceptedAt` text NOT NULL,
	`version` integer NOT NULL,
	CONSTRAINT `fk_publications_projectId_projects_id_fk` FOREIGN KEY (`projectId`) REFERENCES `projects`(`id`),
	CONSTRAINT `fk_publications_threadId_threads_id_fk` FOREIGN KEY (`threadId`) REFERENCES `threads`(`id`)
);
