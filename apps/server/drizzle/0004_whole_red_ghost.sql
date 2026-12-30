CREATE TABLE `backup_settings` (
	`id` integer PRIMARY KEY NOT NULL,
	`auto_backup_enabled` integer DEFAULT true NOT NULL,
	`backup_dir` text,
	`retention_count` integer DEFAULT 14 NOT NULL,
	`last_backup_at` text,
	`last_backup_filename` text,
	`last_backup_size_bytes` integer,
	`last_backup_trigger` text,
	`last_error_at` text,
	`last_error_message` text,
	`updated_at` text NOT NULL
);
