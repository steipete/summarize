import { describe, expect, it } from "vitest";
import {
  resolveAnthropicModel,
  resolveOpenAiCompatibleGatewayModel,
} from "../src/llm/providers/models.js";

describe("gateway fallback models", () => {
  const modelId = "uncatalogued-sample";
  const context = {
    messages: [
      {
        role: "user" as const,
        timestamp: 0,
        content: [{ type: "image" as const, data: "YQ==", mimeType: "image/png" }],
      },
    ],
  };
  it.each([
    ["nvidia", "openai", "https://integrate.api.nvidia.com/v1"],
    ["zai", "zai", "https://api.z.ai/api/paas/v4"],
    ["ollama", "openai", "http://localhost:11434/v1"],
  ] as const)("keeps image inputs and endpoint selection for %s", (provider, catalog, endpoint) => {
    for (const baseURL of [undefined, "https://gateway.example/api"]) {
      const model = resolveOpenAiCompatibleGatewayModel({
        provider,
        modelId,
        context,
        openaiConfig: { apiKey: "test", useChatCompletions: true, isOpenRouter: false, baseURL },
      });
      expect(model).toMatchObject({
        provider: catalog,
        api: "openai-completions",
        baseUrl: baseURL ?? endpoint,
        input: ["text", "image"],
      });
    }
  });

  it("marks only unknown Anthropic models with an explicit endpoint as synthetic gateways", () => {
    const options = { modelId, context };
    expect(resolveAnthropicModel(options)).toMatchObject({
      isSyntheticCustomGateway: false,
      model: { baseUrl: "https://api.anthropic.com", input: ["text", "image"] },
    });
    expect(
      resolveAnthropicModel({
        ...options,
        anthropicBaseUrlOverride: " https://gateway.example/claude ",
      }),
    ).toMatchObject({
      isSyntheticCustomGateway: true,
      model: { baseUrl: "https://gateway.example/claude", input: ["text", "image"] },
    });
  });
});
