import { describe, expect, it } from "vitest";
import { ASSEMBLYAI_TRANSCRIPTION_MODEL_ID } from "../packages/core/src/transcription/whisper/assemblyai.js";
import {
  buildCloudModelIdChain,
  buildCloudProviderHint,
  cloudProviderLabel,
  formatCloudFallbackTargets,
  resolveCloudProviderOrder,
} from "../packages/core/src/transcription/whisper/cloud-providers.js";

describe("transcription/whisper cloud providers", () => {
  it("resolves cloud provider order from configured keys", () => {
    expect(
      resolveCloudProviderOrder({
        assemblyaiApiKey: "AAI",
        geminiApiKey: "GEMINI",
        openaiApiKey: "OPENAI",
        falApiKey: "FAL",
        deepgramApiKey: "DEEPGRAM",
        openrouterApiKey: "OPENROUTER",
      }),
    ).toEqual(["assemblyai", "gemini", "openai", "fal", "deepgram", "openrouter"]);
  });

  it("formats provider labels for fallback notes", () => {
    expect(cloudProviderLabel("openai", false)).toBe("Whisper/OpenAI");
    expect(formatCloudFallbackTargets(["assemblyai", "gemini", "openai"])).toBe(
      "AssemblyAI/Gemini/OpenAI",
    );
  });

  it("builds provider and model chains from availability", () => {
    expect(
      buildCloudProviderHint({
        hasAssemblyAi: true,
        hasGemini: true,
        hasOpenai: true,
        hasFal: false,
        hasDeepgram: false,
      }),
    ).toBe("assemblyai->gemini->openai");

    expect(
      buildCloudModelIdChain({
        availability: {
          hasAssemblyAi: true,
          hasGemini: true,
          hasOpenai: true,
          hasFal: true,
          hasDeepgram: true,
          hasOpenRouter: true,
        },
        geminiModelId: "gemini-2.5-flash",
        deepgramModelId: "nova-3",
        openrouterModelId: "openai/whisper-large-v3-turbo",
      }),
    ).toBe(
      `${ASSEMBLYAI_TRANSCRIPTION_MODEL_ID}->google/gemini-2.5-flash->whisper-1->fal-ai/wizper->deepgram/nova-3->openrouter/openai/whisper-large-v3-turbo`,
    );
  });

  it("returns null chains when no cloud providers are available", () => {
    expect(
      buildCloudProviderHint({
        hasAssemblyAi: false,
        hasGemini: false,
        hasOpenai: false,
        hasFal: false,
        hasDeepgram: false,
      }),
    ).toBeNull();

    expect(
      buildCloudModelIdChain({
        availability: {
          hasAssemblyAi: false,
          hasGemini: false,
          hasOpenai: false,
          hasFal: false,
          hasDeepgram: false,
        },
        geminiModelId: "gemini-2.5-flash",
        deepgramModelId: "nova-3",
      }),
    ).toBeNull();
  });
});
