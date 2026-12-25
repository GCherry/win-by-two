import { kgToDisplayVolume } from '../format/index.js';
import type {
  AppSettings,
  BaselineRangeStatus,
  BenchmarkQuestionChip,
  ConversationContextMessage,
  ConversationContextWindow,
  ConversationDetail,
  ConversationMessage,
  ConversationMessageProvenance,
  ConversationSourceProvenance,
  DataSourceId,
  DualWavePoint,
  ThemeMode,
  ThemePalette,
  TimeRange,
  UnitSystem,
  UserTargets,
} from '../types/index.js';

export const TIME_RANGES: readonly TimeRange[] = ['7D', '30D', '90D', 'YTD', 'All'];

export const DEFAULT_TIME_RANGE: TimeRange = '7D';

export const THEME_PALETTES: readonly { id: ThemePalette; label: string }[] = [
  { id: 'mint-gold-black', label: 'Mint · Gold · Black' },
  { id: 'gold-black-white', label: 'Gold · Black · White' },
];

export const THEME_MODES: readonly ThemeMode[] = ['dark', 'light'];

export const DEFAULT_THEME_PALETTE: ThemePalette = 'mint-gold-black';

export const DEFAULT_THEME_MODE: ThemeMode = 'dark';

export const DEFAULT_UNIT_SYSTEM: UnitSystem = 'imperial';

export const DEFAULT_USER_TARGETS: UserTargets = {
  workoutsPerWeek: 4,
  dailySteps: 10000,
  weeklyAzm: 150,
  sleepSec: 28800,
  weightKg: null,
  bodyFatPct: null,
  dailyCaloriesKcal: null,
};

export interface ShellPreferences {
  palette: ThemePalette;
  mode: ThemeMode;
  units: UnitSystem;
  timeRange: TimeRange;
}

export function getInitialShellPreferences(): ShellPreferences {
  return {
    palette: DEFAULT_THEME_PALETTE,
    mode: DEFAULT_THEME_MODE,
    units: DEFAULT_UNIT_SYSTEM,
    timeRange: DEFAULT_TIME_RANGE,
  };
}

export function getDefaultAppSettings(updatedAt = new Date().toISOString()): AppSettings {
  return {
    unitSystem: DEFAULT_UNIT_SYSTEM,
    themePalette: DEFAULT_THEME_PALETTE,
    themeMode: DEFAULT_THEME_MODE,
    timeRange: DEFAULT_TIME_RANGE,
    targets: { ...DEFAULT_USER_TARGETS },
    updatedAt,
  };
}

export const SYNC_STALE_THRESHOLD_MS = 60 * 60 * 1000;
export const REFRESH_EXPIRY_WARNING_MS = 24 * 60 * 60 * 1000;

function parseIsoMs(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : null;
}

export function isRefreshTokenExpired(
  refreshTokenExpiresAt: string | null | undefined,
  nowMs = Date.now(),
): boolean {
  const expiresMs = parseIsoMs(refreshTokenExpiresAt);
  if (expiresMs === null) return false;
  return expiresMs <= nowMs;
}

export function isRefreshTokenExpiringSoon(
  refreshTokenExpiresAt: string | null | undefined,
  nowMs = Date.now(),
): boolean {
  const expiresMs = parseIsoMs(refreshTokenExpiresAt);
  if (expiresMs === null) return false;
  const remaining = expiresMs - nowMs;
  return remaining > 0 && remaining <= REFRESH_EXPIRY_WARNING_MS;
}

export function getRefreshTokenRemainingHours(
  refreshTokenExpiresAt: string | null | undefined,
  nowMs = Date.now(),
): number | null {
  const expiresMs = parseIsoMs(refreshTokenExpiresAt);
  if (expiresMs === null) return null;
  return Math.max(0, Math.ceil((expiresMs - nowMs) / (60 * 60 * 1000)));
}

export function isSourceStale(
  lastSyncedAt: string | null | undefined,
  nowMs = Date.now(),
): boolean {
  const syncedMs = parseIsoMs(lastSyncedAt);
  if (syncedMs === null) return true;
  return nowMs - syncedMs > SYNC_STALE_THRESHOLD_MS;
}

