import { randomUUID } from 'node:crypto';
import { asc, desc, eq, sql } from 'drizzle-orm';
import {
  buildConversationContextWindow,
  compactConversationProvenance,
  CONVERSATION_CONTEXT_WINDOW_SIZE,
} from '@wb2/core/domain';
import type {
  AppendConversationMessageInput,
  ClearConversationsResponse,
  ConversationContextWindow,
  ConversationDetail,
  ConversationMessage,
  ConversationMessageProvenance,
  ConversationRole,
  ConversationSourceProvenance,
  ConversationSummary,
  CreateConversationInput,
  DataSourceId,
  QueryName,
  SyncConnectionState,
  TimeRange,
} from '@wb2/core/types';
import type { Wb2Database } from '../db/client.js';
import { conversationMessages, conversations } from '../db/schema.js';

const MAX_TITLE_LENGTH = 200;
const MAX_CONTENT_LENGTH = 20_000;
const PREVIEW_LENGTH = 120;

const VALID_ROLES: readonly ConversationRole[] = ['user', 'assistant'];
const VALID_QUERY_NAMES: readonly QueryName[] = [
  'recent-training',
  'muscle-balance',
  'exercise-progress',
  'recovery',
  'activity-balance',
  'body-trends',
  'rollup',
  'status',
];
const VALID_TIME_RANGES: readonly TimeRange[] = ['7D', '30D', '90D', 'YTD', 'All'];
const VALID_SYNC_STATES: readonly SyncConnectionState[] = [
  'connected',
  'syncing',
  'needs-reconnect',
  'disconnected',
  'error',
];

export class ConversationValidationError extends Error {
  readonly status: 400 | 404;

  constructor(message: string, status: 400 | 404 = 400) {
    super(message);
    this.name = 'ConversationValidationError';
    this.status = status;
  }
}

function validateSourceProvenance(
  raw: unknown,
  sourceKey: DataSourceId,
): ConversationSourceProvenance {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new ConversationValidationError(`metadata.sources.${sourceKey} must be an object`);
  }
  const obj = raw as Record<string, unknown>;
  if (!VALID_SYNC_STATES.includes(obj.state as SyncConnectionState)) {
    throw new ConversationValidationError(
      `metadata.sources.${sourceKey}.state has invalid sync state`,
    );
  }
  if (
    obj.lastSyncedAt !== undefined &&
    obj.lastSyncedAt !== null &&
    typeof obj.lastSyncedAt !== 'string'
  ) {
    throw new ConversationValidationError(
      `metadata.sources.${sourceKey}.lastSyncedAt must be a string or null`,
    );
  }
  if (obj.freshnessLabel !== undefined && typeof obj.freshnessLabel !== 'string') {
    throw new ConversationValidationError(
      `metadata.sources.${sourceKey}.freshnessLabel must be a string`,
    );
  }

  return {
    state: obj.state as SyncConnectionState,
    lastSyncedAt: (obj.lastSyncedAt ?? null) as string | null,
    ...(obj.freshnessLabel ? { freshnessLabel: obj.freshnessLabel } : {}),
  };
}

