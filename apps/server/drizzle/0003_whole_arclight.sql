CREATE TABLE `oauth_refresh_locks` (
	`source` text PRIMARY KEY NOT NULL,
	`owner_id` text NOT NULL,
	`acquired_at_ms` integer NOT NULL,
	`expires_at_ms` integer NOT NULL
);
