CREATE TABLE `externalLinks` (
	`id` text PRIMARY KEY NOT NULL,
	`provider` text NOT NULL,
	`externalType` text NOT NULL,
	`externalId` text NOT NULL,
	`externalUrl` text NOT NULL,
	`externalState` text NOT NULL,
	`entityType` text NOT NULL,
	`entityId` text NOT NULL,
	`syncedSnapshot` text NOT NULL,
	`lastSyncedAt` text NOT NULL,
	FOREIGN KEY (`entityId`) REFERENCES `tasks`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `externalLinks_entityId_idx` ON `externalLinks` (`entityId`);--> statement-breakpoint
CREATE UNIQUE INDEX `externalLinks_provider_externalType_externalId_unq` ON `externalLinks` (`provider`,`externalType`,`externalId`);