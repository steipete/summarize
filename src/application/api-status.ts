import { isOpenRouterBaseUrl, resolveConfiguredBaseUrl } from "@steipete/summarize-core";
import type { SummarizeConfig } from "../config.js";
import { GATEWAY_PROVIDER_PROFILES } from "../llm/provider-registry.js";
import type { RunApiStatus } from "../shared/run-api-status.js";
import { resolveExecutableInPath } from "./environment.js";

export function resolveRunApiStatus(
  env: Record<string, string | undefined>,
  config: SummarizeConfig | null,
): RunApiStatus {
  const baseUrl = (envValue: string | undefined, configValue: string | undefined) =>
    resolveConfiguredBaseUrl({ envValue, configValue });
  const openai = baseUrl(env.OPENAI_BASE_URL, config?.openai?.baseUrl);
  const nvidia = baseUrl(env.NVIDIA_BASE_URL, config?.nvidia?.baseUrl);
  const useRouter = openai !== null && isOpenRouterBaseUrl(openai);
  const openaiApiKey = env.OPENAI_API_KEY?.trim() ?? null;
  const routerKey = env.OPENROUTER_API_KEY?.trim();
  const openrouterApiKey = routerKey || (useRouter ? openaiApiKey : null) || null;
  const googleApiKey =
    (env.GEMINI_API_KEY ?? env.GOOGLE_GENERATIVE_AI_API_KEY ?? env.GOOGLE_API_KEY)?.trim() ?? null;
  const anthropicApiKey = env.ANTHROPIC_API_KEY?.trim() ?? null;
  const firecrawlApiKey = env.FIRECRAWL_API_KEY?.trim() ? env.FIRECRAWL_API_KEY : null;

  return {
    apiKey: useRouter ? (routerKey ?? openaiApiKey) : openaiApiKey,
    openrouterApiKey,
    openrouterConfigured: Boolean(openrouterApiKey),
    groqApiKey: env.GROQ_API_KEY?.trim() || null,
    assemblyaiApiKey: env.ASSEMBLYAI_API_KEY?.trim() || null,
    deepgramApiKey: env.DEEPGRAM_API_KEY?.trim() || null,
    elevenlabsApiKey: env.ELEVENLABS_API_KEY?.trim() || null,
    openaiApiKey,
    xaiApiKey: env.XAI_API_KEY?.trim() ?? null,
    googleApiKey,
    anthropicApiKey,
    zaiApiKey: (env.Z_AI_API_KEY ?? env.ZAI_API_KEY)?.trim() ?? null,
    zaiBaseUrl:
      baseUrl(env.Z_AI_BASE_URL ?? env.ZAI_BASE_URL, config?.zai?.baseUrl) ??
      GATEWAY_PROVIDER_PROFILES.zai.defaultBaseUrl,
    nvidiaApiKey: (env.NVIDIA_API_KEY ?? env.NGC_API_KEY)?.trim() ?? null,
    nvidiaBaseUrl: nvidia ?? GATEWAY_PROVIDER_PROFILES.nvidia.defaultBaseUrl,
    minimaxApiKey: env.MINIMAX_API_KEY?.trim() ?? null,
    minimaxBaseUrl:
      baseUrl(env.MINIMAX_BASE_URL, config?.minimax?.baseUrl) ??
      GATEWAY_PROVIDER_PROFILES.minimax.defaultBaseUrl,
    ollamaBaseUrl:
      baseUrl(env.OLLAMA_BASE_URL, config?.ollama?.baseUrl) ??
      GATEWAY_PROVIDER_PROFILES.ollama.defaultBaseUrl,
    firecrawlApiKey,
    firecrawlConfigured: firecrawlApiKey !== null,
    googleConfigured: Boolean(googleApiKey),
    anthropicConfigured: Boolean(anthropicApiKey),
    apifyToken: env.APIFY_API_TOKEN ?? null,
    ytDlpPath: env.YT_DLP_PATH?.trim() || resolveExecutableInPath("yt-dlp", env),
    ytDlpCookiesFromBrowser:
      (env.SUMMARIZE_YT_DLP_COOKIES_FROM_BROWSER ?? env.YT_DLP_COOKIES_FROM_BROWSER)?.trim() ||
      null,
    falApiKey: env.FAL_KEY ?? null,
    providerBaseUrls: {
      openai,
      nvidia,
      anthropic: baseUrl(env.ANTHROPIC_BASE_URL, config?.anthropic?.baseUrl),
      google: baseUrl(env.GOOGLE_BASE_URL ?? env.GEMINI_BASE_URL, config?.google?.baseUrl),
      xai: baseUrl(env.XAI_BASE_URL, config?.xai?.baseUrl),
    },
  };
}
