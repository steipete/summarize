import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { onTestFinished } from "vitest";

export function cliHomeWithPrices(
  prices: Record<
    string,
    { input_cost_per_token: number; output_cost_per_token: number; max_input_tokens?: number }
  >,
): string {
  const root = mkdtempSync(join(tmpdir(), "summarize-prices-"));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  const cacheDir = join(root, ".summarize", "cache");
  mkdirSync(cacheDir, { recursive: true });
  const catalog = join(cacheDir, "litellm-model_prices_and_context_window");
  writeFileSync(`${catalog}.json`, JSON.stringify(prices));
  writeFileSync(`${catalog}.meta.json`, JSON.stringify({ fetchedAtMs: Date.now() }));
  return root;
}

export const fetchExampleArticle: typeof fetch = async (input) => {
  const url = input instanceof Request ? input.url : String(input);
  if (url !== "https://example.com") throw new Error(`Unexpected fetch call: ${url}`);
  return new Response(
    "<!doctype html><html><head><title>Hello</title></head><body><article><p>Hi</p></article></body></html>",
    { headers: { "Content-Type": "text/html" } },
  );
};