export function validateProvenanceMetadata(
  raw: unknown,
): ConversationMessageProvenance | null | undefined {
  if (raw === undefined) return undefined;
  if (raw === null) return null;
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    throw new ConversationValidationError('metadata must be an object or null');
  }

  const obj = raw as Record<string, unknown>;
  const candidate: ConversationMessageProvenance = {};

  if (obj.queries !== undefined) {
    if (
      !Array.isArray(obj.queries) ||
      !obj.queries.every((q) => VALID_QUERY_NAMES.includes(q as QueryName))
    ) {
      throw new ConversationValidationError('metadata.queries contains an invalid query name');
    }
    candidate.queries = obj.queries as QueryName[];
  }

  if (obj.windowRange !== undefined) {
    if (!VALID_TIME_RANGES.includes(obj.windowRange as TimeRange)) {
      throw new ConversationValidationError('metadata.windowRange is invalid');
    }
    candidate.windowRange = obj.windowRange as TimeRange;
  }

  if (obj.from !== undefined && obj.from !== null && typeof obj.from !== 'string') {
    throw new ConversationValidationError('metadata.from must be a string or null');
  }
  if (typeof obj.from === 'string') candidate.from = obj.from;

  if (obj.to !== undefined && obj.to !== null && typeof obj.to !== 'string') {
    throw new ConversationValidationError('metadata.to must be a string or null');
  }
  if (typeof obj.to === 'string') candidate.to = obj.to;

  if (obj.partialSource !== undefined) {
    if (typeof obj.partialSource !== 'boolean') {
      throw new ConversationValidationError('metadata.partialSource must be a boolean');
    }
    candidate.partialSource = obj.partialSource;
  }

  if (obj.provider !== undefined && obj.provider !== null && typeof obj.provider !== 'string') {
    throw new ConversationValidationError('metadata.provider must be a string or null');
  }
  if (typeof obj.provider === 'string') candidate.provider = obj.provider.slice(0, 80);

  if (obj.model !== undefined && obj.model !== null && typeof obj.model !== 'string') {
    throw new ConversationValidationError('metadata.model must be a string or null');
  }
  if (typeof obj.model === 'string') candidate.model = obj.model.slice(0, 120);

  if (obj.mode !== undefined && obj.mode !== null) {
    if (obj.mode !== 'tool-calling' && obj.mode !== 'snapshot-fallback') {
      throw new ConversationValidationError(
        'metadata.mode must be "tool-calling", "snapshot-fallback", or null',
      );
    }
    candidate.mode = obj.mode;
  }

  if (
    obj.fallbackReason !== undefined &&
    obj.fallbackReason !== null &&
    typeof obj.fallbackReason !== 'string'
  ) {
    throw new ConversationValidationError('metadata.fallbackReason must be a string or null');
  }
  if (typeof obj.fallbackReason === 'string') {
    candidate.fallbackReason = obj.fallbackReason.slice(0, 240);
  }

  if (obj.sources !== undefined) {
    if (!obj.sources || typeof obj.sources !== 'object' || Array.isArray(obj.sources)) {
      throw new ConversationValidationError('metadata.sources must be an object');
    }
    const rawSources = obj.sources as Record<string, unknown>;
    const cleanSources: Partial<Record<DataSourceId, ConversationSourceProvenance>> = {};
    for (const key of Object.keys(rawSources)) {
      if (key !== 'fitbod' && key !== 'google-health') {
        throw new ConversationValidationError(`Unsupported source key in metadata.sources: ${key}`);
      }
      if (rawSources[key] !== undefined) {
        cleanSources[key] = validateSourceProvenance(rawSources[key], key);
      }
    }
    candidate.sources = cleanSources;
  }

  return compactConversationProvenance(candidate);
}

export function validateAppendMessageInput(raw: unknown): AppendConversationMessageInput {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new ConversationValidationError('Message payload must be a JSON object');
  }
  const obj = raw as Record<string, unknown>;

  if (!VALID_ROLES.includes(obj.role as ConversationRole)) {
    throw new ConversationValidationError('role must be "user" or "assistant"');
  }
  if (typeof obj.content !== 'string') {
    throw new ConversationValidationError('content must be a string');
  }
  const trimmed = obj.content.trim();
  if (trimmed.length === 0) {
    throw new ConversationValidationError('content must not be empty');
  }
  if (trimmed.length > MAX_CONTENT_LENGTH) {
    throw new ConversationValidationError(
      `content must be at most ${MAX_CONTENT_LENGTH} characters`,
    );
  }

  const metadata = validateProvenanceMetadata(obj.metadata);
  return {
    role: obj.role as ConversationRole,
    content: trimmed,
    ...(metadata !== undefined ? { metadata } : {}),
  };
}

export function validateCreateConversationInput(raw: unknown): CreateConversationInput {
  if (raw === null || raw === undefined) {
    return {};
  }
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    throw new ConversationValidationError('Conversation payload must be a JSON object');
  }
  const obj = raw as Record<string, unknown>;
  const result: CreateConversationInput = {};

  if (obj.title !== undefined) {
    if (typeof obj.title !== 'string') {
      throw new ConversationValidationError('title must be a string');
    }
    const trimmed = obj.title.trim();
    if (trimmed.length > MAX_TITLE_LENGTH) {
      throw new ConversationValidationError(
        `title must be at most ${MAX_TITLE_LENGTH} characters`,
      );
    }
    if (trimmed.length > 0) {
      result.title = trimmed;
    }
  }

  if (obj.initialMessage !== undefined) {
    result.initialMessage = validateAppendMessageInput(obj.initialMessage);
  }

  return result;
}

function deriveTitle(input: CreateConversationInput): string {
  if (input.title && input.title.trim().length > 0) {
    return input.title.trim();
  }
  if (input.initialMessage) {
    const firstLine = input.initialMessage.content.split(/\r?\n/, 1)[0]?.trim() ?? '';
    if (firstLine.length > 0) {
      return firstLine.length > 80 ? `${firstLine.slice(0, 77)}...` : firstLine;
    }
  }
  return 'New Conversation';
}

function parseMetadataJson(raw: string | null): ConversationMessageProvenance | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as ConversationMessageProvenance;
    return compactConversationProvenance(parsed);
  } catch {
    return null;
  }
}

function rowToMessage(row: typeof conversationMessages.$inferSelect): ConversationMessage {
  return {
    id: row.id,
    conversationId: row.conversationId,
    role: row.role as ConversationRole,
    content: row.content,
    metadata: parseMetadataJson(row.metadataJson),
    createdAt: row.createdAt,
  };
}

