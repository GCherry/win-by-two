CREATE TABLE `activities` (
	`id` text PRIMARY KEY NOT NULL,
	`source` text NOT NULL,
	`external_id` text,
	`name` text NOT NULL,
	`started_at` text NOT NULL,
	`ended_at` text NOT NULL,
	`duration_sec` integer NOT NULL,
	`distance_m` real,
	`calories_kcal` integer,
	`dedup_group_id` text,
	`is_duplicate` integer DEFAULT false NOT NULL,
	`raw_json` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `app_settings` (
	`id` integer PRIMARY KEY NOT NULL,
	`unit_system` text DEFAULT 'imperial' NOT NULL,
	`theme_palette` text DEFAULT 'mint-gold-black' NOT NULL,
	`theme_mode` text DEFAULT 'dark' NOT NULL,
	`time_range` text DEFAULT '7D' NOT NULL,
	`target_workouts_per_week` integer,
	`target_daily_steps` integer,
	`target_weekly_azm` integer,
	`target_sleep_sec` integer,
	`target_weight_kg` real,
	`target_body_fat_pct` real,
	`target_daily_calories_kcal` integer,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `body_measurements` (
	`id` text PRIMARY KEY NOT NULL,
	`measured_at` text NOT NULL,
	`weight_kg` real,
	`body_fat_pct` real,
	`source` text NOT NULL,
	`raw_json` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `conversation_messages` (
	`id` text PRIMARY KEY NOT NULL,
	`conversation_id` text NOT NULL,
	`role` text NOT NULL,
	`content` text NOT NULL,
	`metadata_json` text,
	`created_at` text NOT NULL,
	FOREIGN KEY (`conversation_id`) REFERENCES `conversations`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `conversations` (
	`id` text PRIMARY KEY NOT NULL,
	`title` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `daily_health_metrics` (
	`date` text PRIMARY KEY NOT NULL,
	`steps` integer,
	`active_zone_minutes` integer,
	`calories_kcal` integer,
	`resting_heart_rate_bpm` real,
	`hrv_ms` real,
	`raw_json` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `dedup_overrides` (
	`id` text PRIMARY KEY NOT NULL,
	`primary_record_id` text NOT NULL,
	`secondary_record_id` text NOT NULL,
	`action` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `muscle_balance_snapshots` (
	`id` text PRIMARY KEY NOT NULL,
	`window_key` text NOT NULL,
	`muscle_group` text NOT NULL,
	`volume_kg` real NOT NULL,
	`sets_count` integer NOT NULL,
	`percentage` real NOT NULL,
	`raw_json` text NOT NULL,
	`captured_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `oauth_tokens` (
	`source` text PRIMARY KEY NOT NULL,
	`access_token` text NOT NULL,
	`refresh_token` text,
	`token_type` text DEFAULT 'Bearer' NOT NULL,
	`scope` text,
	`expires_at` text,
	`refresh_token_expires_at` text,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `personal_records` (
	`id` text PRIMARY KEY NOT NULL,
	`exercise_name` text NOT NULL,
	`metric_type` text NOT NULL,
	`value` real NOT NULL,
	`unit` text NOT NULL,
	`achieved_at` text NOT NULL,
	`workout_id` text,
	`raw_json` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`workout_id`) REFERENCES `workouts`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE TABLE `sleep_sessions` (
	`id` text PRIMARY KEY NOT NULL,
	`started_at` text NOT NULL,
	`ended_at` text NOT NULL,
	`duration_sec` integer NOT NULL,
	`deep_sec` integer,
	`light_sec` integer,
	`rem_sec` integer,
	`awake_sec` integer,
	`efficiency` real,
	`raw_json` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `sync_state` (
	`source` text PRIMARY KEY NOT NULL,
	`status` text DEFAULT 'disconnected' NOT NULL,
	`sync_cursor` text,
	`last_synced_at` text,
	`last_attempt_at` text,
	`last_error_code` text,
	`last_error_message` text,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `workout_sets` (
	`id` text PRIMARY KEY NOT NULL,
	`workout_id` text NOT NULL,
	`exercise_name` text NOT NULL,
	`set_order` integer NOT NULL,
	`reps` integer,
	`weight_kg` real,
	`duration_sec` integer,
	`distance_m` real,
	`raw_json` text NOT NULL,
	FOREIGN KEY (`workout_id`) REFERENCES `workouts`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `workouts` (
	`id` text PRIMARY KEY NOT NULL,
	`external_id` text,
	`started_at` text NOT NULL,
	`ended_at` text NOT NULL,
	`duration_sec` integer NOT NULL,
	`total_volume_kg` real NOT NULL,
	`muscle_groups_json` text NOT NULL,
	`dedup_group_id` text,
	`is_duplicate` integer DEFAULT false NOT NULL,
	`raw_json` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
