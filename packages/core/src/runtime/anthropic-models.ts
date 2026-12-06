// Public Claude API metadata, verified 2026-12-05:
// https://platform.claude.com/docs/en/models/overview
export const ANTHROPIC_CURRENT_MODELS = [
  { id: "claude-fable-5-2", name: "Claude Fable 5.2", input: 8, output: 40, thinking: "adaptive" },
  { id: "claude-opus-5-5", name: "Claude Opus 5.5", input: 4, output: 20, thinking: "adaptive" },
  {
    id: "claude-sonnet-5-5",
    name: "Claude Sonnet 5.5",
    input: 2,
    output: 10,
    thinking: "between_tools",
  },
  {
    id: "claude-haiku-5-5",
    name: "Claude Haiku 5.5",
    input: 0.1,
    output: 0.5,
    thinking: "disabled",
  },
] as const;

export function findCurrentAnthropicModel(modelId: string) {
  return ANTHROPIC_CURRENT_MODELS.find(
    (model) => modelId === model.id || new RegExp(`^${model.id}-\\d{8}$`).test(modelId),
  );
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