export function formatSyncFreshness(
  lastSyncedAt: string | null | undefined,
  nowMs = Date.now(),
): string {
  const syncedMs = parseIsoMs(lastSyncedAt);
  if (syncedMs === null) return 'Never synced';
  const diffSec = Math.max(0, Math.floor((nowMs - syncedMs) / 1000));
  if (diffSec < 60) return 'Just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDays = Math.floor(diffHr / 24);
  return `${diffDays}d ago`;
}

export const DEDUP_CROSS_SOURCE_START_WINDOW_MS = 15 * 60 * 1000;
export const DEDUP_CROSS_SOURCE_DURATION_TOLERANCE = 0.2;
export const DEDUP_IN_SOURCE_CARDIO_START_WINDOW_MS = 5 * 60 * 1000;

export const BASELINE_MIN_SAMPLES = 5;
export const BASELINE_LOOKBACK_DAYS = 30;
export const MUSCLE_NEGLECTED_THRESHOLD_PCT = 60;

export interface TargetRingProgress {
  ratio: number;
  percent: number | null;
  hasTarget: boolean;
}

export function computeTargetRingProgress(
  actual: number | null,
  target: number | null,
): TargetRingProgress {
  if (target === null || !Number.isFinite(target) || target <= 0) {
    return { ratio: 0, percent: null, hasTarget: false };
  }
  if (actual === null || !Number.isFinite(actual)) {
    return { ratio: 0, percent: null, hasTarget: true };
  }
  const rawRatio = Math.max(0, actual) / target;
  return {
    ratio: Math.min(1, rawRatio),
    percent: Math.round(rawRatio * 100),
    hasTarget: true,
  };
}

export function scaleWeeklyTarget(
  weeklyTarget: number | null,
  windowDays: number,
): number | null {
  if (
    weeklyTarget === null ||
    !Number.isFinite(weeklyTarget) ||
    !Number.isFinite(windowDays) ||
    windowDays <= 0
  ) {
    return null;
  }
  if (weeklyTarget <= 0) {
    return 0;
  }
  if (windowDays <= 7) {
    return weeklyTarget;
  }
  const scaled = weeklyTarget * (windowDays / 7);
  if (!Number.isFinite(scaled)) {
    return null;
  }
  return Math.max(1, Math.round(scaled));
}

function interpolateSorted(sorted: readonly number[], percentile: number): number {
  if (sorted.length === 1) {
    return sorted[0]!;
  }
  const clamped = Math.min(1, Math.max(0, percentile));
  const idx = (sorted.length - 1) * clamped;
  const lowIdx = Math.floor(idx);
  const highIdx = Math.ceil(idx);
  if (lowIdx === highIdx) {
    return sorted[lowIdx]!;
  }
  const weight = idx - lowIdx;
  // Blend weights separately so opposite-sign extremes (e.g. -1e308, 1e308) do not overflow on subtraction.
  return sorted[lowIdx]! * (1 - weight) + sorted[highIdx]! * weight;
}

function roundTenthsSafe(value: number): number {
  const scaled = value * 10;
  return Number.isFinite(scaled) ? Math.round(scaled) / 10 : value;
}

export function computePercentileRange(
  values: readonly number[],
  lowPercentile = 0.1,
  highPercentile = 0.9,
): { min: number; max: number } | null {
  if (!Number.isFinite(lowPercentile) || !Number.isFinite(highPercentile)) {
    return null;
  }
  const finite = values.filter((v) => Number.isFinite(v));
  if (finite.length === 0) {
    return null;
  }
  const clampedLow = Math.min(1, Math.max(0, lowPercentile));
  const clampedHigh = Math.min(1, Math.max(0, highPercentile));
  const low = Math.min(clampedLow, clampedHigh);
  const high = Math.max(clampedLow, clampedHigh);
  const sorted = [...finite].sort((a, b) => a - b);
  const min = roundTenthsSafe(interpolateSorted(sorted, low));
  const max = roundTenthsSafe(interpolateSorted(sorted, high));
  return min <= max ? { min, max } : { min: max, max: min };
}

