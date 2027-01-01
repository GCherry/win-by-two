import { useQuery } from '@tanstack/react-query';
import { llmSettingsQueryOptions } from '@wb2/core/hooks';
import { ArrowUpRight, X } from 'lucide-react';
import { useEffect } from 'react';
import { useShellPreferences, wb2Client } from '../../../app/providers.js';
import { useAskWb2SessionActions } from '../AskWb2SessionProvider.js';
import { ConversationHistoryPanel } from './ConversationHistoryPanel.js';
import { NoLlmPanel } from './NoLlmPanel.js';

export function AskWb2Drawer() {
  const { isAskDrawerOpen, closeAskDrawer, setActiveNav } = useShellPreferences();
  const { startAskStream } = useAskWb2SessionActions();
  const llmQuery = useQuery(llmSettingsQueryOptions(wb2Client));
  const isLlmReady = Boolean(llmQuery.data?.ready && llmQuery.data.activeProvider !== 'none');

  useEffect(() => {
    if (!isAskDrawerOpen) {
      return undefined;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        closeAskDrawer();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isAskDrawerOpen, closeAskDrawer]);

  if (!isAskDrawerOpen) {
    return null;
  }

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end"
      role="dialog"
      aria-modal="true"
      aria-label="Ask WB2 Conversation Drawer"
      data-testid="ask-wb2-drawer"
    >
      {/* Backdrop */}
      <button
        type="button"
        aria-label="Close Ask WB2 drawer backdrop"
        onClick={closeAskDrawer}
        className="fixed inset-0 bg-invert/60 transition-opacity duration-200 motion-reduce:transition-none"
      />

      {/* Slide-over panel */}
      <aside className="relative z-10 w-full max-w-2xl h-full bg-bg border-l border-line shadow-2xl flex flex-col transition-transform duration-200 ease-out motion-reduce:transition-none">
        <header className="px-5 py-4 border-b border-line bg-surface flex items-center justify-between gap-3">
          <div>
            <h2 className="display-type text-2xl text-ink">Ask WB2</h2>
            <p className="text-xs text-muted">
              {isLlmReady
                ? `Streaming via ${llmQuery.data?.activeProvider}${llmQuery.data?.activeModel ? ` (${llmQuery.data.activeModel})` : ''} with local SQLite provenance`
                : 'No-LLM benchmark prompts & local SQLite Conversation history'}
            </p>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setActiveNav('ask-wb2')}
              className="min-h-8 px-3 py-1 rounded-xl border border-line-strong bg-surface-2 text-ink text-xs font-bold inline-flex items-center gap-1 hover:bg-bg transition"
            >
              <span>Full View</span>
              <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
            <button
              type="button"
              aria-label="Close Ask WB2 drawer"
              onClick={closeAskDrawer}
              className="min-h-8 min-w-8 p-1.5 rounded-xl border border-line-strong bg-surface text-ink hover:bg-surface-2 transition"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
        </header>

        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          <NoLlmPanel compact onAskPrompt={(prompt) => void startAskStream(prompt)} />
          <ConversationHistoryPanel compact />
        </div>
      </aside>
    </div>
  );
}
