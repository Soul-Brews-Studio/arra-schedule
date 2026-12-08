-- Adoption of core's schedule table (arra-oracle-v3 migrations 0005 and 0027, tenant_id last as ALTER ADD left it), as
-- `IF NOT EXISTS`: a database that already has the table keeps every row, a fresh one gets it. Nothing here drops or rewrites a row.
CREATE TABLE IF NOT EXISTS `schedule` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`date` text NOT NULL,
	`date_raw` text,
	`time` text,
	`event` text NOT NULL,
	`notes` text,
	`recurring` text,
	`status` text DEFAULT 'pending',
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`tenant_id` text DEFAULT 'default' NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_schedule_date` ON `schedule` (`date`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_schedule_status` ON `schedule` (`status`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_schedule_tenant_date` ON `schedule` (`tenant_id`,`date`);
