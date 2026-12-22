import type { CliProvider } from "../config.js";
import type { LlmProvider } from "../llm/model-id.js";
import type { ModelRequestOptions } from "../llm/model-options.js";
import type { RequiredModelEnv } from "../llm/provider-registry.js";

export type ModelAttemptRequiredEnv = RequiredModelEnv;

export type ModelAttempt = {
  transport: "native" | "openrouter" | "cli";
  userModelId: string;
  llmModelId: string | null;
  openrouterProviders: string[] | null;
  forceOpenRouter: boolean;
  requiredEnv: ModelAttemptRequiredEnv;
  openaiBaseUrlOverride?: string | null;
  openaiApiKeyOverride?: string | null;
  forceChatCompletions?: boolean;
  requestOptions?: ModelRequestOptions;
  cliProvider?: CliProvider;
  cliModel?: string | null;
};

export type ModelMeta = {
  provider: LlmProvider | "cli";
  canonical: string;
};

export type SummaryAttemptResult = {
  summary: string;
  summaryEmitted: boolean;
  modelMeta: ModelMeta;
  maxOutputTokensForCall: number | null;
};
