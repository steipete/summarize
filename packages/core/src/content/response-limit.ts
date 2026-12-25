export const MAX_DOCUMENT_BYTES = 32 * 1024 * 1024;

type Limit = { label: string; maxBytes: number };
type ChunkHandler = (chunk: Uint8Array, received: number) => void;

async function readChunks(
  response: Response,
  { label, maxBytes }: Limit,
  onChunk: ChunkHandler,
  readBuffered: () => Promise<Uint8Array>,
): Promise<number> {
  const tooLarge = (size: number) =>
    new Error(`${label} too large (${size} bytes). Limit is ${maxBytes} bytes.`);
  const declared = Number(response.headers.get("content-length"));
  const encoding = response.headers.get("content-encoding")?.trim().toLowerCase();
  if ((!encoding || encoding === "identity") && Number.isFinite(declared) && declared > maxBytes) {
    await response.body?.cancel().catch(() => {});
    throw tooLarge(declared);
  }
  if (!response.body) {
    const bytes = await readBuffered();
    if (bytes.byteLength > maxBytes) throw tooLarge(bytes.byteLength);
    if (bytes.byteLength) onChunk(bytes, bytes.byteLength);
    return bytes.byteLength;
  }

  const reader = response.body.getReader();
  let received = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return received;
      if (!value?.byteLength) continue;
      received += value.byteLength;
      if (received > maxBytes) throw tooLarge(received);
      onChunk(value, received);
    }
  } catch (error) {
    await reader.cancel().catch(() => {});
    throw error;
  } finally {
    reader.releaseLock();
  }
}

export async function readResponseBytesWithLimit(
  response: Response,
  limit: Limit,
): Promise<Uint8Array> {
  let bytes = new Uint8Array();
  const received = await readChunks(
    response,
    limit,
    (chunk, total) => {
      if (total > bytes.byteLength) {
        const capacity = Math.min(limit.maxBytes, Math.max(total, bytes.byteLength * 2));
        const next = new Uint8Array(capacity);
        next.set(bytes);
        bytes = next;
      }
      bytes.set(chunk, total - chunk.byteLength);
    },
    async () => new Uint8Array(await response.arrayBuffer()),
  );
  return bytes.subarray(0, received);
}

export async function readResponseTextWithLimit(
  response: Response,
  limit: Limit,
  onChunk?: ChunkHandler,
): Promise<string> {
  const decoder = new TextDecoder();
  let text = "";
  await readChunks(
    response,
    limit,
    (chunk, received) => {
      onChunk?.(chunk, received);
      text += decoder.decode(chunk, { stream: true });
    },
    async () => new TextEncoder().encode(await response.text()),
  );
  return text + decoder.decode();
}

export function readDocumentText(response: Response, onChunk?: ChunkHandler): Promise<string> {
  return readResponseTextWithLimit(
    response,
    { label: "Document", maxBytes: MAX_DOCUMENT_BYTES },
    onChunk,
  );
}
