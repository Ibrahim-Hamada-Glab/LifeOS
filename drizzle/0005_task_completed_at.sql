ALTER TABLE `tasks` ADD `completedAt` text;--> statement-breakpoint
CREATE INDEX `tasks_tenantId_completedAt_idx` ON `tasks` (`tenantId`,`completedAt`);--> statement-breakpoint
-- The real date was never stored, so the last update stands in for it.
UPDATE `tasks` SET `completedAt` = `updatedAt` WHERE `status` = 'done';