CREATE INDEX `publications_thread_accepted` ON `publications` (`threadId`,`acceptedAt`);--> statement-breakpoint
CREATE INDEX `publications_project_accepted` ON `publications` (`projectId`,`acceptedAt`);--> statement-breakpoint
CREATE INDEX `threads_project_created` ON `threads` (`projectId`,`createdAt`);--> statement-breakpoint
CREATE INDEX `turns_thread_created` ON `turns` (`threadId`,`createdAt`);