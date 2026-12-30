import type { QueryName } from './query-llm.js';
import type { PelotonConnectionStatus, PelotonParallelSyncOutcome } from './peloton.js';

export type UnitSystem = 'imperial' | 'metric';

export type TimeRange = '7D' | '30D' | '90D' | 'YTD' | 'All';

export type ThemePalette = 'mint-gold-black' | 'gold-black-white';

export type ThemeMode = 'dark' | 'light';

export type NavDestination =
  | 'dashboard'
  | 'workouts-biometrics'
  | 'ask-wb2'
  | 'export-excel'
  | 'settings';

export type DataSourceId = 'fitbod' | 'google-health';

// Token/lock storage key for OAuth credentials; intentionally separate from DataSourceId
// so export-only and sidecar integrations (e.g. Google Drive/Sheets, Peloton) never widen Sync Source unions.
export type OAuthTokenSource = DataSourceId | 'google-drive' | 'peloton';

export type SyncStateSource = DataSourceId | 'peloton';

export type SyncConnectionState =
  | 'connected'
  | 'syncing'
  | 'needs-reconnect'
  | 'disconnected'
  | 'error';

export type SyncErrorCode =
  | 'token_expired'
  | 'auth_revoked'
  | 'rate_limited'
  | 'upstream_error'
  | 'network_error'
  | 'missing_credentials';

export interface SyncSourceStatus {
  source: DataSourceId;
  label: string;
  state: SyncConnectionState;
  lastSyncedAt: string | null;
  detail: string | null;
  lastAttemptAt?: string | null;
  refreshTokenExpiresAt?: string | null;
  expiringSoon?: boolean;
  errorCode?: SyncErrorCode | null;
  oauthConfigured?: boolean;
}

export type SyncTriggerMode = 'default' | 'full';

export interface SyncRunCounts {
  dailyMetrics: number;
  sleepSessions: number;
  activities: number;
  bodyMeasurements: number;
  workouts?: number;
  workoutSets?: number;
  personalRecords?: number;
  muscleBalanceSnapshots?: number;
  strengthScoreSnapshots?: number;
}

export interface SyncRunResult {
  source: DataSourceId;
  mode: 'backfill' | 'incremental' | 'full';
  status: SyncSourceStatus;
  counts: SyncRunCounts;
}

export interface ParallelSyncSourceOutcome {
  source: DataSourceId;
  outcome: 'synced' | 'skipped' | 'error';
  reason?: string;
  result?: SyncRunResult;
  errorCode?: SyncErrorCode;
  errorMessage?: string;
  status: SyncSourceStatus;
}

export interface ParallelSyncResponse {
  triggeredAt: string;
  onlyStale: boolean;
  results: Record<DataSourceId, ParallelSyncSourceOutcome>;
  peloton?: PelotonParallelSyncOutcome;
}

export interface StrengthScoreSnapshot {
  id: string;
  overallScore: number;
  muscleScores: Record<string, number>;
  capturedAt: string;
}

export interface HealthResponse {
  status: 'ok';
  service: 'wb2-server';
  version: string;
  timestamp: string;
  sources: SyncSourceStatus[];
  peloton?: PelotonConnectionStatus;
}

export interface WorkoutSet {
  id: string;
  workoutId: string;
  exerciseName: string;
  reps: number | null;
  weightKg: number | null;
  durationSec: number | null;
  distanceM: number | null;
}

export interface Workout {
  id: string;
  startedAt: string;
  endedAt: string;
  durationSec: number;
  totalVolumeKg: number;
  muscleGroups: string[];
}

export interface Activity {
  id: string;
  source: DataSourceId;
  name: string;
  startedAt: string;
  endedAt: string;
  durationSec: number;
  distanceM: number | null;
  caloriesKcal: number | null;
}

export interface HealthMetric {
  date: string;
  steps: number | null;
  activeZoneMinutes: number | null;
  restingHeartRateBpm: number | null;
  hrvMs: number | null;
  bodyWeightKg: number | null;
}

export interface Conversation {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
}

export type ConversationRole = 'user' | 'assistant';

export interface ConversationSourceProvenance {
  state: SyncConnectionState;
  lastSyncedAt: string | null;
  freshnessLabel?: string;
}

export type ConversationAnswerMode = 'tool-calling' | 'snapshot-fallback';

export interface ConversationMessageProvenance {
  queries?: QueryName[];
  windowRange?: TimeRange;
  from?: string | null;
  to?: string | null;
  sources?: Partial<Record<DataSourceId, ConversationSourceProvenance>>;
  partialSource?: boolean;
  provider?: string | null;
  model?: string | null;
  mode?: ConversationAnswerMode | null;
  fallbackReason?: string | null;
}

export interface ConversationMessage {
  id: string;
  conversationId: string;
  role: ConversationRole;
  content: string;
  metadata: ConversationMessageProvenance | null;
  createdAt: string;
}

export interface ConversationSummary extends Conversation {
  messageCount: number;
  lastMessagePreview: string | null;
}

export interface ConversationDetail extends Conversation {
  messages: ConversationMessage[];
}

export interface ConversationContextMessage {
  id: string;
  role: ConversationRole;
  content: string;
  metadata: ConversationMessageProvenance | null;
  createdAt: string;
}

export interface ConversationContextWindow {
  maxMessages: number;
  totalMessages: number;
  truncatedCount: number;
  messages: ConversationContextMessage[];
}

export interface AppendConversationMessageInput {
  role: ConversationRole;
  content: string;
  metadata?: ConversationMessageProvenance | null;
}

export interface CreateConversationInput {
  title?: string;
  initialMessage?: AppendConversationMessageInput;
}

export interface ConversationListResponse {
  conversations: ConversationSummary[];
}

export interface DeleteConversationResponse {
  deleted: true;
  id: string;
}

export interface ClearConversationsResponse {
  deletedCount: number;
}

export interface BenchmarkQuestionChip {
  id: string;
  label: string;
  prompt: string;
  queryHint: QueryName;
}

export interface UserTargets {
  workoutsPerWeek: number | null;
  dailySteps: number | null;
  weeklyAzm: number | null;
  sleepSec: number | null;
  weightKg: number | null;
  bodyFatPct: number | null;
  dailyCaloriesKcal: number | null;
}

export interface AppSettings {
  unitSystem: UnitSystem;
  themePalette: ThemePalette;
  themeMode: ThemeMode;
  timeRange: TimeRange;
  targets: UserTargets;
  updatedAt: string;
}

export interface UpdateAppSettingsInput {
  unitSystem?: UnitSystem;
  themePalette?: ThemePalette;
  themeMode?: ThemeMode;
  timeRange?: TimeRange;
  targets?: Partial<UserTargets>;
}
