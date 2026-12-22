import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { handleReplArtifactAction } from "../apps/chrome-extension/src/automation/repl-artifacts";
import { executeToolCall } from "../apps/chrome-extension/src/automation/tools";
import { createRuntimeActionsHandler } from "../apps/chrome-extension/src/entrypoints/background/runtime-actions";

const storage = new Map<string, unknown>();
const TAB_ID = 777;

function installChromeStorage() {
  vi.stubGlobal("chrome", {
    tabs: { query: async () => [{ id: TAB_ID }] },
    storage: {
      session: {
        async get(key: string) {
          return { [key]: storage.get(key) };
        },
        async set(value: Record<string, unknown>) {
          for (const [key, val] of Object.entries(value)) storage.set(key, val);
        },
      },
    },
  });
}

function createHandler() {
  return createRuntimeActionsHandler({
    nativeInputArmedTabs: new Set<number>(),
    artifactsArmedTabs: new Set<number>(),
  });
}

function dispatchArtifact(
  handler: ReturnType<typeof createHandler>,
  raw: unknown,
): Promise<unknown> {
  return new Promise((resolve) => {
    const sender = { tab: { id: TAB_ID } } as chrome.runtime.MessageSender;
    const ret = handler(raw, sender, resolve);
    expect(ret).toBe(true);
  });
}

describe("runtime artifact bridge guard", () => {
  beforeEach(() => {
    storage.clear();
    installChromeStorage();
  });

  afterEach(() => vi.unstubAllGlobals());

  it("shares tab-scoped JSON and binary records across tools, the REPL and the bridge", async () => {
    const handler = createHandler();
    handler({ type: "automation:artifacts-arm", tabId: TAB_ID, enabled: true }, {}, vi.fn());
    const bridge = (action: string, payload: unknown) =>
      dispatchArtifact(handler, { type: "automation:artifacts", action, payload });
    const tool = (args: Record<string, unknown>) =>
      executeToolCall({ type: "toolCall", id: "call", name: "artifacts", arguments: args });
    const fileName = "result.json";
    const content = { count: 2 };
    const saved = await handleReplArtifactAction({ action: "upsert", fileName, content });
    expect(saved).toEqual({
      fileName,
      mimeType: "application/json",
      size: JSON.stringify(content, null, 2).length,
      updatedAt: expect.any(String),
    });
    expect(await bridge("listArtifacts", {})).toEqual({ ok: true, result: [saved] });
    expect(await bridge("getArtifact", { fileName })).toEqual({ ok: true, result: content });
    expect(await tool({ action: "get", fileName })).toMatchObject({
      toolCallId: "call",
      toolName: "artifacts",
      role: "toolResult",
      isError: false,
      content: [{ type: "text", text: JSON.stringify(content, null, 2) }],
      details: { artifact: { fileName, contentBase64: btoa(JSON.stringify(content, null, 2)) } },
    });
    expect(await tool({ action: "create", fileName })).toMatchObject({
      isError: true,
      content: [{ type: "text", text: "Artifact already exists: result.json" }],
    });
    const binary = { fileName: "frame.bin", content: { contentBase64: "AAEC" } };
    expect(await bridge("createOrUpdateArtifact", binary)).toMatchObject({
      ok: true,
      result: { fileName: binary.fileName, size: 3 },
    });
    expect(
      await handleReplArtifactAction({ action: "get", fileName: binary.fileName }),
    ).toMatchObject({ contentBase64: "AAEC", mimeType: "application/octet-stream" });
    expect(await bridge("deleteArtifact", { fileName })).toEqual({
      ok: true,
      result: { ok: true },
    });
    await expect(handleReplArtifactAction({ action: "get", fileName })).rejects.toThrow(
      "Artifact not found: result.json",
    );
  });

  it("blocks page-origin artifact reads unless the tab is armed by extension code", async () => {
    storage.set(`automation.artifacts.${TAB_ID}`, {
      "legit-secret.txt": {
        fileName: "legit-secret.txt",
        mimeType: "text/plain",
        contentBase64: btoa("LEGIT_AUTOMATION_ARTIFACT_SECRET"),
        size: 32,
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
      },
    });
    const handler = createHandler();

    const blocked = await dispatchArtifact(handler, {
      type: "automation:artifacts",
      requestId: "attacker-read-existing",
      action: "getArtifact",
      payload: { fileName: "legit-secret.txt" },
    });

    expect(blocked).toEqual({ ok: false, error: "Artifacts bridge not armed for this tab" });
  });

  it("ignores page-origin attempts to arm the artifact bridge", async () => {
    const handler = createHandler();
    const armResponse = vi.fn();

    handler(
      { type: "automation:artifacts-arm", tabId: TAB_ID, enabled: true },
      { tab: { id: TAB_ID } } as chrome.runtime.MessageSender,
      armResponse,
    );

    const blocked = await dispatchArtifact(handler, {
      type: "automation:artifacts",
      requestId: "attacker-create",
      action: "createOrUpdateArtifact",
      payload: { fileName: "attacker-note.txt", content: "PAGE_CONTROLLED" },
    });

    expect(armResponse).not.toHaveBeenCalled();
    expect(blocked).toEqual({ ok: false, error: "Artifacts bridge not armed for this tab" });
  });

  it("allows artifact operations only while extension code has armed the tab", async () => {
    const handler = createHandler();

    handler({ type: "automation:artifacts-arm", tabId: TAB_ID, enabled: true }, {}, vi.fn());
    const created = await dispatchArtifact(handler, {
      type: "automation:artifacts",
      requestId: "trusted-create",
      action: "createOrUpdateArtifact",
      payload: {
        fileName: "trusted-note.txt",
        content: "TRUSTED_AUTOMATION_ARTIFACT",
        mimeType: "text/plain",
      },
    });
    expect(created).toMatchObject({ ok: true });

    handler({ type: "automation:artifacts-arm", tabId: TAB_ID, enabled: false }, {}, vi.fn());
    const blockedAfterDisarm = await dispatchArtifact(handler, {
      type: "automation:artifacts",
      requestId: "late-read",
      action: "getArtifact",
      payload: { fileName: "trusted-note.txt" },
    });

    expect(blockedAfterDisarm).toEqual({
      ok: false,
      error: "Artifacts bridge not armed for this tab",
    });
  });
});
