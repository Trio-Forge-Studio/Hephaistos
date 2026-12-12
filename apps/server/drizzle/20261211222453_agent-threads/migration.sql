CREATE TABLE `threads` (
	`id` text PRIMARY KEY,
	`projectId` text NOT NULL,
	`title` text NOT NULL,
	`folder` text NOT NULL UNIQUE,
	`branch` text NOT NULL,
	`baseCommit` text NOT NULL,
	`createdAt` text NOT NULL,
	CONSTRAINT `fk_threads_projectId_projects_id_fk` FOREIGN KEY (`projectId`) REFERENCES `projects`(`id`)
);
--> statement-breakpoint
CREATE TABLE `turns` (
	`id` text PRIMARY KEY,
	`threadId` text NOT NULL,
	`prompt` text NOT NULL,
	`createdAt` text NOT NULL,
	`sessionId` text,
	`result` text,
	CONSTRAINT `fk_turns_threadId_threads_id_fk` FOREIGN KEY (`threadId`) REFERENCES `threads`(`id`)
);
