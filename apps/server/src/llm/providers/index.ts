import type { LlmProvider, LlmProviderDeps, ResolvedLlmRuntimeConfig } from '../types.js';
import { createAnthropicProvider } from './anthropic.js';
import { createGeminiProvider } from './gemini.js';
import { createOllamaProvider } from './ollama.js';
import { createOpenAiProvider } from './openai.js';

export { discoverOllamaModels } from './ollama.js';

export function createLlmProvider(
  config: ResolvedLlmRuntimeConfig,
  deps?: LlmProviderDeps,
): LlmProvider {
  switch (config.provider) {
    case 'ollama':
      return createOllamaProvider(config, deps);
    case 'openai':
    case 'openai-compatible':
      return createOpenAiProvider(config, deps);
    case 'anthropic':
      return createAnthropicProvider(config, deps);
    case 'gemini':
      return createGeminiProvider(config, deps);
  }
}
