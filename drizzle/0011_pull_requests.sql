CREATE TABLE `pullRequests` (
	`id` text PRIMARY KEY NOT NULL,
	`externalId` text NOT NULL,
	`number` integer NOT NULL,
	`title` text NOT NULL,
	`repository` text NOT NULL,
	`author` text NOT NULL,
	`url` text NOT NULL,
	`createdAt` text NOT NULL,
	`syncedAt` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `pullRequests_createdAt_idx` ON `pullRequests` (`createdAt`);--> statement-breakpoint
CREATE UNIQUE INDEX `pullRequests_externalId_unq` ON `pullRequests` (`externalId`);