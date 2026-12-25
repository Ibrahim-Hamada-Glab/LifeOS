CREATE TABLE `chatMessages` (
	`id` text PRIMARY KEY NOT NULL,
	`sessionId` text NOT NULL,
	`role` text NOT NULL,
	`content` text DEFAULT '' NOT NULL,
	`toolCallsJson` text,
	`createdAt` text NOT NULL,
	FOREIGN KEY (`sessionId`) REFERENCES `chatSessions`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `chatMessages_sessionId_idx` ON `chatMessages` (`sessionId`,`createdAt`);--> statement-breakpoint
CREATE TABLE `chatSessions` (
	`id` text PRIMARY KEY NOT NULL,
	`title` text NOT NULL,
	`createdAt` text NOT NULL,
	`updatedAt` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `habitLogs` (
	`id` text PRIMARY KEY NOT NULL,
	`habitId` text NOT NULL,
	`date` text NOT NULL,
	`completed` integer DEFAULT true NOT NULL,
	FOREIGN KEY (`habitId`) REFERENCES `habits`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `habitLogs_date_idx` ON `habitLogs` (`date`);--> statement-breakpoint
CREATE UNIQUE INDEX `habitLogs_habitId_date_unq` ON `habitLogs` (`habitId`,`date`);--> statement-breakpoint
CREATE TABLE `habits` (
	`id` text PRIMARY KEY NOT NULL,
	`title` text NOT NULL,
	`icon` text,
	`color` text DEFAULT '#6366F1' NOT NULL,
	`createdAt` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `journalEntries` (
	`id` text PRIMARY KEY NOT NULL,
	`date` text NOT NULL,
	`content` text DEFAULT '' NOT NULL,
	`mood` text,
	`updatedAt` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `journalEntries_date_unique` ON `journalEntries` (`date`);--> statement-breakpoint
CREATE TABLE `pages` (
	`id` text PRIMARY KEY NOT NULL,
	`parentId` text,
	`title` text NOT NULL,
	`icon` text,
	`content` text DEFAULT '' NOT NULL,
	`tagsJson` text DEFAULT '[]' NOT NULL,
	`projectId` text,
	`isFavorite` integer DEFAULT false NOT NULL,
	`createdAt` text NOT NULL,
	`updatedAt` text NOT NULL,
	FOREIGN KEY (`parentId`) REFERENCES `pages`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`projectId`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `pages_parentId_idx` ON `pages` (`parentId`);--> statement-breakpoint
CREATE INDEX `pages_projectId_idx` ON `pages` (`projectId`);--> statement-breakpoint
CREATE TABLE `projects` (
	`id` text PRIMARY KEY NOT NULL,
	`title` text NOT NULL,
	`description` text DEFAULT '' NOT NULL,
	`color` text DEFAULT '#6366F1' NOT NULL,
	`status` text DEFAULT 'active' NOT NULL,
	`targetDate` text,
	`createdAt` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `settings` (
	`key` text PRIMARY KEY NOT NULL,
	`value` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `tags` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`color` text DEFAULT '#6366F1' NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `tags_name_unique` ON `tags` (`name`);--> statement-breakpoint
CREATE TABLE `tasks` (
	`id` text PRIMARY KEY NOT NULL,
	`title` text NOT NULL,
	`description` text DEFAULT '' NOT NULL,
	`status` text DEFAULT 'todo' NOT NULL,
	`priority` text DEFAULT 'medium' NOT NULL,
	`dueDate` text,
	`tagsJson` text DEFAULT '[]' NOT NULL,
	`projectId` text,
	`order` integer DEFAULT 0 NOT NULL,
	`createdAt` text NOT NULL,
	`updatedAt` text NOT NULL,
	FOREIGN KEY (`projectId`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `tasks_projectId_idx` ON `tasks` (`projectId`);--> statement-breakpoint
CREATE INDEX `tasks_dueDate_idx` ON `tasks` (`dueDate`);