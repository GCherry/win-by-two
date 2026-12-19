CREATE TABLE `strength_score_snapshots` (
	`id` text PRIMARY KEY NOT NULL,
	`overall_score` real NOT NULL,
	`muscle_scores_json` text NOT NULL,
	`raw_json` text NOT NULL,
	`captured_at` text NOT NULL
);
