import { describe, expect, it, vi } from "vitest";
import { captureStream as collectStream } from "./helpers/streams.js";

const refreshFree = vi.hoisted(() => vi.fn<typeof import("../src/refresh-free.js").refreshFree>());
vi.mock("../src/refresh-free.js", () => ({ refreshFree }));

import {
  buildCliProgram,
  commandPaths,
  parseCliProgram,
  handleRefreshFreeRequest,
} from "../src/run/cli-preflight.js";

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
    const { ctx } = context("note.txt");
    expect(await handleRefreshFreeRequest({ ...ctx, program: parseCliProgram(ctx)! })).toBe(false);
  });

  it.each(["daemon", "status", "refresh-free", "transcriber", "slides", ""])(
    "prints help for %s on stdout",
    (topic) => {
      const { ctx, stdout, stderr } = context("help", topic);
      expect(parseCliProgram(ctx)).toBeNull();
      expect(stdout.getText()).toContain(("summarize " + topic).trim());
      expect(stderr.getText()).toBe("");
    },
  );

  it("prints refresh help before validating options", async () => {
    const { ctx, stdout, stderr } = context("refresh-free", "--help", "--runs=-1");
    expect(parseCliProgram(ctx)).toBeNull();
    expect(stdout.getText()).toContain("summarize refresh-free");
    expect(stderr.getText()).toBe("");
  });

  it.each(["runs", "smart", "min-params", "max-age-days"])(
    "rejects negative --%s",
    async (flag) => {
      const { ctx } = context("refresh-free", `--${flag}=-1`);
      await expect(
        handleRefreshFreeRequest({ ...ctx, program: parseCliProgram(ctx)! }),
      ).rejects.toThrow(`--${flag}`);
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
    expect(await handleRefreshFreeRequest({ ...ctx, program: parseCliProgram(ctx)! })).toBe(true);
    expect(refreshFree).toHaveBeenLastCalledWith(
      expect.objectContaining({
        verbose: true,
        options: { ...expected, maxCandidates: 10, concurrency: 4, timeoutMs: 10_000 },
      }),
    );
  });
});

describe("registered CLI arguments", () => {
  for (const path of commandPaths) {
    const command = path ? path.split(" ") : [];
    const program = buildCliProgram(path);
    const args = program.registeredArguments.map((argument) => argument.name());
    const prefix = [...command, ...args];
    const options = program.options.flatMap((option) =>
      [option.long, option.short].flatMap((flag) => (flag ? [{ flag, option }] : [])),
    );
    describe(path || "summarize", () => {
      it.each(options)("prioritizes help after $flag", ({ flag }) => {
        for (const help of ["-h", "--help"]) {
          const { ctx, stdout, stderr } = context(...prefix, flag, help);
          expect(parseCliProgram(ctx)).toBeNull();
          expect(stdout.getText()).toContain(("summarize " + path).trim());
          expect(stderr.getText()).toBe("");
        }
      });
      it.each(options.filter(({ option }) => option.required || option.optional))(
        "rejects blank $flag values",
        ({ flag, option }) => {
          const cases = [[flag, ""], [flag, " \t"], [flag + "="], [flag + "=  "]];
          if (option.required) cases.push([flag], [flag, "--other"]);
          for (const values of cases) {
            expect(
              () => parseCliProgram(context(...prefix, ...values).ctx),
              JSON.stringify(values),
            ).toThrow(flag);
          }
        },
      );
      for (const argument of program.registeredArguments) {
        const name = argument.name();
        if (argument.required) {
          it("requires " + name, () => {
            expect(() => parseCliProgram(context(...command).ctx)).toThrow(name);
          });
        }
        it("rejects a blank " + name, () => {
          for (const value of ["", "  "]) {
            expect(() => parseCliProgram(context(...command, value).ctx)).toThrow("nonblank");
            expect(() => parseCliProgram(context(...command, "--", value).ctx)).toThrow("nonblank");
          }
        });
      }
    });
  }
  it.each(["--version", "-V"])("allows slides %s without a source", (flag) => {
    expect(parseCliProgram(context("slides", flag).ctx)?.opts().version).toBe(true);
  });
  it("does not look for help in literal targets after an unknown flag", () => {
    expect(() => parseCliProgram(context("--extarct", "--", "--help").ctx)).toThrow("--extarct");
  });
  it("rejects dash-leading values consumed by Commander", () => {
    expect(() => parseCliProgram(context("note.txt", "--cli", "-").ctx)).toThrow("--cli=value");
    expect(() => parseCliProgram(context("note.txt", "--cli", "-1").ctx)).toThrow("--cli=value");
    expect(() => parseCliProgram(context("slides", "clip.mp4", "-o-archive").ctx)).toThrow(
      "--output=value",
    );
  });
  it("requires -- for negative numeric targets and preserves stdin", () => {
    expect(() => parseCliProgram(context("--extract", "-1").ctx)).toThrow("Put --");
    expect(parseCliProgram(context("--extract", "--", "-1").ctx)?.args).toEqual(["-1"]);
    expect(parseCliProgram(context("--extract", "-").ctx)?.args).toEqual(["-"]);
    expect(parseCliProgram(context("--cli", "--", "-").ctx)?.args).toEqual(["-"]);
  });
  it("requires inline syntax for a dash-leading prompt", () => {
    expect(() => parseCliProgram(context("note.txt", "--prompt", "- List facts").ctx)).toThrow(
      "--prompt=value",
    );
    expect(parseCliProgram(context("note.txt", "--prompt=- List facts").ctx)?.opts().prompt).toBe(
      "- List facts",
    );
  });
  it("preserves literal dashes and optional flags", () => {
    const program = parseCliProgram(
      context("--prompt=--help", "--slides", "--cli", "--diarize", "--", "-h").ctx,
    );
    expect(program?.opts()).toMatchObject({
      prompt: "--help",
      slides: true,
      cli: true,
      diarize: "auto",
    });
    expect(program?.args).toEqual(["-h"]);
  });
  it.each([
    ["--locale", "--help", "daemon", "run"],
    ["daemon", "-h", "run"],
    ["help", "daemon", "run"],
  ])("finds nested help for %j", (...argv) => {
    const { ctx, stdout } = context(...argv);
    expect(parseCliProgram(ctx)).toBeNull();
    expect(stdout.getText()).toContain("summarize daemon run");
  });
});