function buildPreview(content: string | null | undefined): string | null {
  if (!content) return null;
  const normalized = content.replace(/\s+/g, ' ').trim();
  if (!normalized) return null;
  return normalized.length > PREVIEW_LENGTH
    ? `${normalized.slice(0, PREVIEW_LENGTH - 3)}...`
    : normalized;
}

export function listConversations(db: Wb2Database): ConversationSummary[] {
  const convRows = db
    .select()
    .from(conversations)
    .orderBy(desc(conversations.updatedAt), desc(conversations.createdAt), desc(sql`rowid`))
    .all();

  if (convRows.length === 0) {
    return [];
  }

  const allMessages = db
    .select()
    .from(conversationMessages)
    .orderBy(asc(conversationMessages.createdAt), asc(sql`rowid`))
    .all();

  const statsByConversation = new Map<
    string,
    { count: number; lastContent: string | null }
  >();
  for (const msg of allMessages) {
    const entry = statsByConversation.get(msg.conversationId);
    if (entry) {
      entry.count += 1;
      entry.lastContent = msg.content;
    } else {
      statsByConversation.set(msg.conversationId, {
        count: 1,
        lastContent: msg.content,
      });
    }
  }

  return convRows.map((row) => {
    const stats = statsByConversation.get(row.id);
    return {
      id: row.id,
      title: row.title,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      messageCount: stats?.count ?? 0,
      lastMessagePreview: buildPreview(stats?.lastContent),
    };
  });
}

export function getConversation(
  db: Wb2Database,
  id: string,
): ConversationDetail | null {
  const row = db
    .select()
    .from(conversations)
    .where(eq(conversations.id, id))
    .get();

  if (!row) {
    return null;
  }

  const messageRows = db
    .select()
    .from(conversationMessages)
    .where(eq(conversationMessages.conversationId, id))
    .orderBy(asc(conversationMessages.createdAt), asc(sql`rowid`))
    .all();

  return {
    id: row.id,
    title: row.title,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    messages: messageRows.map(rowToMessage),
  };
}

export function getConversationContextWindow(
  db: Wb2Database,
  id: string,
  maxMessages = CONVERSATION_CONTEXT_WINDOW_SIZE,
): ConversationContextWindow | null {
  const detail = getConversation(db, id);
  if (!detail) {
    return null;
  }
  return buildConversationContextWindow(detail.messages, maxMessages);
}

export function createConversation(
  db: Wb2Database,
  input: CreateConversationInput,
  now = new Date(),
): ConversationDetail {
  const id = randomUUID();
  const nowIso = now.toISOString();
  const title = deriveTitle(input);

  db.transaction((tx) => {
    tx.insert(conversations)
      .values({
        id,
        title,
        createdAt: nowIso,
        updatedAt: nowIso,
      })
      .run();

    if (input.initialMessage) {
      const compact = compactConversationProvenance(input.initialMessage.metadata);
      tx.insert(conversationMessages)
        .values({
          id: randomUUID(),
          conversationId: id,
          role: input.initialMessage.role,
          content: input.initialMessage.content,
          metadataJson: compact ? JSON.stringify(compact) : null,
          createdAt: nowIso,
        })
        .run();
    }
  });

  return getConversation(db, id)!;
}

export function appendConversationMessage(
  db: Wb2Database,
  conversationId: string,
  input: AppendConversationMessageInput,
  now = new Date(),
): ConversationMessage {
  const existing = db
    .select({ id: conversations.id })
    .from(conversations)
    .where(eq(conversations.id, conversationId))
    .get();

  if (!existing) {
    throw new ConversationValidationError(
      `Conversation not found: ${conversationId}`,
      404,
    );
  }

  const msgId = randomUUID();
  const nowIso = now.toISOString();
  const compact = compactConversationProvenance(input.metadata);

  db.transaction((tx) => {
    tx.insert(conversationMessages)
      .values({
        id: msgId,
        conversationId,
        role: input.role,
        content: input.content,
        metadataJson: compact ? JSON.stringify(compact) : null,
        createdAt: nowIso,
      })
      .run();

    tx.update(conversations)
      .set({ updatedAt: nowIso })
      .where(eq(conversations.id, conversationId))
      .run();
  });

  const inserted = db
    .select()
    .from(conversationMessages)
    .where(eq(conversationMessages.id, msgId))
    .get()!;

  return rowToMessage(inserted);
}

export function deleteConversation(db: Wb2Database, id: string): boolean {
  const result = db
    .delete(conversations)
    .where(eq(conversations.id, id))
    .run();
  return result.changes > 0;
}

export function clearAllConversations(db: Wb2Database): ClearConversationsResponse {
  const result = db.delete(conversations).run();
  return { deletedCount: result.changes };
}
