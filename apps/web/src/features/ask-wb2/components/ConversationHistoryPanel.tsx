import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  buildConversationContextWindow,
  CONVERSATION_CONTEXT_WINDOW_SIZE,
  formatConversationAsMarkdown,
  formatSyncFreshness,
} from '@wb2/core/domain';
import {
  appendConversationMessageMutationOptions,
  clearConversationsMutationOptions,
  conversationQueryOptions,
  conversationsQueryOptions,
  createConversationMutationOptions,
  deleteConversationMutationOptions,
  healthQueryOptions,
  llmSettingsQueryOptions,
  wb2Keys,
} from '@wb2/core/hooks';
import {
  AlertTriangle,
  Check,
  Copy,
  Database,
  MessageSquarePlus,
  Send,
  Square,
  Trash2,
} from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { useShellPreferences, wb2Client } from '../../../app/providers.js';
import { ProvenanceDisclosure } from './ProvenanceDisclosure.js';

async function copyMarkdownText(markdown: string): Promise<boolean> {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(markdown);
      return true;
    }
  } catch {
    // Ignore clipboard rejection in restricted environments
  }
  return false;
}

export interface ConversationHistoryPanelProps {
  compact?: boolean;
}

export function ConversationHistoryPanel({ compact = false }: ConversationHistoryPanelProps) {
  const {
    activeConversationId,
    setActiveConversationId,
    askStreamState,
    startAskStream,
    stopAskStream,
  } = useShellPreferences();
  const queryClient = useQueryClient();

  const [draftText, setDraftText] = useState('');
  const [confirmClearAll, setConfirmClearAll] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const listQuery = useQuery(conversationsQueryOptions(wb2Client));
  const healthQuery = useQuery(healthQueryOptions(wb2Client));
  const llmQuery = useQuery(llmSettingsQueryOptions(wb2Client));
  const llmSettings = llmQuery.data;
  const isLlmReady = Boolean(llmSettings?.ready && llmSettings.activeProvider !== 'none');

  const sources = healthQuery.data?.sources ?? [];
  const partialSourceWarning =
    sources.length === 2 &&
    sources.some((s) => s.state === 'connected') &&
    sources.some((s) => s.state !== 'connected');
  const missingSourceLabels = sources
    .filter((s) => s.state !== 'connected')
    .map((s) => s.label)
    .join(', ');

  const conversations = listQuery.data?.conversations ?? [];

  const resolvedActiveId =
    activeConversationId && conversations.some((c) => c.id === activeConversationId)
      ? activeConversationId
      : (conversations[0]?.id ?? null);

  const detailQuery = useQuery(conversationQueryOptions(wb2Client, resolvedActiveId));
  const activeDetail = detailQuery.data ?? null;

  const createMutation = useMutation({
    ...createConversationMutationOptions(wb2Client),
    onSuccess: async (created) => {
      setActiveConversationId(created.id);
      await queryClient.invalidateQueries({ queryKey: wb2Keys.conversations() });
    },
  });

  const appendMutation = useMutation({
    ...appendConversationMessageMutationOptions(wb2Client),
    onSuccess: async (_msg, variables) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: wb2Keys.conversations() }),
        queryClient.invalidateQueries({
          queryKey: wb2Keys.conversation(variables.conversationId),
        }),
      ]);
    },
  });

  const deleteMutation = useMutation({
    ...deleteConversationMutationOptions(wb2Client),
    onSuccess: async (_res, deletedId) => {
      if (resolvedActiveId === deletedId) {
        setActiveConversationId(null);
      }
      await queryClient.invalidateQueries({ queryKey: wb2Keys.conversations() });
    },
  });

  const clearMutation = useMutation({
    ...clearConversationsMutationOptions(wb2Client),
    onSuccess: async () => {
      setActiveConversationId(null);
      setConfirmClearAll(false);
      await queryClient.invalidateQueries({ queryKey: wb2Keys.conversations() });
    },
  });

  const isStreaming = Boolean(askStreamState?.active);
  const isMutating =
    isStreaming ||
    createMutation.isPending ||
    appendMutation.isPending ||
    deleteMutation.isPending ||
    clearMutation.isPending;

  const handleNewConversation = () => {
    createMutation.mutate({ title: 'New Conversation' });
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const trimmed = draftText.trim();
    if (!trimmed || isMutating) {
      return;
    }

    setDraftText('');
    if (isLlmReady) {
      await startAskStream(trimmed, resolvedActiveId);
      return;
    }

    if (!resolvedActiveId) {
      await createMutation.mutateAsync({
        initialMessage: { role: 'user', content: trimmed },
      });
    } else {
      await appendMutation.mutateAsync({
        conversationId: resolvedActiveId,
        message: { role: 'user', content: trimmed },
      });
    }
  };

  const handleCopyMarkdown = async () => {
    if (!activeDetail) return;
    const markdown = formatConversationAsMarkdown(activeDetail);
    await copyMarkdownText(markdown);
    setCopiedId(activeDetail.id);
  };

  const contextWindow = activeDetail
    ? buildConversationContextWindow(activeDetail.messages, CONVERSATION_CONTEXT_WINDOW_SIZE)
    : null;

  return (
    <section
      aria-label="Local Conversation History"
      className="rounded-[18px] border border-line bg-surface p-4 space-y-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-extrabold text-ink">Conversations</h2>
          <p className="text-xs text-muted num">
            Stored locally in SQLite · {conversations.length}{' '}
            {conversations.length === 1 ? 'thread' : 'threads'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={isMutating}
            onClick={handleNewConversation}
            className="min-h-8 px-2.5 py-1 rounded-xl border border-line-strong bg-surface-2 text-ink text-xs font-bold inline-flex items-center gap-1.5 hover:bg-bg transition disabled:opacity-50"
          >
            <MessageSquarePlus className="w-3.5 h-3.5" aria-hidden="true" />
            <span>New Conversation</span>
          </button>

          {conversations.length > 0 && !confirmClearAll && (
            <button
              type="button"
              disabled={isMutating}
              onClick={() => setConfirmClearAll(true)}
              className="min-h-8 px-2.5 py-1 rounded-xl border border-line-strong text-danger text-xs font-bold inline-flex items-center gap-1 hover:bg-danger-soft transition disabled:opacity-50"
            >
              <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Clear All</span>
            </button>
          )}

          {confirmClearAll && (
            <div className="inline-flex items-center gap-1.5">
              <button
                type="button"
                disabled={isMutating}
                onClick={() => clearMutation.mutate()}
                className="min-h-8 px-2.5 py-1 rounded-xl bg-danger text-invert-ink text-xs font-bold hover:opacity-90 transition disabled:opacity-50"
              >
                Confirm Clear All
              </button>
              <button
                type="button"
                onClick={() => setConfirmClearAll(false)}
                className="min-h-8 px-2.5 py-1 rounded-xl border border-line-strong text-xs font-semibold text-muted hover:text-ink transition"
              >
                Cancel
              </button>
            </div>
          )}
        </div>
      </div>

      {isLlmReady && partialSourceWarning && (
        <div
          role="note"
          data-testid="partial-source-notice"
          className="rounded-xl border border-line bg-accent-2-soft px-3 py-2 text-xs text-ink flex items-start gap-2"
        >
          <AlertTriangle className="w-4 h-4 text-accent-2 shrink-0 mt-0.5" aria-hidden="true" />
          <span>
            Partial-source mode: <strong>{missingSourceLabels}</strong> is not currently connected.
            Ask WB2 will answer from your available cached data and note what is missing.
          </span>
        </div>
      )}

      <div
        className={`grid gap-4 ${compact ? 'grid-cols-1' : 'grid-cols-1 lg:grid-cols-12'}`}
      >
        {/* Conversation List */}
        <div className={`${compact ? '' : 'lg:col-span-5'} space-y-2`}>
          {listQuery.isLoading && (
            <div className="h-24 rounded-xl border border-line bg-surface-2 animate-pulse" />
          )}

          {!listQuery.isLoading && conversations.length === 0 && (
            <div className="rounded-xl border border-dashed border-line-strong bg-bg p-4 text-xs text-muted">
              No saved Conversations yet. Click <strong>New Conversation</strong> or{' '}
              {isLlmReady ? 'ask a question below' : 'save a prompt below'} to start a local SQLite
              thread.
            </div>
          )}

          {conversations.length > 0 && (
            <ul
              className="space-y-2 max-h-64 overflow-y-auto pr-1"
              aria-label="Saved Conversations"
            >
              {conversations.map((conv) => {
                const isSelected = conv.id === resolvedActiveId;
                return (
                  <li
                    key={conv.id}
                    className={`rounded-xl border p-2.5 flex items-start justify-between gap-2 transition ${
                      isSelected
                        ? 'border-accent bg-accent-soft'
                        : 'border-line bg-bg hover:bg-surface-2'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => setActiveConversationId(conv.id)}
                      aria-current={isSelected ? 'true' : undefined}
                      className="flex-1 text-left min-w-0"
                    >
                      <div className="text-xs font-bold text-ink truncate">{conv.title}</div>
                      <div className="text-[11px] text-muted mt-0.5 num">
                        {conv.messageCount} {conv.messageCount === 1 ? 'msg' : 'msgs'} ·{' '}
                        {formatSyncFreshness(conv.updatedAt)}
                      </div>
                      {conv.lastMessagePreview && (
                        <p className="text-[11px] text-muted mt-1 truncate">
                          {conv.lastMessagePreview}
                        </p>
                      )}
                    </button>

                    <button
                      type="button"
                      disabled={isMutating}
                      aria-label={`Delete Conversation ${conv.title}`}
                      onClick={() => deleteMutation.mutate(conv.id)}
                      className="shrink-0 min-h-7 min-w-7 p-1.5 rounded-lg text-muted hover:text-danger hover:bg-danger-soft transition disabled:opacity-50"
                    >
                      <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {/* Active Conversation Detail */}
        <div
          className={`${compact ? '' : 'lg:col-span-7'} rounded-xl border border-line bg-bg p-3 space-y-3 flex flex-col`}
        >
          {activeDetail ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-2">
                <div className="min-w-0">
                  <h3 className="text-xs font-extrabold text-ink truncate">{activeDetail.title}</h3>
                  {contextWindow && (
                    <p
                      data-testid="conversation-context-window"
                      className="text-[11px] text-muted num"
                    >
                      {contextWindow.truncatedCount > 0
                        ? `Context window: last ${contextWindow.messages.length} of ${contextWindow.totalMessages} messages`
                        : `Context window: ${contextWindow.totalMessages} / ${contextWindow.maxMessages} messages`}
                    </p>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => void handleCopyMarkdown()}
                  className="min-h-8 px-2.5 py-1 rounded-lg border border-line-strong bg-surface text-ink text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-surface-2 transition"
                >
                  {copiedId === activeDetail.id ? (
                    <Check className="w-3.5 h-3.5 text-ok" aria-hidden="true" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                  )}
                  <span>{copiedId === activeDetail.id ? 'Copied Markdown' : 'Copy Markdown'}</span>
                </button>
              </div>

              <div className="space-y-2.5 max-h-72 overflow-y-auto pr-1">
                {activeDetail.messages.length === 0 && !askStreamState ? (
                  <p className="text-xs text-muted py-4 text-center">
                    No messages in this Conversation yet.
                  </p>
                ) : (
                  activeDetail.messages.map((msg) => (
                    <article
                      key={msg.id}
                      className={`rounded-xl p-2.5 text-xs space-y-2 ${
                        msg.role === 'user'
                          ? 'bg-surface-2 text-ink'
                          : 'border border-line bg-surface text-ink'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold uppercase tracking-wider text-[10px] text-accent">
                          {msg.role === 'user' ? 'You' : 'Ask WB2'}
                        </span>
                        <span className="text-[10px] text-muted num">
                          {formatSyncFreshness(msg.createdAt)}
                        </span>
                      </div>
                      <p className="whitespace-pre-wrap leading-relaxed">{msg.content}</p>
                      <ProvenanceDisclosure metadata={msg.metadata} />
                    </article>
                  ))
                )}

                {askStreamState && (
                  <article
                    data-testid="streaming-assistant-message"
                    aria-live="polite"
                    className="rounded-xl p-2.5 text-xs space-y-2 border border-accent bg-surface text-ink"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-bold uppercase tracking-wider text-[10px] text-accent">
                        Ask WB2 {askStreamState.active ? '· Streaming…' : ''}
                      </span>
                      {askStreamState.fallbackReason && (
                        <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-accent-2-soft text-accent-2">
                          Snapshot fallback
                        </span>
                      )}
                    </div>
                    {askStreamState.toolSteps.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {askStreamState.toolSteps.map((step) => (
                          <span
                            key={step.callId}
                            className="inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-md bg-surface-2 text-muted"
                          >
                            <Database className="w-3 h-3 text-accent" aria-hidden="true" />
                            <span>{step.summary ?? step.tool}</span>
                          </span>
                        ))}
                      </div>
                    )}
                    {askStreamState.assistantText ? (
                      <p className="whitespace-pre-wrap leading-relaxed">
                        {askStreamState.assistantText}
                      </p>
                    ) : askStreamState.active ? (
                      <p className="text-muted italic">Querying local cache…</p>
                    ) : null}
                    {askStreamState.errorMessage && (
                      <p role="alert" className="text-danger font-semibold">
                        {askStreamState.errorMessage}
                      </p>
                    )}
                  </article>
                )}
              </div>
            </>
          ) : (
            <div className="space-y-3 py-4">
              {askStreamState ? (
                <article
                  data-testid="streaming-assistant-message"
                  aria-live="polite"
                  className="rounded-xl p-2.5 text-xs space-y-2 border border-accent bg-surface text-ink"
                >
                  <div className="font-bold uppercase tracking-wider text-[10px] text-accent">
                    Ask WB2 {askStreamState.active ? '· Streaming…' : ''}
                  </div>
                  <p className="whitespace-pre-wrap leading-relaxed">
                    {askStreamState.assistantText || 'Querying local cache…'}
                  </p>
                  {askStreamState.errorMessage && (
                    <p role="alert" className="text-danger font-semibold">
                      {askStreamState.errorMessage}
                    </p>
                  )}
                </article>
              ) : (
                <p className="text-xs text-muted text-center">
                  {isLlmReady
                    ? 'Ask a fitness question below to start a streamed Conversation.'
                    : 'Select a Conversation or compose a note below to begin.'}
                </p>
              )}
            </div>
          )}

          {/* Composer */}
          <form onSubmit={(e) => void handleSubmit(e)} className="pt-2 border-t border-line space-y-2">
            <label
              htmlFor={`ask-wb2-note-${compact ? 'drawer' : 'view'}`}
              className="visually-hidden"
            >
              {isLlmReady
                ? 'Ask WB2 a fitness question'
                : 'Save prompt or note to Conversation'}
            </label>
            <div className="flex items-center gap-2">
              <input
                id={`ask-wb2-note-${compact ? 'drawer' : 'view'}`}
                type="text"
                value={draftText}
                onChange={(e) => setDraftText(e.target.value)}
                placeholder={
                  isLlmReady
                    ? `Ask ${llmSettings?.activeProvider} about your workouts, recovery, or PRs…`
                    : 'Save a question or training note to SQLite…'
                }
                className="flex-1 min-w-0 min-h-9 px-3 py-1.5 rounded-xl border border-line-strong bg-surface text-xs text-ink placeholder:text-muted"
              />
              {isStreaming ? (
                <button
                  type="button"
                  onClick={stopAskStream}
                  className="min-h-9 px-3 py-1.5 rounded-xl bg-danger text-invert-ink text-xs font-bold inline-flex items-center gap-1.5 hover:opacity-90 transition"
                >
                  <Square className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Stop</span>
                </button>
              ) : (
                <button
                  type="submit"
                  disabled={isMutating || draftText.trim().length === 0}
                  className="min-h-9 px-3 py-1.5 rounded-xl bg-accent text-accent-ink text-xs font-bold inline-flex items-center gap-1.5 hover:opacity-90 transition disabled:opacity-50"
                >
                  <Send className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{isLlmReady ? 'Ask' : 'Save'}</span>
                </button>
              )}
            </div>
          </form>
        </div>
      </div>
    </section>
  );
}
