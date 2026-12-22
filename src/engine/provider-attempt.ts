import { parseGatewayStyleModelId } from "../llm/model-id.js";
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
  const { provider } = parseGatewayStyleModelId(attempt.llmModelId);
  return {
    ...attempt,
    ...resolveProviderOpenAiOverrides({
      provider,
      runtime,
      baseUrlOverride: attempt.openaiBaseUrlOverride,
    }),
  };
}