export function evaluateBaselineStatus(
  value: number | null,
  min: number | null,
  max: number | null,
  sampleCount: number,
  minRequiredSamples = BASELINE_MIN_SAMPLES,
): BaselineRangeStatus {
  if (value === null || !Number.isFinite(value)) {
    return 'no-data';
  }
  if (min === null || max === null || !Number.isFinite(min) || !Number.isFinite(max)) {
    return sampleCount < minRequiredSamples ? 'building' : 'no-data';
  }
  if (value < min) {
    return 'below';
  }
  if (value > max) {
    return 'above';
  }
  return 'in-range';
}

export interface ShapedDualWavePoint {
  bucketKey: string;
  label: string;
  startDate: string;
  endDate: string;
  volumeDisplay: number | null;
  hrvMs: number | null;
  workoutCount: number;
}

export interface ShapedDualWaveSeries {
  points: ShapedDualWavePoint[];
  volumeUnitLabel: 'lb' | 'kg';
  hasVolumeData: boolean;
  hasHrvData: boolean;
}

export function shapeDualWaveSeries(
  points: readonly DualWavePoint[],
  units: UnitSystem,
): ShapedDualWaveSeries {
  let hasVolumeData = false;
  let hasHrvData = false;

  const shaped = points.map((point) => {
    const volumeDisplay =
      point.volumeKg !== null && Number.isFinite(point.volumeKg)
        ? kgToDisplayVolume(point.volumeKg, units)
        : null;
    if (volumeDisplay !== null && volumeDisplay > 0) {
      hasVolumeData = true;
    }
    const hrvMs = point.hrvMs !== null && Number.isFinite(point.hrvMs) ? point.hrvMs : null;
    if (hrvMs !== null) {
      hasHrvData = true;
    }
    return {
      bucketKey: point.bucketKey,
      label: point.label,
      startDate: point.startDate,
      endDate: point.endDate,
      volumeDisplay,
      hrvMs,
      workoutCount: point.workoutCount,
    };
  });

  return {
    points: shaped,
    volumeUnitLabel: units === 'imperial' ? 'lb' : 'kg',
    hasVolumeData,
    hasHrvData,
  };
}

export function getCurrentMonthIso(date = new Date()): string {
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  return `${year}-${month}`;
}

export function shiftMonthIso(monthIso: string, deltaMonths: number): string {
  const match = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(monthIso);
  if (!match || !Number.isFinite(deltaMonths)) {
    return monthIso;
  }
  const year = Number(match[1]);
  const monthIndex = Number(match[2]) - 1;
  const totalMonths = year * 12 + monthIndex + Math.trunc(deltaMonths);
  if (!Number.isSafeInteger(totalMonths)) {
    return monthIso;
  }
  const targetYear = Math.floor(totalMonths / 12);
  const targetMonth = (((totalMonths % 12) + 12) % 12) + 1;
  if (targetYear < 0 || targetYear > 9999) {
    return monthIso;
  }
  return `${String(targetYear).padStart(4, '0')}-${String(targetMonth).padStart(2, '0')}`;
}

export const CONVERSATION_CONTEXT_WINDOW_SIZE = 10;

export const ASK_WB2_BENCHMARK_QUESTIONS: readonly BenchmarkQuestionChip[] = [
  {
    id: 'recent-training-prs',
    label: 'Recent workouts & PRs',
    prompt:
      'Summarize my Fitbod workouts, total lifting volume, top exercises, and personal records over the last 7 days.',
    queryHint: 'recent-training',
  },
  {
    id: 'muscle-balance-gaps',
    label: 'Under-hit muscle groups',
    prompt:
      'Which muscle groups are under-hit (< 60% of my top group) in my recent training, and what is my current strength score?',
    queryHint: 'muscle-balance',
  },
  {
    id: 'recovery-baselines',
    label: 'Sleep, HRV & RHR vs baseline',
    prompt:
      'How do my recent sleep duration, HRV, and resting heart rate compare against my personal 30-day baseline ranges?',
    queryHint: 'recovery',
  },
  {
    id: 'activity-balance-dedup',
    label: 'Lifting vs cardio balance',
    prompt:
      'Compare my Fitbod strength workouts against my Google Health cardio activities, daily steps, and active zone minutes (deduplicated) over the last 30 days.',
    queryHint: 'activity-balance',
  },
  {
    id: 'body-composition-trends',
    label: 'Weight, body fat & calories',
    prompt:
      'Show my weight, body fat %, and daily calorie trends over the last 90 days compared with my configured targets.',
    queryHint: 'body-trends',
  },
  {
    id: 'weekly-monthly-rollup',
    label: 'Weekly & monthly progress',
    prompt:
      'Give me a weekly progress rollup across workouts, volume, cardio activities, steps, sleep, HRV, and weight for the last 90 days.',
    queryHint: 'rollup',
  },
];

