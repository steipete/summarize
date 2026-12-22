import { describe, expect, it, vi } from "vitest";
import { runCli } from "../src/run.js";
import { cliHomeWithPrices } from "./helpers/cli-home.js";
import { captureStream, discardStream } from "./helpers/streams.js";

const file = "https://example.com/file.txt";
const download = "https://example.com/download";
const plain = { "Content-Type": "text/plain" };

async function extract(
  url: string,
  body: string,
  headers: HeadersInit,
  flags: string[],
  model: string | null = "openai/gpt-4o-mini",
) {
  const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
    const method = init?.method ?? (input instanceof Request ? input.method : "GET");
    return new Response(method === "HEAD" ? null : body, { headers });
  });
  const stdout = captureStream();
  const args = model ? ["--model", model] : [];
  await runCli(["--extract", "--timeout", "2s", ...args, ...flags, url], {
    env: { HOME: cliHomeWithPrices({}), ...(model ? { OPENAI_API_KEY: "test" } : {}) },
    fetch: fetchMock,
    stdout: stdout.stream,
    stderr: discardStream(),
  });
  const methods = fetchMock.mock.calls.map(([input, init]) => {
    expect(input instanceof Request ? input.url : String(input)).toBe(url);
    return init?.method ?? (input instanceof Request ? input.method : "GET");
  });
  return { text: stdout.getText(), methods };
}

describe("cli --extract (asset URL)", () => {
  it("prints the asset unchanged without a model call", async () => {
    const { text, methods } = await extract(file, "Hello from asset.", plain, []);
    expect(text).toBe("Hello from asset.\n");
    expect(methods).toEqual(["GET"]);
  });

  it("caps extracted text before output without provider configuration", async () => {
    const body = "First sentence. " + "word ".repeat(100);
    const { text, methods } = await extract(
      file,
      body,
      plain,
      ["--max-extract-characters", "80"],
      null,
    );
    expect(text).toMatch(/^First sentence\./);
    expect(text.trim().length).toBeLessThanOrEqual(80);
    expect(methods).toEqual(["GET"]);
  });

  it.each([
    {
      url: file,
      body: "Hello from asset.",
      headers: plain,
      mediaType: "text/plain",
      methods: ["GET"],
    },
    {
      url: download,
      body: "a,b\n1,2\n",
      headers: { "Content-Type": "text/csv" },
      mediaType: "text/csv",
      methods: ["HEAD", "GET"],
    },
    {
      url: download,
      body: "hello download",
      headers: plain,
      mediaType: "text/plain",
      methods: ["HEAD", "GET"],
    },
    {
      url: download,
      body: "hello headerless download",
      headers: {},
      mediaType: "text/plain",
      methods: ["HEAD", "GET", "GET"],
    },
    {
      url: download,
      body: "hello attachment",
      headers: { ...plain, "Content-Disposition": 'attachment; filename="note.txt"' },
      mediaType: "text/plain",
      methods: ["HEAD", "GET"],
    },
  ])("routes $body through asset JSON", async ({ url, body, headers, mediaType, methods }) => {
    const result = await extract(url, body, headers, ["--json"]);
    expect(result.methods).toEqual(methods);
    expect(JSON.parse(result.text)).toMatchObject({
      input: { kind: "asset-url", url },
      extracted: {
        kind: "asset",
        content: body,
        mediaType,
        filename: url === file ? "file.txt" : "download",
      },
      prompt: null,
      llm: null,
      summary: null,
    });
  });
});
