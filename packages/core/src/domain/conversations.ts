import type {
  AskWb2StreamEvent,
  BenchmarkQuestionChip,
  ConversationContextMessage,
  ConversationContextWindow,
  ConversationDetail,
  ConversationMessage,
  ConversationMessageProvenance,
  ConversationSourceProvenance,
  DataSourceId,
} from '../types/index.js';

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

export interface AskToolStep {
  callId: string;
  tool: string;
  status: 'running' | 'ok' | 'error';
  summary?: string;
}

export interface AskStreamState {
  active: boolean;
  targetConversationId: string | null;
  userPrompt: string;
  assistantText: string;
  toolSteps: AskToolStep[];
  fallbackReason: string | null;
  errorMessage: string | null;
}

export function createInitialAskStreamState(
  userPrompt: string,
  targetConversationId: string | null,
): AskStreamState {
  return {
    active: true,
    targetConversationId,
    userPrompt,
    assistantText: '',
    toolSteps: [],
    fallbackReason: null,
    errorMessage: null,
  };
}

export function reduceAskStreamEvent(
  state: AskStreamState | null,
  event: AskWb2StreamEvent,
): AskStreamState | null {
  if (!state) {
    return null;
  }

  switch (event.type) {
    case 'start':
      return {
        ...state,
        targetConversationId: event.conversationId,
      };
    case 'tool_start':
      return {
        ...state,
        toolSteps: [
          ...state.toolSteps,
          { callId: event.callId, tool: event.tool, status: 'running' },
        ],
      };
    case 'tool_result':
      return {
        ...state,
        toolSteps: state.toolSteps.map((step) =>
          step.callId === event.callId
            ? { ...step, status: event.ok ? 'ok' : 'error', summary: event.summary }
            : step,
        ),
      };
    case 'fallback':
      return {
        ...state,
        fallbackReason: event.reason,
      };
    case 'delta':
      return {
        ...state,
        assistantText: state.assistantText + event.text,
      };
    case 'done':
      return {
        ...state,
        active: false,
        targetConversationId: event.conversationId,
      };
    case 'error':
      return {
        ...state,
        active: false,
        errorMessage: event.message,
      };
  }
}

export function reduceAskStreamFailure(
  state: AskStreamState | null,
  errorMessage: string,
): AskStreamState | null {
  if (!state) {
    return null;
  }
  return {
    ...state,
    active: false,
    errorMessage,
  };
}

export function reduceAskStreamStop(state: AskStreamState | null): AskStreamState | null {
  if (!state || !state.active) {
    return state;
  }
  return {
    ...state,
    active: false,
  };
}

export function isAskStreamForConversation(
  state: AskStreamState | null,
  conversationId: string | null,
): boolean {
  return state !== null && state.targetConversationId === conversationId;
}

/**
 * Resolves the visually active Conversation ID from explicit user selection,
 * the cached Conversation ID list, and any newly created streaming Conversation
 * that has not yet appeared in the list cache.
 */
export function resolveActiveConversationId(
  activeConversationId: string | null,
  conversationIds: readonly string[],
  streamingConversationId: string | null = null,
): string | null {
  if (
    activeConversationId &&
    (conversationIds.includes(activeConversationId) ||
      (streamingConversationId !== null && streamingConversationId === activeConversationId))
  ) {
    return activeConversationId;
  }
  return conversationIds[0] ?? null;
}


