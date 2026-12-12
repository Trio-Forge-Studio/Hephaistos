CREATE TABLE `project_artwork` (
	`projectId` text PRIMARY KEY,
	`kind` text NOT NULL,
	`image` text,
	CONSTRAINT `fk_project_artwork_projectId_projects_id_fk` FOREIGN KEY (`projectId`) REFERENCES `projects`(`id`) ON DELETE CASCADE
);
