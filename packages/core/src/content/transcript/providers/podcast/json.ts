import { isRecord } from "../../utils.js";

export function getRecordString(
  record: Record<string, unknown> | undefined,
  key: string,
): string | null {
  const value = record?.[key];
  return typeof value === "string" ? value : null;
}

export function durationInSeconds(ms: unknown): number | null {
  return typeof ms === "number" && Number.isFinite(ms) ? ms / 1000 : null;
}

export function getJsonRecord(
  value: unknown,
  ...path: string[]
): Record<string, unknown> | undefined {
  for (const key of path) {
    if (!isRecord(value)) return;
    value = value[key];
  }
  return isRecord(value) ? value : undefined;
}
