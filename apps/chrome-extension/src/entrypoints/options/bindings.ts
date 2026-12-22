import type { createModelPresetsController } from "../../lib/model-presets";
import { normalizeDaemonPort } from "../../lib/settings";
import type { OptionsElements } from "./elements";
import type { createLogsViewer } from "./logs-viewer";
import type { createProcessesViewer } from "./processes-viewer";

type OptionsBindingsArgs = {
  elements: OptionsElements;
  scheduleAutoSave: (delay?: number) => void;
  saveNow: () => Promise<void>;
  checkDaemonStatus: (token: string) => void;
  modelPresets: Pick<ReturnType<typeof createModelPresetsController>, "refreshPresets">;
  logsViewer: ReturnType<typeof createLogsViewer>;
  processesViewer: ReturnType<typeof createProcessesViewer>;
  copyToken: () => Promise<void>;
  refreshModelsIfStale: () => void;
  defaultHoverPrompt: string;
};

export function bindOptionsInputs({
  elements,
  scheduleAutoSave,
  saveNow,
  checkDaemonStatus,
  modelPresets,
  logsViewer,
  processesViewer,
  copyToken,
  refreshModelsIfStale,
  defaultHoverPrompt,
}: OptionsBindingsArgs) {
  function refreshDaemon() {
    const token = elements.tokenEl.value;
    void modelPresets.refreshPresets(token);
    checkDaemonStatus(token);
    logsViewer.handleTokenChanged();
    processesViewer.handleTokenChanged();
  }

  let refreshTimer = 0;
  elements.tokenEl.addEventListener("input", () => {
    window.clearTimeout(refreshTimer);
    refreshTimer = window.setTimeout(refreshDaemon, 350);
    scheduleAutoSave(600);
  });

  let portRefreshTimer = 0;
  elements.daemonPortEl.addEventListener("input", () => {
    window.clearTimeout(portRefreshTimer);
    portRefreshTimer = window.setTimeout(() => {
      elements.daemonPortEl.value = normalizeDaemonPort(elements.daemonPortEl.value);
      // The daemon origin is read from storage.
      void saveNow().then(refreshDaemon);
    }, 500);
  });

  elements.tokenCopyBtn.addEventListener("click", () => {
    void copyToken();
  });

  for (const input of [elements.modelPresetEl, elements.modelCustomEl]) {
    input.addEventListener("focus", refreshModelsIfStale);
    input.addEventListener("pointerdown", refreshModelsIfStale);
  }

  for (const [preset, custom] of [
    [elements.modelPresetEl, elements.modelCustomEl],
    [elements.languagePresetEl, elements.languageCustomEl],
  ] as const) {
    preset.addEventListener("change", () => {
      custom.hidden = preset.value !== "custom";
      if (!custom.hidden) custom.focus();
      scheduleAutoSave(200);
    });
  }
  elements.uiLocaleEl.addEventListener("change", () => {
    scheduleAutoSave(0);
  });

  elements.hoverPromptResetBtn.addEventListener("click", () => {
    elements.hoverPromptEl.value = defaultHoverPrompt;
    scheduleAutoSave(200);
  });

  for (const [input, delay] of [
    [elements.modelCustomEl, 600],
    [elements.languageCustomEl, 600],
    [elements.promptOverrideEl, 600],
    [elements.hoverPromptEl, 600],
    [elements.fontFamilyEl, 600],
    [elements.maxCharsEl, 400],
    [elements.timeoutEl, 400],
    [elements.retriesEl, 300],
    [elements.maxOutputTokensEl, 300],
    [elements.autoCliOrderEl, 300],
    [elements.fontSizeEl, 300],
  ] as const) {
    input.addEventListener("input", () => scheduleAutoSave(delay));
  }

  for (const select of [
    elements.requestModeEl,
    elements.firecrawlModeEl,
    elements.markdownModeEl,
    elements.preprocessModeEl,
    elements.youtubeModeEl,
    elements.transcriberEl,
  ]) {
    select.addEventListener("change", () => {
      scheduleAutoSave(200);
    });
  }

  for (const input of [elements.logsSourceEl, elements.logsTailEl]) {
    input.addEventListener("change", () => void logsViewer.refresh());
  }
  for (const input of [elements.logsParsedEl, ...elements.logsLevelInputs]) {
    input.addEventListener("change", logsViewer.render);
  }

  elements.logsAutoEl.addEventListener("change", () => {
    if (elements.logsAutoEl.checked) {
      logsViewer.startAuto();
      void logsViewer.refresh();
    } else {
      logsViewer.stopAuto();
    }
  });

  window.addEventListener("beforeunload", () => {
    logsViewer.stopAuto();
  });

  elements.formEl.addEventListener("submit", (event) => {
    event.preventDefault();
    void saveNow();
  });
}
