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
  wb2Keys,
} from '@wb2/core/hooks';
import type { ConversationMessageProvenance } from '@wb2/core/types';
import { Check, Copy, MessageSquarePlus, Send, Trash2 } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { useShellPreferences, wb2Client } from '../../../app/providers.js';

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

function summarizeMetadata(metadata: ConversationMessageProvenance): string {
  const parts: string[] = [];
  if (metadata.queries && metadata.queries.length > 0) {
    parts.push(`Queries: ${metadata.queries.join(', ')}`);
  }
  if (metadata.windowRange) {
    parts.push(`Range: ${metadata.windowRange}`);
  }
  if (metadata.partialSource) {
    parts.push('Partial source');
  }
  if (metadata.provider) {
    parts.push(
      metadata.model ? `${metadata.provider} (${metadata.model})` : metadata.provider,
    );
  }
  return parts.join(' · ');
}

export interface ConversationHistoryPanelProps {
  compact?: boolean;
}

export function ConversationHistoryPanel({ compact = false }: ConversationHistoryPanelProps) {
  const { activeConversationId, setActiveConversationId } = useShellPreferences();
  const queryClient = useQueryClient();

  const [draftText, setDraftText] = useState('');
  const [confirmClearAll, setConfirmClearAll] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const listQuery = useQuery(conversationsQueryOptions(wb2Client));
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

  const isMutating =
    createMutation.isPending ||
    appendMutation.isPending ||
    deleteMutation.isPending ||
    clearMutation.isPending;

  const handleNewConversation = () => {
    createMutation.mutate({ title: 'New Conversation' });
  };

  const handleSubmitNote = async (event: FormEvent) => {
    event.preventDefault();
    const trimmed = draftText.trim();
    if (!trimmed || isMutating) {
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
    setDraftText('');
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
              No saved Conversations yet. Click <strong>New Conversation</strong> or save a prompt
              below to start a local SQLite thread.
            </div>
          )}

          {conversations.length > 0 && (
            <ul className="space-y-2 max-h-64 overflow-y-auto pr-1" aria-label="Saved Conversations">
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

              <div className="space-y-2.5 max-h-64 overflow-y-auto pr-1">
                {activeDetail.messages.length === 0 ? (
                  <p className="text-xs text-muted py-4 text-center">
                    No messages in this Conversation yet.
                  </p>
                ) : (
                  activeDetail.messages.map((msg) => {
                    const summary = msg.metadata ? summarizeMetadata(msg.metadata) : '';
                    return (
                      <article
                        key={msg.id}
                        className={`rounded-xl p-2.5 text-xs space-y-1.5 ${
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
                        {summary && (
                          <div className="text-[10px] text-muted border-t border-line pt-1">
                            Data used: {summary}
                          </div>
                        )}
                      </article>
                    );
                  })
                )}
              </div>
            </>
          ) : (
            <div className="text-xs text-muted py-6 text-center">
              Select a Conversation or compose a note below to begin.
            </div>
          )}

          {/* Local note / prompt composer */}
          <form onSubmit={(e) => void handleSubmitNote(e)} className="pt-2 border-t border-line space-y-2">
            <label htmlFor={`ask-wb2-note-${compact ? 'drawer' : 'view'}`} className="visually-hidden">
              Save prompt or note to Conversation
            </label>
            <div className="flex items-center gap-2">
              <input
                id={`ask-wb2-note-${compact ? 'drawer' : 'view'}`}
                type="text"
                value={draftText}
                onChange={(e) => setDraftText(e.target.value)}
                placeholder="Save a question or training note to SQLite…"
                className="flex-1 min-w-0 min-h-9 px-3 py-1.5 rounded-xl border border-line-strong bg-surface text-xs text-ink placeholder:text-muted"
              />
              <button
                type="submit"
                disabled={isMutating || draftText.trim().length === 0}
                className="min-h-9 px-3 py-1.5 rounded-xl bg-accent text-accent-ink text-xs font-bold inline-flex items-center gap-1.5 hover:opacity-90 transition disabled:opacity-50"
              >
                <Send className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Save</span>
              </button>
            </div>
          </form>
        </div>
      </div>
    </section>
  );
}
