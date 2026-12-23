import { readResponseTextWithLimit } from "../../response-limit.js";

export const MAX_REMOTE_TRANSCRIPT_BYTES = 5 * 1024 * 1024;

export function readTranscriptTextWithLimit(
  res: Response,
  maxBytes = MAX_REMOTE_TRANSCRIPT_BYTES,
): Promise<string> {
  return readResponseTextWithLimit(res, { label: "transcript", maxBytes });
}
