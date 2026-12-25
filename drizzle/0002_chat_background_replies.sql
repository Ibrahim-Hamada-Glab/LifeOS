ALTER TABLE `chatMessages` ADD `status` text DEFAULT 'complete' NOT NULL;--> statement-breakpoint
ALTER TABLE `chatMessages` ADD `heartbeatAt` text;--> statement-breakpoint
ALTER TABLE `chatMessages` ADD `error` text;