export function compactConversationProvenance(
  metadata: ConversationMessageProvenance | null | undefined,
): ConversationMessageProvenance | null {
  if (!metadata) {
    return null;
  }

  const compact: ConversationMessageProvenance = {};

  if (metadata.queries && metadata.queries.length > 0) {
    compact.queries = [...metadata.queries];
  }
  if (metadata.windowRange !== undefined) {
    compact.windowRange = metadata.windowRange;
  }
  if (metadata.from !== undefined && metadata.from !== null && metadata.from !== '') {
    compact.from = metadata.from;
  }
  if (metadata.to !== undefined && metadata.to !== null && metadata.to !== '') {
    compact.to = metadata.to;
  }
  if (metadata.sources) {
    const cleanSources: Partial<Record<DataSourceId, ConversationSourceProvenance>> = {};
    for (const key of ['fitbod', 'google-health'] as const) {
      const entry = metadata.sources[key];
      if (entry) {
        cleanSources[key] = {
          state: entry.state,
          lastSyncedAt: entry.lastSyncedAt ?? null,
          ...(entry.freshnessLabel ? { freshnessLabel: entry.freshnessLabel } : {}),
        };
      }
    }
    if (Object.keys(cleanSources).length > 0) {
      compact.sources = cleanSources;
    }
  }
  if (metadata.partialSource !== undefined) {
    compact.partialSource = metadata.partialSource;
  }
  if (metadata.provider !== undefined && metadata.provider !== null && metadata.provider !== '') {
    compact.provider = metadata.provider;
  }
  if (metadata.model !== undefined && metadata.model !== null && metadata.model !== '') {
    compact.model = metadata.model;
  }
  if (metadata.mode === 'tool-calling' || metadata.mode === 'snapshot-fallback') {
    compact.mode = metadata.mode;
  }
  if (
    metadata.fallbackReason !== undefined &&
    metadata.fallbackReason !== null &&
    metadata.fallbackReason.trim() !== ''
  ) {
    compact.fallbackReason = metadata.fallbackReason.trim().slice(0, 240);
  }

  return Object.keys(compact).length > 0 ? compact : null;
}

export function buildConversationContextWindow(
  messages: readonly ConversationMessage[],
  maxMessages = CONVERSATION_CONTEXT_WINDOW_SIZE,
): ConversationContextWindow {
  const safeMax =
    Number.isFinite(maxMessages) && maxMessages >= 1
      ? Math.floor(maxMessages)
      : CONVERSATION_CONTEXT_WINDOW_SIZE;
  const totalMessages = messages.length;
  const sliceStart = Math.max(0, totalMessages - safeMax);
  const sliced = messages.slice(sliceStart);

  const contextMessages: ConversationContextMessage[] = sliced.map((msg) => ({
    id: msg.id,
    role: msg.role,
    content: msg.content,
    metadata: compactConversationProvenance(msg.metadata),
    createdAt: msg.createdAt,
  }));

  return {
    maxMessages: safeMax,
    totalMessages,
    truncatedCount: sliceStart,
    messages: contextMessages,
  };
}

