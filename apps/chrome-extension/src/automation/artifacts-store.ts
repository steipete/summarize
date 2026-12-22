type ArtifactRecord = {
  fileName: string;
  mimeType: string;
  contentBase64: string;
  size: number;
  createdAt: string;
  updatedAt: string;
};

type ArtifactPayload = {
  fileName: string;
  content: unknown;
  mimeType?: string;
};

const STORAGE_PREFIX = "automation.artifacts";

function getStorage() {
  // Prefer session storage so artifacts reset with the session.
  return chrome.storage?.session ?? chrome.storage?.local;
}

function buildStorageKey(tabId: number) {
  return `${STORAGE_PREFIX}.${tabId}`;
}

function toBinaryString(bytes: Uint8Array) {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return binary;
}

function encodeContent(input: unknown) {
  let bytes: Uint8Array;
  let mimeType: string;
  if (input instanceof ArrayBuffer || ArrayBuffer.isView(input)) {
    bytes = new Uint8Array(input instanceof ArrayBuffer ? input : input.buffer);
    mimeType = "application/octet-stream";
  } else {
    const json = typeof input === "object";
    const text = json ? JSON.stringify(input, null, 2) : String(input ?? "");
    bytes = new TextEncoder().encode(text);
    mimeType = json ? "application/json" : "text/plain";
  }
  return { contentBase64: btoa(toBinaryString(bytes)), size: bytes.length, mimeType };
}

async function loadArtifacts(tabId: number): Promise<Record<string, ArtifactRecord>> {
  const store = getStorage();
  if (!store) return {};
  const key = buildStorageKey(tabId);
  const res = await store.get(key);
  const raw = res?.[key];
  if (!raw || typeof raw !== "object") return {};
  return raw as Record<string, ArtifactRecord>;
}

async function saveArtifacts(tabId: number, records: Record<string, ArtifactRecord>) {
  const store = getStorage();
  if (!store) return;
  await store.set({ [buildStorageKey(tabId)]: records });
}

export function artifactInfo({ fileName, mimeType, size, updatedAt }: ArtifactRecord) {
  return { fileName, mimeType, size, updatedAt };
}

export async function listArtifacts(tabId: number) {
  return Object.values(await loadArtifacts(tabId)).map(artifactInfo);
}

export async function getArtifactRecord(
  tabId: number,
  fileName: string,
): Promise<ArtifactRecord | null> {
  const records = await loadArtifacts(tabId);
  const key = fileName.trim();
  return records[key] ?? null;
}

export async function upsertArtifact(
  tabId: number,
  payload: ArtifactPayload & { contentBase64?: string },
): Promise<ArtifactRecord> {
  const key = payload.fileName.trim();
  if (!key) throw new Error("Missing fileName");
  const records = await loadArtifacts(tabId);
  const now = new Date().toISOString();

  const encoded =
    typeof payload.contentBase64 === "string" && payload.contentBase64.length > 0
      ? {
          contentBase64: payload.contentBase64,
          size: Math.round((payload.contentBase64.length * 3) / 4),
          mimeType: "application/octet-stream",
        }
      : encodeContent(payload.content);
  const record: ArtifactRecord = {
    fileName: key,
    mimeType: payload.mimeType ?? encoded.mimeType,
    contentBase64: encoded.contentBase64,
    size: encoded.size,
    createdAt: records[key]?.createdAt ?? now,
    updatedAt: now,
  };

  records[key] = record;
  await saveArtifacts(tabId, records);
  return record;
}

export async function deleteArtifact(tabId: number, fileName: string): Promise<boolean> {
  const key = fileName.trim();
  if (!key) return false;
  const records = await loadArtifacts(tabId);
  if (!records[key]) return false;
  delete records[key];
  await saveArtifacts(tabId, records);
  return true;
}

function decodeArtifact(record: ArtifactRecord): string {
  const binary = atob(record.contentBase64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

export function artifactValue(record: ArtifactRecord, asBase64?: boolean): unknown {
  if (asBase64) return record;
  const json = record.mimeType === "application/json" || record.fileName.endsWith(".json");
  if (!json && !record.mimeType.startsWith("text/")) return record;
  const text = decodeArtifact(record);
  if (json) {
    try {
      return JSON.parse(text);
    } catch {
      return text;
    }
  }
  return text;
}
