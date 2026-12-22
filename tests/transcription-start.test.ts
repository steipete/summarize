import { describe, expect, it, vi } from "vitest";
import { resolveTranscriptionConfig } from "../packages/core/src/content/transcript/transcription-config.js";
import { ASSEMBLYAI_TRANSCRIPTION_MODEL_ID } from "../packages/core/src/transcription/whisper/assemblyai.js";

const whisperMock = vi.hoisted(() => ({
  ELEVENLABS_DIARIZATION_MODEL: "scribe_v2",
  isWhisperCppReady: vi.fn(),
  resolveWhisperCppModelNameForDisplay: vi.fn(),
}));

vi.mock("../packages/core/src/transcription/whisper.js", () => whisperMock);

import { resolveTranscriptionStartInfo } from "../packages/core/src/content/transcript/providers/transcription-start.js";

describe("transcription configuration", () => {
  it("applies nested keys before direct keys, then the selected environment", () => {
    const env = {
      GROQ_API_KEY: " env ",
      ASSEMBLYAI_API_KEY: " env ",
      ELEVENLABS_API_KEY: " env ",
      DEEPGRAM_API_KEY: " env ",
      OPENAI_API_KEY: " env ",
      FAL_KEY: " env ",
      GEMINI_API_KEY: "  ",
      GOOGLE_GENERATIVE_AI_API_KEY: " preferred ",
      GOOGLE_API_KEY: " alternate ",
    };
    const resolved = resolveTranscriptionConfig({
      env: { GROQ_API_KEY: "ignored" },
      transcription: { env, groqApiKey: " nested ", openaiApiKey: " ", falApiKey: null },
      groqApiKey: "direct",
      assemblyaiApiKey: " direct ",
      openaiApiKey: "direct",
      falApiKey: "direct",
    });
    expect(resolved).toMatchObject({
      groqApiKey: "nested",
      assemblyaiApiKey: "direct",
      deepgramApiKey: "env",
      elevenlabsApiKey: "env",
      geminiApiKey: "preferred",
      openaiApiKey: "env",
      falApiKey: "direct",
    });
  });
});

