CREATE TABLE `tenants` (
	`id` text PRIMARY KEY NOT NULL,
	`ipHash` text,
	`createdAt` text NOT NULL,
	`lastSeenAt` text NOT NULL,
	`closedAt` text
);
--> statement-breakpoint
INSERT INTO `tenants` (`id`, `createdAt`, `lastSeenAt`) VALUES ('owner', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));--> statement-breakpoint
CREATE INDEX `tenants_ipHash_idx` ON `tenants` (`ipHash`);--> statement-breakpoint
DROP INDEX `habitLogs_date_idx`;--> statement-breakpoint
ALTER TABLE `habitLogs` ADD `tenantId` text DEFAULT 'owner' NOT NULL REFERENCES tenants(id) ON DELETE cascade;--> statement-breakpoint
CREATE INDEX `habitLogs_tenantId_date_idx` ON `habitLogs` (`tenantId`,`date`);--> statement-breakpoint
DROP INDEX `journalEntries_date_unique`;--> statement-breakpoint
ALTER TABLE `journalEntries` ADD `tenantId` text DEFAULT 'owner' NOT NULL REFERENCES tenants(id) ON DELETE cascade;--> statement-breakpoint
CREATE UNIQUE INDEX `journalEntries_tenantId_date_unq` ON `journalEntries` (`tenantId`,`date`);--> statement-breakpoint
DROP INDEX `pages_isFavorite_updatedAt_idx`;--> statement-breakpoint
ALTER TABLE `pages` ADD `tenantId` text DEFAULT 'owner' NOT NULL REFERENCES tenants(id) ON DELETE cascade;--> statement-breakpoint
CREATE INDEX `pages_tenantId_isFavorite_updatedAt_idx` ON `pages` (`tenantId`,`isFavorite`,`updatedAt`);--> statement-breakpoint
DROP INDEX `tags_name_unique`;--> statement-breakpoint
ALTER TABLE `tags` ADD `tenantId` text DEFAULT 'owner' NOT NULL REFERENCES tenants(id) ON DELETE cascade;--> statement-breakpoint
CREATE UNIQUE INDEX `tags_tenantId_name_unq` ON `tags` (`tenantId`,`name`);--> statement-breakpoint
DROP INDEX `tasks_dueDate_idx`;--> statement-breakpoint
DROP INDEX `tasks_order_createdAt_idx`;--> statement-breakpoint
ALTER TABLE `tasks` ADD `tenantId` text DEFAULT 'owner' NOT NULL REFERENCES tenants(id) ON DELETE cascade;--> statement-breakpoint
CREATE INDEX `tasks_tenantId_dueDate_idx` ON `tasks` (`tenantId`,`dueDate`);--> statement-breakpoint
CREATE INDEX `tasks_tenantId_order_createdAt_idx` ON `tasks` (`tenantId`,`order`,`createdAt`);--> statement-breakpoint
CREATE TABLE `__new_settings` (
	`tenantId` text DEFAULT 'owner' NOT NULL,
	`key` text NOT NULL,
	`value` text NOT NULL,
	PRIMARY KEY(`tenantId`, `key`),
	FOREIGN KEY (`tenantId`) REFERENCES `tenants`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
INSERT INTO `__new_settings`("tenantId", "key", "value") SELECT 'owner', "key", "value" FROM `settings`;--> statement-breakpoint
DROP TABLE `settings`;--> statement-breakpoint
ALTER TABLE `__new_settings` RENAME TO `settings`;--> statement-breakpoint
ALTER TABLE `habits` ADD `tenantId` text DEFAULT 'owner' NOT NULL REFERENCES tenants(id) ON DELETE cascade;--> statement-breakpoint
CREATE INDEX `habits_tenantId_createdAt_idx` ON `habits` (`tenantId`,`createdAt`);--> statement-breakpoint
ALTER TABLE `projects` ADD `tenantId` text DEFAULT 'owner' NOT NULL REFERENCES tenants(id) ON DELETE cascade;--> statement-breakpoint
CREATE INDEX `projects_tenantId_createdAt_idx` ON `projects` (`tenantId`,`createdAt`);