CREATE TABLE `projects` (
	`id` text PRIMARY KEY,
	`name` text NOT NULL,
	`folder` text NOT NULL UNIQUE,
	`createdAt` text NOT NULL
);
