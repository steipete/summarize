import type { Api, Context, Model } from "@earendil-works/pi-ai";
import { DEFAULT_MINIMAX_BASE_URL, DEFAULT_OLLAMA_BASE_URL } from "../provider-registry.js";
import {
  createSyntheticModel,
  resolveBaseUrlOverride,
  tryGetModel,
  wantsImages,
} from "./shared.js";
import type { OpenAiClientConfig } from "./types.js";

export function resolveOpenAiModel({
  modelId,
  context,
  openaiConfig,
}: {
  modelId: string;
  context: Context;
  openaiConfig: OpenAiClientConfig;
}): Model<Api> {
  const allowImages = wantsImages(context);
  const base = tryGetModel("openai", modelId);
  const api = openaiConfig.useChatCompletions ? "openai-completions" : "openai-responses";
  const baseUrl = openaiConfig.baseURL ?? base?.baseUrl ?? "https://api.openai.com/v1";
  const headers = openaiConfig.isOpenRouter
    ? {
        ...(base?.headers ?? {}),
        "HTTP-Referer": "https://github.com/steipete/summarize",
        "X-Title": "summarize",
      }
    : openaiConfig.extraHeaders
      ? {
          ...(base?.headers ?? {}),
          ...openaiConfig.extraHeaders,
        }
      : base?.headers;
  return {
    ...(base ?? createSyntheticModel({ provider: "openai", modelId, api, baseUrl, allowImages })),
    api,
    baseUrl,
    ...(headers ? { headers } : {}),
  };
}

export function resolveMinimaxModel({
  modelId,
  openaiBaseUrlOverride,
}: {
  modelId: string;
  context: Context;
  openaiBaseUrlOverride?: string | null;
}): Model<Api> {
  const base = tryGetModel("minimax", modelId);
  const api = "openai-completions";
  const baseUrl = openaiBaseUrlOverride ?? DEFAULT_MINIMAX_BASE_URL;
  const fallback = createSyntheticModel({
    provider: "minimax",
    modelId,
    api,
    baseUrl,
    allowImages: false,
  });
  return {
    ...(base ?? fallback),
    api,
    baseUrl,
    reasoning: base?.reasoning ?? true,
    input: ["text"],
    // The catalog entry is Anthropic-native; constrain the OpenAI transport to MiniMax-documented fields.
    compat: {
      supportsStore: false,
      supportsDeveloperRole: false,
      supportsReasoningEffort: false,
      maxTokensField: "max_completion_tokens",
      supportsStrictMode: false,
      supportsLongCacheRetention: false,
    },
    ...(modelId.toLowerCase() === "minimax-m3" ? { contextWindow: 1_000_000 } : {}),
  };
}

export function resolveOpenAiCompatibleGatewayModel({
  provider,
  modelId,
  context,
  openaiConfig,
}: {
  provider: "zai" | "nvidia" | "minimax" | "ollama";
  modelId: string;
  context: Context;
  openaiConfig: OpenAiClientConfig;
}): Model<Api> {
  const api = "openai-completions";
  const override = openaiConfig.baseURL;
  if (provider === "minimax") {
    return resolveMinimaxModel({ modelId, context, openaiBaseUrlOverride: override });
  }
  const allowImages = wantsImages(context);
  if (provider === "ollama") {
    return createSyntheticModel({
      provider: "openai",
      modelId,
      api,
      baseUrl: override ?? DEFAULT_OLLAMA_BASE_URL,
      allowImages,
    });
  }
  // NVIDIA uses the OpenAI catalog. Z.AI has its own catalog entries.
  const catalog = provider === "zai" ? "zai" : "openai";
  const base = tryGetModel(catalog, modelId);
  const baseUrl =
    override ??
    base?.baseUrl ??
    (provider === "zai" ? "https://api.z.ai/api/paas/v4" : "https://integrate.api.nvidia.com/v1");
  return {
    ...(base ?? createSyntheticModel({ provider: catalog, modelId, api, baseUrl, allowImages })),
    api,
    baseUrl,
    input: allowImages ? ["text", "image"] : ["text"],
  };
}

export function resolveXaiModel({
  modelId,
  context,
  xaiBaseUrlOverride,
}: {
  modelId: string;
  context: Context;
  xaiBaseUrlOverride?: string | null;
}): Model<Api> {
  const base = tryGetModel("xai", modelId);
  const override = resolveBaseUrlOverride(xaiBaseUrlOverride);
  if (base) return override ? { ...base, baseUrl: override } : base;
  return createSyntheticModel({
    provider: "xai",
    modelId,
    api: "openai-completions",
    baseUrl: override ?? "https://api.x.ai/v1",
    allowImages: wantsImages(context),
  });
}

export function resolveGoogleModel({
  modelId,
  context,
  googleBaseUrlOverride,
}: {
  modelId: string;
  context: Context;
  googleBaseUrlOverride?: string | null;
}): Model<Api> {
  const base = tryGetModel("google", modelId);
  const override = resolveBaseUrlOverride(googleBaseUrlOverride);
  if (base) return override ? { ...base, baseUrl: override } : base;
  return createSyntheticModel({
    provider: "google",
    modelId,
    api: "google-generative-ai",
    baseUrl: override ?? "https://generativelanguage.googleapis.com/v1beta",
    allowImages: wantsImages(context),
  });
}

export function resolveAnthropicModel({
  modelId,
  context,
  anthropicBaseUrlOverride,
}: {
  modelId: string;
  context: Context;
  anthropicBaseUrlOverride?: string | null;
}): { model: Model<Api>; isSyntheticCustomGateway: boolean } {
  const base = tryGetModel("anthropic", modelId);
  const override = resolveBaseUrlOverride(anthropicBaseUrlOverride);
  if (base)
    return {
      model: override ? { ...base, baseUrl: override } : base,
      isSyntheticCustomGateway: false,
    };
  return {
    model: createSyntheticModel({
      provider: "anthropic",
      modelId,
      api: "anthropic-messages",
      baseUrl: override ?? "https://api.anthropic.com",
      allowImages: wantsImages(context),
    }),
    isSyntheticCustomGateway: override !== null,
  };
}
