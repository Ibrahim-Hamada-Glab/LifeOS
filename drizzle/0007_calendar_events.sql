CREATE TABLE `calendarEvents` (
	`id` text PRIMARY KEY NOT NULL,
	`provider` text NOT NULL,
	`externalId` text NOT NULL,
	`title` text NOT NULL,
	`startsAt` text NOT NULL,
	`endsAt` text NOT NULL,
	`isAllDay` integer DEFAULT false NOT NULL,
	`location` text,
	`joinUrl` text,
	`organizer` text,
	`linkedPageId` text,
	`syncedAt` text NOT NULL,
	FOREIGN KEY (`linkedPageId`) REFERENCES `pages`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `calendarEvents_startsAt_idx` ON `calendarEvents` (`startsAt`);--> statement-breakpoint
CREATE INDEX `calendarEvents_linkedPageId_idx` ON `calendarEvents` (`linkedPageId`);--> statement-breakpoint
CREATE UNIQUE INDEX `calendarEvents_provider_externalId_unq` ON `calendarEvents` (`provider`,`externalId`);