function formatProvenanceLine(metadata: ConversationMessageProvenance): string | null {
  const parts: string[] = [];
  if (metadata.queries && metadata.queries.length > 0) {
    parts.push(`queries: ${metadata.queries.join(', ')}`);
  }
  if (metadata.windowRange) {
    parts.push(`range: ${metadata.windowRange}`);
  }
  if (metadata.from || metadata.to) {
    parts.push(`window: ${metadata.from ?? '…'} to ${metadata.to ?? '…'}`);
  }
  if (metadata.sources) {
    const srcParts: string[] = [];
    for (const key of ['fitbod', 'google-health'] as const) {
      const s = metadata.sources[key];
      if (s) {
        srcParts.push(`${key}=${s.state}${s.freshnessLabel ? ` (${s.freshnessLabel})` : ''}`);
      }
    }
    if (srcParts.length > 0) {
      parts.push(`sources: ${srcParts.join(', ')}`);
    }
  }
  if (metadata.partialSource) {
    parts.push('partial source');
  }
  if (metadata.provider || metadata.model) {
    parts.push(
      `provider: ${[metadata.provider, metadata.model].filter(Boolean).join(' / ')}`,
    );
  }
  if (metadata.mode === 'snapshot-fallback') {
    parts.push(
      metadata.fallbackReason
        ? `mode: snapshot-fallback (${metadata.fallbackReason})`
        : 'mode: snapshot-fallback',
    );
  }
  if (parts.length === 0) {
    return null;
  }
  return `*Data used: ${parts.join(' · ')}*`;
}

export function formatConversationAsMarkdown(conversation: ConversationDetail): string {
  const lines: string[] = [
    `# ${conversation.title}`,
    '',
    `- **Created:** ${conversation.createdAt}`,
    `- **Updated:** ${conversation.updatedAt}`,
    `- **Messages:** ${conversation.messages.length}`,
  ];

  for (const msg of conversation.messages) {
    const heading = msg.role === 'user' ? '### You' : '### Ask WB2';
    lines.push('', heading, '', msg.content);
    const compact = compactConversationProvenance(msg.metadata);
    if (compact) {
      const provenance = formatProvenanceLine(compact);
      if (provenance) {
        lines.push('', provenance);
      }
    }
  }

  return lines.join('\n');
}

export const LLM_PROVIDERS = [
  { id: 'none', label: 'No LLM (Default)' },
  { id: 'ollama', label: 'Ollama (Local)' },
  { id: 'gemini', label: 'Gemini (BYO Key)' },
  { id: 'anthropic', label: 'Anthropic (BYO Key)' },
  { id: 'openai', label: 'OpenAI (BYO Key)' },
  { id: 'openai-compatible', label: 'OpenAI-Compatible (BYO)' },
] as const;

export const BYO_LLM_PROVIDERS = [
  'gemini',
  'anthropic',
  'openai',
  'openai-compatible',
] as const;

export const DEFAULT_OLLAMA_BASE_URL = 'http://localhost:11434';

export const DEFAULT_LLM_MODELS = {
  gemini: 'gemini-2.5-flash',
  anthropic: 'claude-sonnet-4-20250514',
  openai: 'gpt-4o-mini',
  'openai-compatible': '',
} as const;

export interface ParsedSseEvent {
  event: string;
  data: string;
}

/**
 * Pure ES2022 incremental SSE parser handling arbitrary chunk boundaries and CRLF newlines.
 */
export function parseSseChunk(
  chunk: string,
  carryBuffer = '',
): { events: ParsedSseEvent[]; buffer: string } {
  const combined = (carryBuffer + chunk).replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const frames = combined.split('\n\n');
  const buffer = frames.pop() ?? '';
  const events: ParsedSseEvent[] = [];

  for (const frame of frames) {
    if (!frame.trim()) {
      continue;
    }
    let eventName = 'message';
    const dataLines: string[] = [];
    for (const rawLine of frame.split('\n')) {
      if (rawLine.startsWith(':')) {
        continue;
      }
      if (rawLine.startsWith('event:')) {
        eventName = rawLine.slice(6).trim() || 'message';
      } else if (rawLine.startsWith('data:')) {
        const value = rawLine.slice(5);
        dataLines.push(value.startsWith(' ') ? value.slice(1) : value);
      }
    }
    if (dataLines.length > 0) {
      events.push({ event: eventName, data: dataLines.join('\n') });
    }
  }

  return { events, buffer };
}
