CREATE TABLE `llm_settings` (
	`id` integer PRIMARY KEY NOT NULL,
	`active_provider` text DEFAULT 'none' NOT NULL,
	`ollama_base_url` text DEFAULT 'http://localhost:11434' NOT NULL,
	`ollama_model` text DEFAULT '' NOT NULL,
	`gemini_model` text DEFAULT 'gemini-2.5-flash' NOT NULL,
	`anthropic_model` text DEFAULT 'claude-sonnet-4-20250514' NOT NULL,
	`openai_model` text DEFAULT 'gpt-4o-mini' NOT NULL,
	`openai_compatible_base_url` text DEFAULT '' NOT NULL,
	`openai_compatible_model` text DEFAULT '' NOT NULL,
	`gemini_api_key` text,
	`anthropic_api_key` text,
	`openai_api_key` text,
	`openai_compatible_api_key` text,
	`updated_at` text NOT NULL
);
