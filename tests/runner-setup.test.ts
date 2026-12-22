import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  stripCliLocaleArgs,
  applyWidthOverride,
  handleVersionFlag,
  prepareRunEnvironment,
  resolvePromptOverride,
} from "../src/run/runner-setup.js";
import { captureStream as collectStream } from "./helpers/streams.js";

describe("runner setup", () => {
  it.each([["--locale"], ["--locale", "--json"], ["--locale="], ["--locale", "--", "file.txt"]])(
    "rejects missing locale values without consuming other options: %j",
    (...argv) => {
      expect(() => stripCliLocaleArgs(argv)).toThrow("--locale requires a locale or auto.");
    },
  );
  it("strips only complete locale options before the separator", () => {
    expect(stripCliLocaleArgs(["--locale", "tr", "--json", "--", "--locale"])).toEqual([
      "--json",
      "--",
      "--locale",
    ]);
  });
  it("normalizes bare diarize URLs and honors --no-color", () => {
    const { normalizedArgv, preSeparatorArgv, envForRun } = prepareRunEnvironment(
      ["--diarize", "https://www.youtube.com/watch?v=abcdefghijk", "--no-color"],
      { HOME: mkdtempSync(join(tmpdir(), "summarize-runner-setup-")) },
    );

    expect(normalizedArgv).toEqual([
      "--diarize=auto",
      "https://www.youtube.com/watch?v=abcdefghijk",
      "--no-color",
    ]);
    expect(preSeparatorArgv).toEqual(normalizedArgv);
    expect(envForRun.NO_COLOR).toBe("1");
    expect(envForRun.FORCE_COLOR).toBe("0");
  });

  it("preserves the end-of-options separator and positional values after it", () => {
    const { normalizedArgv, preSeparatorArgv, envForRun } = prepareRunEnvironment(
      ["--", "--diarize", "--no-color"],
      {
        HOME: mkdtempSync(join(tmpdir(), "summarize-runner-setup-")),
      },
    );

    expect(normalizedArgv).toEqual(["--", "--diarize", "--no-color"]);
    expect(preSeparatorArgv).toEqual([]);
    expect(envForRun.NO_COLOR).toBeUndefined();
    expect(envForRun.FORCE_COLOR).toBeUndefined();
  });

  it("leaves color env untouched when --no-color is absent", () => {
    const { normalizedArgv, envForRun } = prepareRunEnvironment(
      ["--diarize", "elevenlabs", "https://www.youtube.com/watch?v=abcdefghijk"],
      { HOME: mkdtempSync(join(tmpdir(), "summarize-runner-setup-")), FORCE_COLOR: "1" },
    );

    expect(normalizedArgv).toEqual([
      "--diarize",
      "elevenlabs",
      "https://www.youtube.com/watch?v=abcdefghijk",
    ]);
    expect(envForRun.FORCE_COLOR).toBe("1");
    expect(envForRun.NO_COLOR).toBeUndefined();
  });

  it.each(["episode.mp3", "/tmp/interview.mp4"])(
    "normalizes bare diarize before local media input %s",
    (input) => {
      const { normalizedArgv } = prepareRunEnvironment(["--diarize", input], {
        HOME: mkdtempSync(join(tmpdir(), "summarize-runner-setup-")),
      });

      expect(normalizedArgv).toEqual(["--diarize=auto", input]);
    },
  );

  it("writes a version line only when requested", () => {
    const quietOut = collectStream();
    expect(
      handleVersionFlag({
        versionRequested: false,
        stdout: quietOut.stream,
      }),
    ).toBe(false);
    expect(quietOut.getText()).toBe("");

    const versionOut = collectStream();
    expect(
      handleVersionFlag({
        versionRequested: true,
        stdout: versionOut.stream,
        importMetaUrl: import.meta.url,
      }),
    ).toBe(true);
    expect(versionOut.getText()).toMatch(/^\d+\.\d+\.\d+(?: \([^)]+\))?\n$/);
  });

  it("applies valid width overrides and rejects invalid widths", () => {
    const env: Record<string, string | undefined> = {};
    applyWidthOverride({ width: "120.9", env });
    expect(env.COLUMNS).toBe("120");

    expect(() => applyWidthOverride({ width: "19", env })).toThrow(
      "--width must be a number >= 20.",
    );
    expect(() => applyWidthOverride({ width: "nope", env })).toThrow(
      "--width must be a number >= 20.",
    );
  });

  it("resolves prompt overrides from trimmed inline and file inputs", async () => {
    await expect(
      resolvePromptOverride({
        prompt: " inline prompt ",
        promptFile: null,
      }),
    ).resolves.toBe("inline prompt");

    const root = mkdtempSync(join(tmpdir(), "summarize-runner-setup-"));
    const promptFile = join(root, "prompt.txt");
    writeFileSync(promptFile, "  from file  \n", "utf8");

    await expect(
      resolvePromptOverride({
        prompt: null,
        promptFile,
      }),
    ).resolves.toBe("from file");

    await expect(
      resolvePromptOverride({
        prompt: "inline",
        promptFile,
      }),
    ).rejects.toThrow("Use either --prompt or --prompt-file (not both).");
  });
});
