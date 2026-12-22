type GoogleModelInfo = {
  name: string;
  supportedGenerationMethods?: string[];
};

type GoogleListModelsResponse = {
  models?: GoogleModelInfo[];
};

function normalizeModelId(id: string): string {
  const trimmed = id.trim();
  if (trimmed.startsWith("models/")) return trimmed.slice("models/".length);
  return trimmed;
}

function isProbablyUnstableGoogleModelId(modelId: string): boolean {
  const id = modelId.toLowerCase();
  return (
    id.startsWith("gemini-3") || ["preview", "exp", "alpha", "beta"].some((tag) => id.includes(tag))
  );
}

async function listGoogleModels({
  apiKey,
  fetchImpl,
  timeoutMs,
}: {
  apiKey: string;
  fetchImpl: typeof fetch;
  timeoutMs: number;
}): Promise<GoogleModelInfo[]> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(
      `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(apiKey)}`,
      { signal: controller.signal },
    );
    if (!res.ok) {
      const bodyText = await res.text().catch(() => "");
      const snippet = bodyText.trim().slice(0, 200);
      const suffix = snippet.length > 0 ? `: ${snippet}` : "";
      throw new Error(`Google ListModels failed (${res.status} ${res.statusText})${suffix}`);
    }
    const json = (await res.json()) as GoogleListModelsResponse;
    return Array.isArray(json.models) ? json.models : [];
  } finally {
    clearTimeout(timeout);
  }
}

function suggestionScore(model: string) {
  const id = model.toLowerCase();
  return (
    (id.includes("flash") ? 0 : 10) + (id.includes("3") ? 0 : 5) + (id.includes("preview") ? 2 : 0)
  );
}

export async function resolveGoogleModelForUsage({
  requestedModelId,
  apiKey,
  fetchImpl,
  timeoutMs,
}: {
  requestedModelId: string;
  apiKey: string;
  fetchImpl: typeof fetch;
  timeoutMs: number;
}): Promise<{ resolvedModelId: string; supportedMethods: string[]; note: string | null }> {
  const requested = normalizeModelId(requestedModelId);

  // Avoid an extra API call for known stable IDs.
  if (!isProbablyUnstableGoogleModelId(requested)) {
    return { resolvedModelId: requested, supportedMethods: [], note: null };
  }

  let models: GoogleModelInfo[];
  try {
    models = await listGoogleModels({ apiKey, fetchImpl, timeoutMs });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(
      `Cannot verify Google model availability for ${requestedModelId}. ${message}\n` +
        `Check GEMINI_API_KEY (or GOOGLE_GENERATIVE_AI_API_KEY / GOOGLE_API_KEY) and that the Gemini API is enabled for this key.`,
      { cause: error },
    );
  }
  const byId = new Map<string, GoogleModelInfo>();
  for (const model of models) {
    byId.set(normalizeModelId(model.name), model);
  }

  const exact = byId.get(requested);
  const strippedPreview = requested.endsWith("-preview")
    ? requested.slice(0, -"-preview".length)
    : null;
  const noPreview = strippedPreview ? byId.get(strippedPreview) : null;

  const candidate = exact ?? noPreview;
  if (candidate) {
    const methods = Array.isArray(candidate.supportedGenerationMethods)
      ? candidate.supportedGenerationMethods
      : [];
    const resolvedModelId = normalizeModelId(candidate.name);
    return {
      resolvedModelId,
      supportedMethods: methods,
      note: exact ? null : `Resolved ${requestedModelId} → ${resolvedModelId} via ListModels`,
    };
  }
  const suggestions = models
    .map((model) => normalizeModelId(model.name))
    .filter(Boolean)
    .sort((a, b) => suggestionScore(a) - suggestionScore(b))
    .slice(0, 5);
  const hint =
    suggestions.length > 0
      ? `Try one of: ${suggestions.map((id) => `google/${id}`).join(", ")}`
      : "Run ListModels to see available models for your key.";

  throw new Error(
    `Google model ${requestedModelId} is not available via the Gemini API (v1beta) for this API key. ${hint}`,
  );
}
