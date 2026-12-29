-- One nullable reference per linkable table, so that SQLite deletes a link together with its task, note or inbox item.
CREATE TABLE `__new_externalLinks` (
	`id` text PRIMARY KEY NOT NULL,
	`provider` text NOT NULL,
	`externalType` text NOT NULL,
	`externalId` text NOT NULL,
	`externalUrl` text,
	`externalState` text NOT NULL,
	`taskId` text,
	`inboxItemId` text,
	`pageId` text,
	`syncedSnapshot` text,
	`lastSyncedAt` text NOT NULL,
	FOREIGN KEY (`taskId`) REFERENCES `tasks`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`inboxItemId`) REFERENCES `inboxItems`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`pageId`) REFERENCES `pages`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "externalLinks_one_target_chk" CHECK((`taskId` IS NOT NULL) + (`inboxItemId` IS NOT NULL) + (`pageId` IS NOT NULL) = 1)
);
--> statement-breakpoint
INSERT INTO `__new_externalLinks` (`id`, `provider`, `externalType`, `externalId`, `externalUrl`, `externalState`, `taskId`, `syncedSnapshot`, `lastSyncedAt`)
SELECT `id`, `provider`, `externalType`, `externalId`, `externalUrl`, `externalState`, `entityId`, `syncedSnapshot`, `lastSyncedAt` FROM `externalLinks`;
--> statement-breakpoint
DROP TABLE `externalLinks`;--> statement-breakpoint
ALTER TABLE `__new_externalLinks` RENAME TO `externalLinks`;--> statement-breakpoint
CREATE INDEX `externalLinks_taskId_idx` ON `externalLinks` (`taskId`);--> statement-breakpoint
CREATE INDEX `externalLinks_inboxItemId_idx` ON `externalLinks` (`inboxItemId`);--> statement-breakpoint
CREATE INDEX `externalLinks_pageId_idx` ON `externalLinks` (`pageId`);--> statement-breakpoint
CREATE UNIQUE INDEX `externalLinks_provider_externalType_externalId_unq` ON `externalLinks` (`provider`,`externalType`,`externalId`);
