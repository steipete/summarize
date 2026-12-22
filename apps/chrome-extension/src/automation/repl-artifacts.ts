import {
  deleteArtifact,
  getArtifactRecord,
  listArtifacts,
  artifactInfo,
  artifactValue,
  upsertArtifact,
} from "./artifacts-store";
import { getActiveTabId } from "./tools/active-tab";

export type ArtifactRequest = {
  fileName?: string;
  content?: unknown;
  mimeType?: string;
  asBase64?: boolean;
};

export type ReplArtifactAction = ArtifactRequest & { action: "list" | "get" | "upsert" | "delete" };

export async function handleReplArtifactAction(payload: ReplArtifactAction): Promise<unknown> {
  return runArtifactAction(await getActiveTabId(), payload.action, payload);
}

export async function runArtifactAction(
  tabId: number,
  action: ReplArtifactAction["action"],
  payload: ArtifactRequest,
): Promise<unknown> {
  if (action === "list") return listArtifacts(tabId);
  if (action === "get") {
    if (!payload.fileName) throw new Error("Missing fileName");
    const record = await getArtifactRecord(tabId, payload.fileName);
    if (!record) throw new Error(`Artifact not found: ${payload.fileName}`);
    return artifactValue(record, payload.asBase64);
  }

  if (action === "upsert") {
    if (!payload.fileName) throw new Error("Missing fileName");
    const content = payload.content;
    const contentBase64 =
      typeof content === "object" &&
      content &&
      "contentBase64" in content &&
      typeof content.contentBase64 === "string"
        ? content.contentBase64
        : undefined;
    return artifactInfo(
      await upsertArtifact(tabId, {
        fileName: payload.fileName,
        content,
        mimeType: payload.mimeType,
        contentBase64,
      }),
    );
  }

  if (action === "delete") {
    if (!payload.fileName) throw new Error("Missing fileName");
    return { ok: await deleteArtifact(tabId, payload.fileName) };
  }
  throw new Error(`Unknown artifact action: ${action}`);
}
