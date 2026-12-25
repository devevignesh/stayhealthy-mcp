CREATE TABLE `goal_advice` (
	`goal_id` integer PRIMARY KEY NOT NULL,
	`advice_id` integer NOT NULL,
	`source` text NOT NULL,
	`target_quote` text NOT NULL,
	`age_min` integer,
	`age_max` integer,
	`age_quote` text,
	`fingerprint` text NOT NULL,
	FOREIGN KEY (`goal_id`) REFERENCES `goals`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`advice_id`) REFERENCES `document_groups`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `goal_advice_item` ON `goal_advice` (`advice_id`);--> statement-breakpoint
CREATE TABLE `goals` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`status` text NOT NULL,
	`advice_target` integer NOT NULL,
	`baseline_steps` integer NOT NULL,
	`baseline_days` integer NOT NULL,
	`weekly_targets` text NOT NULL,
	`warnings` text NOT NULL,
	`proposed_at` text NOT NULL,
	`start_date` text,
	`end_date` text,
	`cancelled_on` text
);
--> statement-breakpoint
CREATE UNIQUE INDEX `goals_one_active` ON `goals` (`status`) WHERE "goals"."status" = 'active';--> statement-breakpoint
CREATE TABLE `profile` (
	`id` integer PRIMARY KEY NOT NULL,
	`birth_year` integer NOT NULL,
	`sex` text,
	`needs_clinician_advice` integer,
	`updated_at` text NOT NULL
);
