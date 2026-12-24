CREATE TABLE `daily_data` (
	`metric` text NOT NULL,
	`date` text NOT NULL,
	`status` text NOT NULL,
	`value` text,
	`complete` integer NOT NULL,
	`fetched_at` text NOT NULL,
	PRIMARY KEY(`metric`, `date`)
);
