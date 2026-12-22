import { message as uiMessage } from "../../lib/i18n";
import type { LocalizedText } from "../../lib/i18n";
export function createOptionsSaveRuntime(options: {
  isInitializing: () => boolean;
  setStatus: (text: LocalizedText) => void;
  flashStatus: (text: LocalizedText, duration?: number) => void;
  persist: () => Promise<void>;
}) {
  const { isInitializing, setStatus, flashStatus, persist } = options;
  let saveTimer: ReturnType<typeof globalThis.setTimeout> | 0 = 0;
  let saveInFlight = false;
  let queuedResolvers: Array<() => void> = [];

  const formatSaveError = (error: unknown) => {
    const message = error instanceof Error ? error.message.trim() : String(error).trim();
    return uiMessage("settings.saveFailed", { error: message, hasError: Boolean(message) });
  };

  const saveNow = async () => {
    if (saveInFlight) {
      // Resolve callers only after the write containing their changes.
      await new Promise<void>((resolve) => {
        queuedResolvers.push(resolve);
      });
      return;
    }
    saveInFlight = true;
    setStatus(uiMessage("settings.saving"));
    try {
      await persist();
      flashStatus(uiMessage("saved"));
    } catch (error) {
      setStatus(formatSaveError(error));
    } finally {
      saveInFlight = false;
      if (queuedResolvers.length) {
        const resolvers = queuedResolvers;
        queuedResolvers = [];
        void saveNow().finally(() => {
          for (const resolve of resolvers) {
            resolve();
          }
        });
      }
    }
  };

  const scheduleAutoSave = (delay = 500) => {
    if (isInitializing()) return;
    globalThis.clearTimeout(saveTimer);
    saveTimer = globalThis.setTimeout(() => {
      void saveNow();
    }, delay);
  };

  return { saveNow, scheduleAutoSave };
}
