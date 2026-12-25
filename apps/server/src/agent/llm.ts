import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import type { ReasoningEffort } from '@atoms-demo/shared';
import { env } from '../config.js';

type ProviderInstance = ReturnType<typeof createOpenAICompatible>;

const providerCache = new Map<ReasoningEffort, ProviderInstance>();

/**
 * Creates a cached OpenAI-compatible DeepSeek provider that reliably injects
 * `reasoning_effort` into the outgoing JSON request payload.
 */
function getDeepSeekProvider(effort: ReasoningEffort): ProviderInstance {
  const cached = providerCache.get(effort);
  if (cached) return cached;

  const customFetch: typeof fetch = async (input, init) => {
    if (init && typeof init.body === 'string') {
      try {
        const parsed = JSON.parse(init.body) as Record<string, unknown>;
        parsed.reasoning_effort = effort;
        return globalThis.fetch(input, {
          ...init,
          body: JSON.stringify(parsed),
        });
      } catch {
        // Non-JSON payload; pass through unchanged
      }
    }
    return globalThis.fetch(input, init);
  };

  const provider = createOpenAICompatible({
    name: 'deepseek',
    apiKey: env.deepseekApiKey,
    baseURL: env.deepseekBaseUrl,
    fetch: customFetch,
  });

  providerCache.set(effort, provider);
  return provider;
}

export function getDeepSeekModel(effort: ReasoningEffort = env.defaultReasoningEffort) {
  return getDeepSeekProvider(effort)(env.deepseekModel);
}
