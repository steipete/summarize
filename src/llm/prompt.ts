import type { ImageContent, TextContent, UserMessage } from "@earendil-works/pi-ai";
import type { Attachment } from "./attachments.js";

export type Prompt = {
  system?: string;
  userText: string;
  attachments?: Attachment[];
};

export function userTextAndImageMessage({
  text,
  imageBytes,
  mimeType,
  timestamp = Date.now(),
}: {
  text: string;
  imageBytes: Uint8Array;
  mimeType: string;
  timestamp?: number;
}): UserMessage {
  const parts: Array<TextContent | ImageContent> = [
    { type: "text", text },
    { type: "image", data: Buffer.from(imageBytes).toString("base64"), mimeType },
  ];
  return { role: "user", content: parts, timestamp };
}
