CREATE INDEX `pages_isFavorite_updatedAt_idx` ON `pages` (`isFavorite`,`updatedAt`);--> statement-breakpoint
CREATE INDEX `tasks_order_createdAt_idx` ON `tasks` (`order`,`createdAt`);