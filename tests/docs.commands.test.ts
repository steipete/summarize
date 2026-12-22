import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildProgram, buildSlidesProgram } from "../src/run/help.js";

describe("command reference", () => {
  it.each([
    ["summarize", buildProgram],
    ["slides", buildSlidesProgram],
  ] as const)("documents the visible %s options", (name, build) => {
    const reference = readFileSync(new URL(`../docs/commands/${name}.md`, import.meta.url), "utf8");
    const listed = new Set(reference.match(/--[a-z][a-z-]*/g));
    const missing = build()
      .options.filter((option) => !option.hidden && option.long && !listed.has(option.long))
      .map((option) => option.long);
    expect(missing).toEqual([]);
  });
});
