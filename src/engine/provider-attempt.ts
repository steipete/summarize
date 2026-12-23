import { parseModelForRequest } from "../llm/model-id.js";
import {
  resolveProviderOpenAiOverrides,
  type ProviderRuntimeBindings,
} from "../llm/provider-profile.js";
import type { ModelAttempt } from "./types.js";

export function applyProviderRuntimeToModelAttempt(
  attempt: ModelAttempt,
  runtime: ProviderRuntimeBindings,
): ModelAttempt {
  if (attempt.transport !== "native" || !attempt.llmModelId) return { ...attempt };
  const { provider, canonical } = parseModelForRequest(
    attempt.llmModelId,
    runtime.baseUrls.anthropic,
  );
  return {
    ...attempt,
    llmModelId: canonical,
    ...resolveProviderOpenAiOverrides({
      provider,
      runtime,
      baseUrlOverride: attempt.openaiBaseUrlOverride,
    }),
  };
}
