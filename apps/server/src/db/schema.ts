import { index, integer, real, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';

export const workouts = sqliteTable('workouts', {
  id: text('id').primaryKey(),
  externalId: text('external_id'),
  startedAt: text('started_at').notNull(),
  endedAt: text('ended_at').notNull(),
  durationSec: integer('duration_sec').notNull(),
  totalVolumeKg: real('total_volume_kg').notNull(),
  muscleGroupsJson: text('muscle_groups_json').notNull(),
  dedupGroupId: text('dedup_group_id'),
  isDuplicate: integer('is_duplicate', { mode: 'boolean' }).notNull().default(false),
  rawJson: text('raw_json').notNull(),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
});

export const workoutSets = sqliteTable('workout_sets', {
  id: text('id').primaryKey(),
  workoutId: text('workout_id')
    .notNull()
    .references(() => workouts.id, { onDelete: 'cascade' }),
  exerciseName: text('exercise_name').notNull(),
  setOrder: integer('set_order').notNull(),
  reps: integer('reps'),
  weightKg: real('weight_kg'),
  durationSec: integer('duration_sec'),
  distanceM: real('distance_m'),
  rawJson: text('raw_json').notNull(),
});

export const personalRecords = sqliteTable('personal_records', {
  id: text('id').primaryKey(),
  exerciseName: text('exercise_name').notNull(),
  metricType: text('metric_type').notNull(),
  value: real('value').notNull(),
  unit: text('unit').notNull(),
  achievedAt: text('achieved_at').notNull(),
  workoutId: text('workout_id').references(() => workouts.id, { onDelete: 'set null' }),
  rawJson: text('raw_json').notNull(),
  updatedAt: text('updated_at').notNull(),
});

export const muscleBalanceSnapshots = sqliteTable('muscle_balance_snapshots', {
  id: text('id').primaryKey(),
  windowKey: text('window_key').notNull(),
  muscleGroup: text('muscle_group').notNull(),
  volumeKg: real('volume_kg').notNull(),
  setsCount: integer('sets_count').notNull(),
  percentage: real('percentage').notNull(),
  rawJson: text('raw_json').notNull(),
  capturedAt: text('captured_at').notNull(),
});

export const strengthScoreSnapshots = sqliteTable('strength_score_snapshots', {
  id: text('id').primaryKey(),
  overallScore: real('overall_score').notNull(),
  muscleScoresJson: text('muscle_scores_json').notNull(),
  rawJson: text('raw_json').notNull(),
  capturedAt: text('captured_at').notNull(),
});

export const dailyHealthMetrics = sqliteTable('daily_health_metrics', {
  date: text('date').primaryKey(),
  steps: integer('steps'),
  activeZoneMinutes: integer('active_zone_minutes'),
  caloriesKcal: integer('calories_kcal'),
  restingHeartRateBpm: real('resting_heart_rate_bpm'),
  hrvMs: real('hrv_ms'),
  rawJson: text('raw_json').notNull(),
  updatedAt: text('updated_at').notNull(),
});

export const sleepSessions = sqliteTable('sleep_sessions', {
  id: text('id').primaryKey(),
  startedAt: text('started_at').notNull(),
  endedAt: text('ended_at').notNull(),
  durationSec: integer('duration_sec').notNull(),
  deepSec: integer('deep_sec'),
  lightSec: integer('light_sec'),
  remSec: integer('rem_sec'),
  awakeSec: integer('awake_sec'),
  efficiency: real('efficiency'),
  rawJson: text('raw_json').notNull(),
  updatedAt: text('updated_at').notNull(),
});

export const activities = sqliteTable('activities', {
  id: text('id').primaryKey(),
  source: text('source').notNull(),
  externalId: text('external_id'),
  name: text('name').notNull(),
  startedAt: text('started_at').notNull(),
  endedAt: text('ended_at').notNull(),
  durationSec: integer('duration_sec').notNull(),
  distanceM: real('distance_m'),
  caloriesKcal: integer('calories_kcal'),
  dedupGroupId: text('dedup_group_id'),
  isDuplicate: integer('is_duplicate', { mode: 'boolean' }).notNull().default(false),
  rawJson: text('raw_json').notNull(),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
});

export const bodyMeasurements = sqliteTable('body_measurements', {
  id: text('id').primaryKey(),
  measuredAt: text('measured_at').notNull(),
  weightKg: real('weight_kg'),
  bodyFatPct: real('body_fat_pct'),
  source: text('source').notNull(),
  rawJson: text('raw_json').notNull(),
  updatedAt: text('updated_at').notNull(),
});

export const oauthTokens = sqliteTable('oauth_tokens', {
  source: text('source').primaryKey(),
  accessToken: text('access_token').notNull(),
  refreshToken: text('refresh_token'),
  tokenType: text('token_type').notNull().default('Bearer'),
  scope: text('scope'),
  expiresAt: text('expires_at'),
  refreshTokenExpiresAt: text('refresh_token_expires_at'),
  updatedAt: text('updated_at').notNull(),
});

export const oauthRefreshLocks = sqliteTable('oauth_refresh_locks', {
  source: text('source').primaryKey(),
  ownerId: text('owner_id').notNull(),
  acquiredAtMs: integer('acquired_at_ms').notNull(),
  expiresAtMs: integer('expires_at_ms').notNull(),
});

export const syncState = sqliteTable('sync_state', {
  source: text('source').primaryKey(),
  status: text('status').notNull().default('disconnected'),
  syncCursor: text('sync_cursor'),
  lastSyncedAt: text('last_synced_at'),
  lastAttemptAt: text('last_attempt_at'),
  lastErrorCode: text('last_error_code'),
  lastErrorMessage: text('last_error_message'),
  updatedAt: text('updated_at').notNull(),
});

export const dedupOverrides = sqliteTable('dedup_overrides', {
  id: text('id').primaryKey(),
  primaryRecordId: text('primary_record_id').notNull(),
  secondaryRecordId: text('secondary_record_id').notNull(),
  action: text('action').notNull(),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
});

export const conversations = sqliteTable('conversations', {
  id: text('id').primaryKey(),
  title: text('title').notNull(),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
});

export const conversationMessages = sqliteTable('conversation_messages', {
  id: text('id').primaryKey(),
  conversationId: text('conversation_id')
    .notNull()
    .references(() => conversations.id, { onDelete: 'cascade' }),
  role: text('role').notNull(),
  content: text('content').notNull(),
  metadataJson: text('metadata_json'),
  createdAt: text('created_at').notNull(),
});

export const appSettings = sqliteTable('app_settings', {
  id: integer('id').primaryKey(),
  unitSystem: text('unit_system').notNull().default('imperial'),
  themePalette: text('theme_palette').notNull().default('mint-gold-black'),
  themeMode: text('theme_mode').notNull().default('dark'),
  timeRange: text('time_range').notNull().default('7D'),
  targetWorkoutsPerWeek: integer('target_workouts_per_week'),
  targetDailySteps: integer('target_daily_steps'),
  targetWeeklyAzm: integer('target_weekly_azm'),
  targetSleepSec: integer('target_sleep_sec'),
  targetWeightKg: real('target_weight_kg'),
  targetBodyFatPct: real('target_body_fat_pct'),
  targetDailyCaloriesKcal: integer('target_daily_calories_kcal'),
  updatedAt: text('updated_at').notNull(),
});

export const llmSettings = sqliteTable('llm_settings', {
  id: integer('id').primaryKey(),
  activeProvider: text('active_provider').notNull().default('none'),
  ollamaBaseUrl: text('ollama_base_url').notNull().default('http://localhost:11434'),
  ollamaModel: text('ollama_model').notNull().default(''),
  geminiModel: text('gemini_model').notNull().default('gemini-2.5-flash'),
  anthropicModel: text('anthropic_model').notNull().default('claude-sonnet-4-20250514'),
  openaiModel: text('openai_model').notNull().default('gpt-4o-mini'),
  openaiCompatibleBaseUrl: text('openai_compatible_base_url').notNull().default(''),
  openaiCompatibleModel: text('openai_compatible_model').notNull().default(''),
  geminiApiKey: text('gemini_api_key'),
  anthropicApiKey: text('anthropic_api_key'),
  openaiApiKey: text('openai_api_key'),
  openaiCompatibleApiKey: text('openai_compatible_api_key'),
  updatedAt: text('updated_at').notNull(),
});

export const backupSettings = sqliteTable('backup_settings', {
  id: integer('id').primaryKey(),
  autoBackupEnabled: integer('auto_backup_enabled', { mode: 'boolean' }).notNull().default(true),
  backupDir: text('backup_dir'),
  retentionCount: integer('retention_count').notNull().default(14),
  lastBackupAt: text('last_backup_at'),
  lastBackupFilename: text('last_backup_filename'),
  lastBackupSizeBytes: integer('last_backup_size_bytes'),
  lastBackupTrigger: text('last_backup_trigger'),
  lastErrorAt: text('last_error_at'),
  lastErrorMessage: text('last_error_message'),
  updatedAt: text('updated_at').notNull(),
});

export const pelotonWorkouts = sqliteTable(
  'peloton_workouts',
  {
    id: text('id').primaryKey(),
    externalId: text('external_id').notNull(),
    rideId: text('ride_id'),
    discipline: text('discipline').notNull(),
    deviceType: text('device_type'),
    startedAt: text('started_at').notNull(),
    endedAt: text('ended_at').notNull(),
    durationSec: integer('duration_sec').notNull(),
    classTitle: text('class_title'),
    instructorName: text('instructor_name'),
    difficultyRating: real('difficulty_rating'),
    totalOutputKj: real('total_output_kj'),
    isTotalWorkPr: integer('is_total_work_pr', { mode: 'boolean' }).notNull().default(false),
    avgOutputWatts: real('avg_output_watts'),
    maxOutputWatts: real('max_output_watts'),
    avgCadenceRpm: real('avg_cadence_rpm'),
    maxCadenceRpm: real('max_cadence_rpm'),
    avgResistancePct: real('avg_resistance_pct'),
    maxResistancePct: real('max_resistance_pct'),
    avgHeartRateBpm: real('avg_heart_rate_bpm'),
    maxHeartRateBpm: real('max_heart_rate_bpm'),
    distanceM: real('distance_m'),
    elevationGainM: real('elevation_gain_m'),
    avgSpeedMps: real('avg_speed_mps'),
    maxSpeedMps: real('max_speed_mps'),
    avgInclinePct: real('avg_incline_pct'),
    maxInclinePct: real('max_incline_pct'),
    avgStrokeRateSpm: real('avg_stroke_rate_spm'),
    maxStrokeRateSpm: real('max_stroke_rate_spm'),
    caloriesKcal: real('calories_kcal'),
    activeCaloriesKcal: real('active_calories_kcal'),
    striveScore: real('strive_score'),
    hrZonesSecJson: text('hr_zones_sec_json'),
    ftpWatts: real('ftp_watts'),
    leaderboardRank: integer('leaderboard_rank'),
    totalLeaderboardUsers: integer('total_leaderboard_users'),
    achievementsJson: text('achievements_json'),
    performanceSeriesJson: text('performance_series_json'),
    rawJson: text('raw_json').notNull(),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    uniqueIndex('peloton_workouts_external_id_idx').on(table.externalId),
    index('peloton_workouts_started_at_idx').on(table.startedAt),
  ],
);
