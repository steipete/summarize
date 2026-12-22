import { describe, expect, it, vi } from "vitest";
import { captureStream as collectStream } from "./helpers/streams.js";

const refreshFree = vi.hoisted(() => vi.fn<typeof import("../src/refresh-free.js").refreshFree>());
vi.mock("../src/refresh-free.js", () => ({ refreshFree }));

import { handleHelpRequest, handleRefreshFreeRequest } from "../src/run/cli-preflight.js";

function context(...normalizedArgv: string[]) {
  const stdout = collectStream();
  const stderr = collectStream();
  const ctx = {
    normalizedArgv,
    envForRun: {},
    fetchImpl: fetch,
    stdout: stdout.stream,
    stderr: stderr.stream,
  };
  return { ctx, stdout, stderr };
}

describe("CLI preflight", () => {
  it("leaves unrelated arguments for the next handler", async () => {
    const { ctx } = context("summarize", "--help");
    expect(handleHelpRequest(ctx)).toBe(false);
    expect(await handleRefreshFreeRequest(ctx)).toBe(false);
  });

  it.each(["daemon", "status", "refresh-free", "transcriber", "slides", ""])(
    "prints help for %s on stdout",
    (topic) => {
      const { ctx, stdout, stderr } = context("help", topic);
      expect(handleHelpRequest(ctx)).toBe(true);
      expect(stdout.getText()).toContain(("summarize " + topic).trim());
      expect(stderr.getText()).toBe("");
    },
  );

  it("prints refresh help before validating options", async () => {
    const { ctx, stdout, stderr } = context("refresh-free", "--help", "--runs=-1");
    expect(await handleRefreshFreeRequest(ctx)).toBe(true);
    expect(stdout.getText()).toContain("summarize refresh-free");
    expect(stderr.getText()).toBe("");
  });

  it.each(["runs", "smart", "min-params", "max-age-days"])(
    "rejects negative --%s",
    async (flag) => {
      const { ctx } = context("refresh-free", `--${flag}=-1`);
      await expect(handleRefreshFreeRequest(ctx)).rejects.toThrow(`--${flag}`);
    },
  );

  it.each([
    {
      args: [],
      expected: { runs: 2, smart: 3, minParamB: 27, maxAgeDays: 180, setDefault: false },
    },
    {
      args: [
        "--runs=3",
        "--smart",
        "2",
        "--min-params",
        " 21 B ",
        "--max-age-days=90",
        "--set-default",
      ],
      expected: { runs: 3, smart: 2, minParamB: 21, maxAgeDays: 90, setDefault: true },
    },
  ])("passes refresh options for $args", async ({ args, expected }) => {
    const { ctx } = context("refresh-free", ...args, "--verbose");
    expect(await handleRefreshFreeRequest(ctx)).toBe(true);
    expect(refreshFree).toHaveBeenLastCalledWith(
      expect.objectContaining({
        verbose: true,
        options: { ...expected, maxCandidates: 10, concurrency: 4, timeoutMs: 10_000 },
      }),
    );
  });
});
