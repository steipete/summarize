import { stripVTControlCharacters } from "node:util";
import { afterEach, describe, expect, it, vi } from "vitest";
import { runCli } from "../src/run.js";
import { cliHomeWithPrices, fetchExampleArticle } from "./helpers/cli-home.js";
import { makeAssistantMessage, makeTextDeltaStream } from "./helpers/pi-ai-mock.js";
import { captureStream, discardStream } from "./helpers/streams.js";

const streamSimple = vi.hoisted(() => vi.fn());

vi.mock("@earendil-works/pi-ai/compat", () => ({
  streamSimple,
  getModel: () => {
    throw new Error("no model");
  },
}));

async function render(chunks: string[], term?: string, flags: string[] = []) {
  streamSimple.mockImplementationOnce(() =>
    makeTextDeltaStream(
      chunks,
      makeAssistantMessage({
        text: chunks.join(""),
        usage: { input: 100, output: 50 },
      }),
    ),
  );
  const home = cliHomeWithPrices({
    "gpt-5.2": { input_cost_per_token: 0.00000175, output_cost_per_token: 0.000014 },
  });
  const catalog = vi
    .spyOn(globalThis, "fetch")
    .mockRejectedValue(new Error("unexpected catalog fetch"));
  const stdout = captureStream();
  await runCli(
    [
      "--model",
      "openai/gpt-5.2",
      "--timeout",
      "2s",
      "--stream",
      "auto",
      ...flags,
      "https://example.com",
    ],
    {
      env: { HOME: home, OPENAI_API_KEY: "test", TERM: term },
      fetch: fetchExampleArticle,
      stdout: Object.assign(stdout.stream, { isTTY: true, columns: 80 }),
      stderr: discardStream(),
    },
  );
  expect(catalog).not.toHaveBeenCalled();
  return stdout.getText();
}

describe("cli streamed markdown rendering", () => {
  afterEach(() => vi.restoreAllMocks());

  it("appends output without clearing the screen or hiding the cursor", async () => {
    const out = await render(["[A](https://example.com)\n"], "xterm-256color");
    expect(out).toContain("https://example.com");
    for (const sequence of ["?2026h", "?2026l", "0J", "?25l", "?25h"]) {
      expect(out).not.toContain(`\u001b[${sequence}`);
    }
  });

  it("does not add an extra blank line before headings", async () => {
    const out = await render(["A\n\n## B\n"], "xterm-256color", ["--no-color"]);
    expect(out).toContain("A\n\nB\n");
    expect(out).not.toContain("A\n\n\nB\n");
  });

  it("does not replay earlier lines when a reference definition arrives", async () => {
    const out = await render(["Here is a link: [Example][1]\n\n", "[1]: https://example.com\n"]);
    expect(out).toContain("[1]: https://example.com");
    expect(out.match(/Here is a link:/g)).toHaveLength(1);
  });

  it("materializes inline links so URLs remain clickable", async () => {
    const out = await render(["Inline link: [Example](https://inline.example.com)\n"]);
    expect(out).toContain("https://inline.example.com");
  });

  it("keeps Markdown links literal inside fenced code", async () => {
    const out = await render([
      "Outside: [Example](https://outside.example.com)\n\n",
      "```txt\n",
      "Inside: [Nope](https://inside.example.com)\n",
      "```\n",
    ]);
    expect(out).toContain("https://outside.example.com");
    expect(stripVTControlCharacters(out)).toContain("Inside: [Nope](https://inside.example.com)");
  });
});
