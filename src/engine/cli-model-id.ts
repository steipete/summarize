import { parseCliProviderName, type CliProvider } from "../llm/provider-registry.js";

export function parseCliUserModelId(modelId: string): {
  provider: CliProvider;
  model: string | null;
} {
  const parts = modelId
    .trim()
    .split("/")
    .map((part) => part.trim());
  const provider = parseCliProviderName(parts[1] ?? "");
  if (!provider) {
    throw new Error(`Invalid CLI model id "${modelId}". Expected cli/<provider>/<model>.`);
  }
  const model = parts.slice(2).join("/").trim();
  return { provider, model: model.length > 0 ? model : null };
}
