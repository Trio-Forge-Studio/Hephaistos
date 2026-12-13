UPDATE `threads` SET `preset` = json_set(`preset`, '$.mode', 'ask') WHERE json_extract(`preset`, '$.mode') = 'review';--> statement-breakpoint
UPDATE `turns` SET `options` = json_set(`options`, '$.mode', 'ask') WHERE json_extract(`options`, '$.mode') = 'review';
