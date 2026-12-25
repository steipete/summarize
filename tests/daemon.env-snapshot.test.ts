import { describe, expect, it } from "vitest";
import { buildEnvSnapshotFromEnv } from "../src/daemon/env-snapshot.js";

describe("daemon environment snapshot", () => {
  it("preserves transcription overrides", () => {
    expect(
      buildEnvSnapshotFromEnv({
        SUMMARIZE_LOCAL_TRANSCRIPTION_IDLE_TIMEOUT_MS: " 1800000 ",
        SUMMARIZE_GEMINI_TRANSCRIPTION_MODEL: " gemini-2.5-pro ",
      }),
    ).toEqual({
      SUMMARIZE_LOCAL_TRANSCRIPTION_IDLE_TIMEOUT_MS: "1800000",
      SUMMARIZE_GEMINI_TRANSCRIPTION_MODEL: "gemini-2.5-pro",
    });
  });

  it("preserves Devin CLI binary and XDG/credential overrides", () => {
    expect(
      buildEnvSnapshotFromEnv({
        DEVIN_PATH: " /opt/devin/devin ",
        XDG_CONFIG_HOME: "/xdg/config",
        XDG_DATA_HOME: "/xdg/data",
        WINDSURF_API_KEY: "secret-key",
      }),
    ).toEqual({
      DEVIN_PATH: "/opt/devin/devin",
      XDG_CONFIG_HOME: "/xdg/config",
      XDG_DATA_HOME: "/xdg/data",
      WINDSURF_API_KEY: "secret-key",
    });
  });
});
