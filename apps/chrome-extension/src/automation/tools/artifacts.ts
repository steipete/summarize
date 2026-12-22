import {
  deleteArtifact,
  getArtifactRecord,
  listArtifacts,
  artifactValue,
  upsertArtifact,
} from "../artifacts-store";
import { getActiveTabId } from "./active-tab";

export type ArtifactsToolArgs = {
  action: "list" | "get" | "create" | "update" | "delete";
  fileName?: string;
  content?: unknown;
  mimeType?: string;
  contentBase64?: string;
  asBase64?: boolean;
};

function formatArtifactValue(value: unknown): string {
  if (value == null) return "null";
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

export async function executeArtifactsTool(
  args: ArtifactsToolArgs,
): Promise<{ text: string; details?: unknown }> {
  const tabId = await getActiveTabId();
  const action = args.action;

  if (action === "list") {
    const items = await listArtifacts(tabId);
    const text =
      items.length === 0
        ? "No artifacts found."
        : items
            .map((item) => `- ${item.fileName} (${item.mimeType}, ${item.size} bytes)`)
            .join("\n");
    return { text, details: { artifacts: items } };
  }

  if (!args.fileName) throw new Error("Missing fileName");

  if (action === "get") {
    const record = await getArtifactRecord(tabId, args.fileName);
    if (!record) throw new Error(`Artifact not found: ${args.fileName}`);
    const text = formatArtifactValue(artifactValue(record, args.asBase64));
    return { text, details: { artifact: record } };
  }

  if (action === "create" || action === "update") {
    const existing = await getArtifactRecord(tabId, args.fileName);
    if (action === "create" && existing)
      throw new Error(`Artifact already exists: ${args.fileName}`);
    if (action === "update" && !existing) throw new Error(`Artifact not found: ${args.fileName}`);
    const record = await upsertArtifact(tabId, {
      fileName: args.fileName,
      content: args.content,
      mimeType: args.mimeType,
      contentBase64: args.contentBase64,
    });
    return {
      text: `Saved artifact ${record.fileName} (${record.mimeType}, ${record.size} bytes)`,
      details: { artifact: record },
    };
  }

  if (action === "delete") {
    const deleted = await deleteArtifact(tabId, args.fileName);
    return {
      text: deleted ? `Deleted artifact ${args.fileName}` : `Artifact not found: ${args.fileName}`,
    };
  }

  throw new Error(`Unknown artifacts action: ${action}`);
}