describe("transcription startup", () => {
  it("reports unknown when nothing is available", async () => {
    whisperMock.isWhisperCppReady.mockResolvedValue(false);
    whisperMock.resolveWhisperCppModelNameForDisplay.mockResolvedValue(null);

    const startInfo = await resolveTranscriptionStartInfo({
      env: {},
      groqApiKey: null,
      openaiApiKey: null,
      falApiKey: null,
    });

    expect(startInfo.availability.hasAnyProvider).toBe(false);
    expect(startInfo.providerHint).toBe("unknown");
    expect(startInfo.modelId).toBeNull();
  });

  it("prefers ONNX when configured + selected", async () => {
    whisperMock.isWhisperCppReady.mockResolvedValue(false);
    whisperMock.resolveWhisperCppModelNameForDisplay.mockResolvedValue(null);

    const startInfo = await resolveTranscriptionStartInfo({
      env: {
        SUMMARIZE_TRANSCRIBER: "parakeet",
        SUMMARIZE_ONNX_PARAKEET_CMD: "printf 'ok'",
      },
      groqApiKey: null,
      openaiApiKey: null,
      falApiKey: null,
    });

    expect(startInfo.availability.onnxReady).toBe(true);
    expect(startInfo.providerHint).toBe("onnx");
    expect(startInfo.modelId).toBe("onnx/parakeet");
  });

  it("reports the actual custom endpoint transcription model", async () => {
    whisperMock.isWhisperCppReady.mockResolvedValue(false);
    const info = await resolveTranscriptionStartInfo({
      env: { OPENAI_WHISPER_BASE_URL: "https://proxy.example/v1" },
      openaiApiKey: "test",
    });
    expect(info.modelId).toBe("whisper-1");
  });

  it("auto diarization requires ElevenLabs and advertises only Scribe", async () => {
    const options = { env: {}, openaiApiKey: "test", diarization: "auto" as const };
    expect(await resolveTranscriptionStartInfo(options)).toMatchObject({
      providerHint: "unknown",
      modelId: null,
    });
    expect(
      await resolveTranscriptionStartInfo({
        ...options,
        transcription: { elevenlabsApiKey: "test" },
      }),
    ).toMatchObject({ providerHint: "elevenlabs", modelId: "elevenlabs/scribe_v2" });
  });

  it("reports openai->fal when both keys present", async () => {
    whisperMock.isWhisperCppReady.mockResolvedValue(false);
    whisperMock.resolveWhisperCppModelNameForDisplay.mockResolvedValue(null);

    const startInfo = await resolveTranscriptionStartInfo({
      env: {},
      groqApiKey: null,
      openaiApiKey: "OPENAI",
      falApiKey: "FAL",
    });

    expect(startInfo.availability.hasAnyProvider).toBe(true);
    expect(startInfo.providerHint).toBe("openai->fal");
    expect(startInfo.modelId).toBe("gpt-transcribe->fal-ai/wizper");
  });

  it("reports Gemini when only a Gemini key is present", async () => {
    whisperMock.isWhisperCppReady.mockResolvedValue(false);
    whisperMock.resolveWhisperCppModelNameForDisplay.mockResolvedValue(null);

    const startInfo = await resolveTranscriptionStartInfo({
      env: {},
      groqApiKey: null,
      geminiApiKey: "GEMINI",
      openaiApiKey: null,
      falApiKey: null,
    });

    expect(startInfo.availability.hasAnyProvider).toBe(true);
    expect(startInfo.availability.hasGemini).toBe(true);
    expect(startInfo.providerHint).toBe("gemini");
    expect(startInfo.modelId).toBe("google/gemini-2.5-flash");
  });

  it("reports AssemblyAI when only an AssemblyAI key is present", async () => {
    whisperMock.isWhisperCppReady.mockResolvedValue(false);
    whisperMock.resolveWhisperCppModelNameForDisplay.mockResolvedValue(null);

    const startInfo = await resolveTranscriptionStartInfo({
      env: {},
      groqApiKey: null,
      assemblyaiApiKey: "AAI",
      openaiApiKey: null,
      falApiKey: null,
    });

    expect(startInfo.availability.hasAnyProvider).toBe(true);
    expect(startInfo.availability.hasAssemblyAi).toBe(true);
    expect(startInfo.providerHint).toBe("assemblyai");
    expect(startInfo.modelId).toBe(ASSEMBLYAI_TRANSCRIPTION_MODEL_ID);
  });

  it("reports Deepgram when only a Deepgram key is present", async () => {
    whisperMock.isWhisperCppReady.mockResolvedValue(false);
    whisperMock.resolveWhisperCppModelNameForDisplay.mockResolvedValue(null);

    const startInfo = await resolveTranscriptionStartInfo({
      env: {},
      groqApiKey: null,
      deepgramApiKey: "DG",
      openaiApiKey: null,
      falApiKey: null,
    });

    expect(startInfo.availability.hasAnyProvider).toBe(true);
    expect(startInfo.availability.hasDeepgram).toBe(true);
    expect(startInfo.providerHint).toBe("deepgram");
    expect(startInfo.modelId).toBe("deepgram/nova-3");
  });

  it("reports groq->assemblyai->gemini->openai when all preferred cloud fallbacks exist", async () => {
    whisperMock.isWhisperCppReady.mockResolvedValue(false);
    whisperMock.resolveWhisperCppModelNameForDisplay.mockResolvedValue(null);

    const startInfo = await resolveTranscriptionStartInfo({
      env: {},
      groqApiKey: "GROQ",
      assemblyaiApiKey: "AAI",
      geminiApiKey: "GEMINI",
      openaiApiKey: "OPENAI",
      falApiKey: null,
    });

    expect(startInfo.providerHint).toBe("groq->assemblyai->gemini->openai");
    expect(startInfo.modelId).toBe(
      `groq/whisper-large-v3-turbo->${ASSEMBLYAI_TRANSCRIPTION_MODEL_ID}->google/gemini-2.5-flash->gpt-transcribe`,
    );
  });

  it("reports cpp when whisper.cpp is ready", async () => {
    whisperMock.isWhisperCppReady.mockResolvedValue(true);
    whisperMock.resolveWhisperCppModelNameForDisplay.mockResolvedValue("tiny.en");

    const startInfo = await resolveTranscriptionStartInfo({
      env: {},
      groqApiKey: null,
      openaiApiKey: null,
      falApiKey: null,
    });

    expect(startInfo.availability.hasAnyProvider).toBe(true);
    expect(startInfo.providerHint).toBe("cpp");
    expect(startInfo.modelId).toBe("tiny.en");
  });

  it("passes resolved transcription env through to whisper.cpp helpers", async () => {
    whisperMock.isWhisperCppReady.mockResolvedValue(true);
    whisperMock.resolveWhisperCppModelNameForDisplay.mockResolvedValue("base");

    const effectiveEnv = {
      SUMMARIZE_WHISPER_CPP_BINARY: "/tmp/custom-whisper-cli",
      SUMMARIZE_WHISPER_CPP_MODEL_PATH: "/tmp/ggml-base.bin",
    };

    const startInfo = await resolveTranscriptionStartInfo({
      env: { SUMMARIZE_WHISPER_CPP_MODEL_PATH: "/tmp/ignored.bin" },
      transcription: { env: effectiveEnv },
      groqApiKey: null,
      openaiApiKey: null,
      falApiKey: null,
    });

    expect(whisperMock.isWhisperCppReady).toHaveBeenCalledWith(effectiveEnv);
    expect(whisperMock.resolveWhisperCppModelNameForDisplay).toHaveBeenCalledWith(effectiveEnv);
    expect(startInfo.modelId).toBe("base");
  });
});
