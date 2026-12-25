CREATE TABLE `focusSessions` (
	`id` text PRIMARY KEY NOT NULL,
	`tenantId` text DEFAULT 'owner' NOT NULL,
	`taskId` text,
	`durationMinutes` integer NOT NULL,
	`mode` text DEFAULT 'focus' NOT NULL,
	`startedAt` text NOT NULL,
	`completedAt` text NOT NULL,
	FOREIGN KEY (`tenantId`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`taskId`) REFERENCES `tasks`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `focusSessions_tenantId_completedAt_idx` ON `focusSessions` (`tenantId`,`completedAt`);--> statement-breakpoint
CREATE INDEX `focusSessions_taskId_idx` ON `focusSessions` (`taskId`);--> statement-breakpoint
CREATE TABLE `inboxItems` (
	`id` text PRIMARY KEY NOT NULL,
	`tenantId` text DEFAULT 'owner' NOT NULL,
	`content` text NOT NULL,
	`source` text DEFAULT 'text' NOT NULL,
	`processed` integer DEFAULT false NOT NULL,
	`createdAt` text NOT NULL,
	FOREIGN KEY (`tenantId`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `inboxItems_tenantId_processed_createdAt_idx` ON `inboxItems` (`tenantId`,`processed`,`createdAt`);--> statement-breakpoint
ALTER TABLE `tasks` ADD `recurrenceRule` text DEFAULT 'none' NOT NULL;--> statement-breakpoint
ALTER TABLE `tasks` ADD `recurrenceInterval` integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE `tasks` ADD `totalFocusMinutes` integer DEFAULT 0 NOT NULL;