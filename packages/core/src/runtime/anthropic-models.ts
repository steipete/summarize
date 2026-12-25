// Public Claude API metadata, verified 2026-12-23:
// https://platform.claude.com/docs/en/models/overview
export const ANTHROPIC_DEFAULT_MODEL = "claude-sonnet-5-6";
const OPUS = "claude-opus-5-6";

export function resolveAnthropicAlias(value: string, baseUrl?: string | null): string | undefined {
  if (baseUrl && baseUrl.trim().replace(/\/+$/, "") !== "https://api.anthropic.com")
    return undefined;
  switch (value.toLowerCase()) {
    case "claude":
    case "sonnet":
      return ANTHROPIC_DEFAULT_MODEL;
    case "opus":
      return OPUS;
    default:
      return undefined;
  }
}

const opusPricing = { input: 4, output: 20, cacheRead: 0.2 };
const sonnetPricing = { input: 2, output: 10, cacheRead: 0.1 };
export const ANTHROPIC_CURRENT_MODELS = [
  {
    id: "claude-fable-5-2",
    name: "Claude Fable 5.2",
    input: 8,
    output: 40,
    cacheRead: 0.2,
    thinking: "adaptive",
  },
  { id: OPUS, name: "Claude Opus 5.6", ...opusPricing, thinking: "adaptive" },
  {
    id: ANTHROPIC_DEFAULT_MODEL,
    name: "Claude Sonnet 5.6",
    ...sonnetPricing,
    thinking: "adaptive",
  },
  { id: "claude-opus-5-5", name: "Claude Opus 5.5", ...opusPricing, thinking: "adaptive" },
  {
    id: "claude-sonnet-5-5",
    name: "Claude Sonnet 5.5",
    ...sonnetPricing,
    thinking: "between_tools",
  },
  {
    id: "claude-haiku-5-5",
    name: "Claude Haiku 5.5",
    input: 0.1,
    output: 0.5,
    cacheRead: 0.01,
    thinking: "disabled",
  },
] as const;

const BEDROCK_PREFIX = /^(?:(global|us|us-gov|eu|apac|au|ca|in|jp)\.)?anthropic\./;

export function bedrockClaudeProfile(modelId: string): string | undefined {
  const match = BEDROCK_PREFIX.exec(modelId.replace(/^anthropic\//, ""));
  return match ? (match[1] ?? "unprefixed") : undefined;
}

// Routing suffixes choose endpoints. Catalog variants such as :batch have their own prices.
export function openRouterClaudeBaseId(modelId: string) {
  return /^(?:(?:openrouter|openai)\/)?anthropic\//.test(modelId)
    ? modelId.replace(/:(?:nitro|floor|exacto|online)(?=:|$)/g, "")
    : modelId;
}

export function findCurrentAnthropicModel(modelId: string) {
  // Only normalize for lookup. Preserve the caller's gateway ID on the wire.
  const id = openRouterClaudeBaseId(modelId)
    .replace(/^(?:(?:openrouter|openai)\/)?anthropic\//, "")
    .replace(BEDROCK_PREFIX, "")
    .replace(/(?:-v\d+)?:\d+$/, "")
    .replace(/-\d{8}$/, "")
    .replace(/(\d)\.(\d)$/, "$1-$2");
  return ANTHROPIC_CURRENT_MODELS.find((model) => id === model.id);
}

export function isBareAnthropicModel(value: string): boolean {
  return (
    !value.includes("/") &&
    Boolean(resolveAnthropicAlias(value) ?? findCurrentAnthropicModel(value))
  );
}

export function openRouterClaudeId(id: string): string {
  return `anthropic/${id.replace(/(\d)-(\d)$/, "$1.$2")}`;
}

// Thinking and the visible answer share max_tokens. Reserve document headroom
// only for implicit limits, per the Sonnet 5.6 migration guide.
export function anthropicSummaryTokenBudget(
  modelId: string,
  answerTokens: number,
  reasoning = false,
) {
  const model = findCurrentAnthropicModel(modelId);
  return model && (reasoning || model.thinking === "adaptive")
    ? answerTokens + 16_384
    : answerTokens;
}

export function normalizeAnthropicPayload(payload: unknown): unknown {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return payload;
  const body = payload as Record<string, unknown>;
  const model = typeof body.model === "string" ? findCurrentAnthropicModel(body.model) : null;
  if (!model) return payload;
  const { temperature: _temperature, top_p: _topP, top_k: _topK, ...rest } = body;
  const thinking = body.thinking as { type?: string; display?: string } | undefined;
  const effort = (body.output_config as { effort?: string } | undefined)?.effort;
  // Between-tools thinking is rejected at xhigh/max. Always-on models reject disabled.
  const type = effort === "xhigh" || effort === "max" ? "adaptive" : model.thinking;
  return {
    ...rest,
    thinking:
      !thinking || thinking.type === "disabled" || thinking.type === "between_tools"
        ? { type }
        : thinking.type === "enabled"
          ? { type: "adaptive", ...(thinking.display ? { display: thinking.display } : {}) }
          : thinking,
  };
}
