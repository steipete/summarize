import { daemonFetch } from "../../lib/daemon-fetch";
import { isDaemonTimeout, probeDaemon } from "../../lib/daemon-probe";
import { getDaemonOrigin } from "../../lib/daemon-url";
import {
  LocalizedError,
  message as uiMessage,
  resolveText,
  type LocalizedDescriptor,
} from "../../lib/i18n";

export type FetchErrorContext =
  | "daemonSlides"
  | "directProvider"
  | "daemonRequest"
  | "directChat"
  | "daemonChat"
  | "chatHistory"
  | "directHover"
  | "daemonHover"
  | "health"
  | "ping";
export type DaemonCheck = { ok: boolean; error?: string; localized?: LocalizedDescriptor };

function failure(localized: LocalizedDescriptor): DaemonCheck {
  return { ok: false, error: resolveText(localized, "en"), localized };
}

async function checkDaemon(context: "health" | "ping", token?: string): Promise<DaemonCheck> {
  try {
    const origin = await getDaemonOrigin();
    const path = context === "health" ? "/health" : "/v1/ping";
    const res = await probeDaemon(daemonFetch, origin + path, { token });
    return res.ok ? { ok: true } : { ok: false, error: `${res.status} ${res.statusText}` };
  } catch (err) {
    if (isDaemonTimeout(err)) return failure(uiMessage("error.daemonTimeout"));
    return failure(friendlyFetchError(err, context).localized);
  }
}

export function daemonHealth(): Promise<DaemonCheck> {
  return checkDaemon("health");
}

export function daemonPing(token: string): Promise<DaemonCheck> {
  return checkDaemon("ping", token);
}

export function friendlyFetchError(err: unknown, context: FetchErrorContext) {
  const text = err instanceof Error ? err.message : String(err);
  const label = uiMessage("error.requestContext", { kind: context });
  const daemon = !["directProvider", "directChat", "directHover"].includes(context);
  const localized =
    text.toLowerCase() === /* i18n-ignore: Native fetch diagnostic. */ "failed to fetch"
      ? uiMessage(daemon ? "error.fetch" : "error.network", { context: label })
      : uiMessage("error.context", {
          context: label,
          error: err instanceof LocalizedError ? err.localized : text,
        });
  return { message: resolveText(localized, "en"), localized };
}
