import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  createConversationMutationOptions,
  wb2Keys,
} from '@wb2/core/hooks';
import type { BenchmarkQuestionChip } from '@wb2/core/types';
import { useShellPreferences, wb2Client } from '../../app/providers.js';
import { ConversationHistoryPanel } from './components/ConversationHistoryPanel.js';
import { NoLlmPanel } from './components/NoLlmPanel.js';

export function AskWb2View() {
  const { setActiveConversationId, startAskStream } = useShellPreferences();
  const queryClient = useQueryClient();

  const createFromChipMutation = useMutation({
    ...createConversationMutationOptions(wb2Client),
    onSuccess: async (created) => {
      setActiveConversationId(created.id);
      await queryClient.invalidateQueries({ queryKey: wb2Keys.conversations() });
    },
  });

  const handleSavePrompt = (chip: BenchmarkQuestionChip) => {
    createFromChipMutation.mutate({
      title: chip.label,
      initialMessage: {
        role: 'user',
        content: chip.prompt,
        metadata: {
          queries: [chip.queryHint],
        },
      },
    });
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-0.5">
          <h1 className="display-type text-3xl text-ink">Ask WB2</h1>
          <p className="text-xs text-muted">
            Cache-first fitness Q&amp;A prompts, in-app streaming AI providers, and local SQLite
            Conversation history.
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        <div className="xl:col-span-5">
          <NoLlmPanel
            onSavePrompt={handleSavePrompt}
            onAskPrompt={(prompt) => void startAskStream(prompt)}
          />
        </div>
        <div className="xl:col-span-7">
          <ConversationHistoryPanel />
        </div>
      </div>
    </div>
  );
}
