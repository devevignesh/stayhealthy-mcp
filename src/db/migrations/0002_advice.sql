CREATE TABLE `document_groups` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`source_id` integer NOT NULL,
	`external_id` text NOT NULL,
	`title` text,
	`author` text,
	`url` text,
	`published_at` text,
	`attribution` text NOT NULL,
	`hidden` integer DEFAULT false NOT NULL,
	`topic_rules` integer DEFAULT 0 NOT NULL,
	FOREIGN KEY (`source_id`) REFERENCES `sources`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `document_groups_source_item` ON `document_groups` (`source_id`,`external_id`);--> statement-breakpoint
CREATE TABLE `document_labels` (
	`group_id` integer NOT NULL,
	`topic` text NOT NULL,
	PRIMARY KEY(`group_id`, `topic`),
	FOREIGN KEY (`group_id`) REFERENCES `document_groups`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `documents` (
	`group_id` integer NOT NULL,
	`position` integer NOT NULL,
	`external_id` text,
	`text` text NOT NULL,
	`fetched_at` text NOT NULL,
	PRIMARY KEY(`group_id`, `position`),
	FOREIGN KEY (`group_id`) REFERENCES `document_groups`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `source_access_events` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`source_id` integer NOT NULL,
	`action` text NOT NULL,
	`text_version` text NOT NULL,
	`recorded_at` text NOT NULL,
	FOREIGN KEY (`source_id`) REFERENCES `sources`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `sources` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text NOT NULL,
	`type` text NOT NULL,
	`author` text,
	`url` text,
	`location` text NOT NULL,
	`enabled` integer DEFAULT true NOT NULL,
	`added_at` text NOT NULL,
	`synced_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `sources_name_unique` ON `sources` (`name`);--> statement-breakpoint
CREATE VIRTUAL TABLE `documents_fts` USING fts5(`title`, `text`, tokenize = 'porter unicode61');
--> statement-breakpoint
INSERT INTO `documents_fts` (`documents_fts`, `rank`) VALUES ('secure-delete', 1);
