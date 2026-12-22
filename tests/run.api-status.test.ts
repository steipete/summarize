import { describe, expect, it } from "vitest";
import { resolveRunApiStatus } from "../src/application/api-status.js";

describe("run API status", () => {
  it("projects provider and extraction runtime state without CLI selection fields", () => {
    const env = {
      OPENAI_API_KEY: "openai",
      OPENROUTER_API_KEY: "openrouter",
      GEMINI_API_KEY: "google",
      ANTHROPIC_API_KEY: "anthropic",
      NVIDIA_API_KEY: "nvidia",
      ZAI_API_KEY: "zai",
      MINIMAX_API_KEY: "minimax",
      FIRECRAWL_API_KEY: "firecrawl",
      APIFY_API_TOKEN: "apify",
      FAL_KEY: "fal",
      GROQ_API_KEY: "groq",
      ASSEMBLYAI_API_KEY: "assembly",
      DEEPGRAM_API_KEY: "deepgram",
      ELEVENLABS_API_KEY: "eleven",
    };
    const status = resolveRunApiStatus(env, null);

    expect(status).toMatchObject({
      apiKey: "openai",
      openrouterApiKey: "openrouter",
      googleApiKey: "google",
      anthropicApiKey: "anthropic",
      nvidiaApiKey: "nvidia",
      zaiApiKey: "zai",
      minimaxApiKey: "minimax",
      firecrawlApiKey: "firecrawl",
      apifyToken: "apify",
      falApiKey: "fal",
      groqApiKey: "groq",
      assemblyaiApiKey: "assembly",
      deepgramApiKey: "deepgram",
      elevenlabsApiKey: "eleven",
    });
    expect(status).not.toHaveProperty("cliAvailability");
    expect(status).not.toHaveProperty("envForAuto");
  });
  it("uses alternate names, configured defaults and the explicit downloader", () => {
    const env = {
      GOOGLE_GENERATIVE_AI_API_KEY: "google",
      Z_AI_API_KEY: "zai",
      NGC_API_KEY: "nvidia",
      XAI_API_KEY: "xai",
      YT_DLP_PATH: "/custom/yt-dlp",
      YT_DLP_COOKIES_FROM_BROWSER: "firefox",
    };
    expect(resolveRunApiStatus(env, null)).toMatchObject({
      googleApiKey: "google",
      googleConfigured: true,
      zaiApiKey: "zai",
      nvidiaApiKey: "nvidia",
      xaiApiKey: "xai",
      minimaxBaseUrl: "https://api.minimax.io/v1",
      ytDlpPath: "/custom/yt-dlp",
      ytDlpCookiesFromBrowser: "firefox",
    });
    expect(
      resolveRunApiStatus(
        {
          ...env,
          GEMINI_API_KEY: "",
          NVIDIA_API_KEY: "  ",
          GROQ_API_KEY: "  ",
          SUMMARIZE_YT_DLP_COOKIES_FROM_BROWSER: "chrome",
        },
        null,
      ),
    ).toMatchObject({
      googleApiKey: "",
      googleConfigured: false,
      nvidiaApiKey: "",
      groqApiKey: null,
      ytDlpCookiesFromBrowser: "chrome",
    });
  });

  it.each([
    [true, "router", "openai", "router", "router"],
    [true, undefined, " openai ", "openai", "openai"],
    [true, " ", "openai", "", "openai"],
    [false, "router", undefined, null, "router"],
  ] as const)(
    "selects credentials with OpenRouter endpoint=%s and router key=%s",
    (router, explicit, primary, effective, fallback) => {
      const status = resolveRunApiStatus(
        {
          OPENAI_BASE_URL: router ? "https://openrouter.ai/api/v1" : undefined,
          OPENROUTER_API_KEY: explicit,
          OPENAI_API_KEY: primary,
        },
        null,
      );
      expect(status.apiKey).toBe(effective);
      expect(status.openrouterApiKey).toBe(fallback);
      expect(status.openaiApiKey).toBe(primary?.trim() ?? null);
    },
  );

  it("uses configured endpoints when environment values are missing or blank", () => {
    const state = resolveRunApiStatus(
      {
        OPENAI_BASE_URL: "https://custom-openai.com",
        GOOGLE_BASE_URL: "https://custom-google.com",
        Z_AI_BASE_URL: "   ",
      },
      {
        nvidia: { baseUrl: "https://custom-nvidia.com" },
        minimax: { baseUrl: "https://custom-minimax.com/v1" },
        zai: { baseUrl: "https://api.zhipuai.cn/paas/v4" },
      },
    );
    expect(state.providerBaseUrls).toMatchObject({
      openai: "https://custom-openai.com",
      google: "https://custom-google.com",
    });
    expect(state.nvidiaBaseUrl).toBe("https://custom-nvidia.com");
    expect(state.minimaxBaseUrl).toBe("https://custom-minimax.com/v1");
    expect(state.zaiBaseUrl).toBe("https://api.zhipuai.cn/paas/v4");
  });
});
