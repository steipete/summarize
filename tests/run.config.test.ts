import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createRunConfigInput, resolveConfigState } from "../src/application/config-state.js";

function resolveTestConfigState(programOpts: Record<string, unknown>) {
  return resolveConfigState({
    envForRun: { HOME: mkdtempSync(join(tmpdir(), "summarize-run-config-")) },
    input: createRunConfigInput({
      fast: programOpts.fast === true,
      serviceTierRaw: typeof programOpts.serviceTier === "string" ? programOpts.serviceTier : null,
      thinkingRaw: typeof programOpts.thinking === "string" ? programOpts.thinking : null,
    }),
  });
}

function resolveTestConfigStateWithEnv(
  envForRun: Record<string, string | undefined>,
  programOpts: Record<string, unknown> = {},
) {
  return resolveConfigState({
    envForRun: {
      HOME: mkdtempSync(join(tmpdir(), "summarize-run-config-")),
      ...envForRun,
    },
    input: createRunConfigInput({
      fast: programOpts.fast === true,
      serviceTierRaw: typeof programOpts.serviceTier === "string" ? programOpts.serviceTier : null,
      thinkingRaw: typeof programOpts.thinking === "string" ? programOpts.thinking : null,
    }),
  });
}

describe("run config", () => {
  it("keeps a text-only gateway out of transcription and honors rate overrides", () => {
    const home = mkdtempSync(join(tmpdir(), "summarize-endpoint-"));
    const dir = join(home, ".summarize");
    mkdirSync(dir);
    const path = join(dir, "config.json");
    const baseUrl = "https://gateway.example/v1";
    try {
      const envForRun: Record<string, string | undefined> = { HOME: home };
      writeFileSync(path, JSON.stringify({ openai: { baseUrl } }));
      const config = resolveConfigState({ envForRun, input: createRunConfigInput() });
      expect(envForRun.OPENAI_WHISPER_BASE_URL).toBeUndefined();
      expect(envForRun.OPENAI_BASE_URL).toBeUndefined();
      expect(config.openaiWhisperUsdPerMinute).toBe(0.0045);
      expect(
        resolveTestConfigStateWithEnv({ HOME: home, OPENAI_BASE_URL: baseUrl })
          .openaiWhisperUsdPerMinute,
      ).toBe(0.006);
      expect(
        resolveTestConfigStateWithEnv({ HOME: home, OPENAI_BASE_URL: "https://api.openai.com/v1" })
          .openaiWhisperUsdPerMinute,
      ).toBe(0.0045);
      writeFileSync(path, JSON.stringify({ openai: { whisperUsdPerMinute: 0.012 } }));
      expect(resolveTestConfigStateWithEnv({ HOME: home }).openaiWhisperUsdPerMinute).toBe(0.012);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  it("maps --fast to OpenAI request overrides and --thinking to the cross-provider CLI override", () => {
    const state = resolveTestConfigState({ fast: true, thinking: "mid" });
    expect(state.openaiRequestOptionsOverride).toEqual({
      serviceTier: "fast",
    });
    expect(state.cliReasoningEffortOverride).toBe("medium");
  });

  it("maps --service-tier to OpenAI request overrides", () => {
    expect(resolveTestConfigState({ serviceTier: "flex" }).openaiRequestOptionsOverride).toEqual({
      serviceTier: "flex",
    });
  });

  it("lets --service-tier default explicitly clear a configured tier", () => {
    expect(resolveTestConfigState({ serviceTier: "default" }).openaiRequestOptionsOverride).toEqual(
      {
        serviceTier: "default",
      },
    );
  });

  it("rejects conflicting --fast and --service-tier values", () => {
    expect(() => resolveTestConfigState({ fast: true, serviceTier: "flex" })).toThrow(
      /Use either --fast or --service-tier/,
    );
  });

  it("keeps OPENAI_USE_CHAT_COMPLETIONS=false as an explicit false value", () => {
    expect(
      resolveTestConfigStateWithEnv({ OPENAI_USE_CHAT_COMPLETIONS: "false" })
        .openaiUseChatCompletions,
    ).toBe(false);
  });

  it("leaves openaiUseChatCompletions unset when there is no env or config override", () => {
    expect(resolveTestConfigState({}).openaiUseChatCompletions).toBeUndefined();
  });

  it("lifts --thinking out of the openai-scoped override entirely", () => {
    const state = resolveTestConfigState({ thinking: "xhigh" });
    expect(state.openaiRequestOptionsOverride).toBeUndefined();
    expect(state.cliReasoningEffortOverride).toBe("xhigh");
  });
});
