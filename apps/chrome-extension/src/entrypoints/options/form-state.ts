import { normalizeLocaleSetting } from "@steipete/summarize-core/localization";
import { readPresetOrCustomValue, resolvePresetOrCustom } from "../../lib/combo";
import type { createModelPresetsController } from "../../lib/model-presets";
import { normalizeSettingChoices, type DirectProvider, type Settings } from "../../lib/settings";
import type { ColorMode, ColorScheme } from "../../lib/theme";
import type { BooleanSettingsState } from "./boolean-settings";
import type { OptionsElements } from "./elements";

export function buildSavedOptionsSettings({
  current,
  defaults,
  elements,
  modelPresets,
  booleans,
  currentScheme,
  currentMode,
}: {
  current: Settings;
  defaults: Settings;
  elements: OptionsElements;
  modelPresets: ReturnType<typeof createModelPresetsController>;
  booleans: BooleanSettingsState;
  currentScheme: ColorScheme;
  currentMode: ColorMode;
}): Settings {
  const provider = elements.providerEl.value as DirectProvider;
  const rawRetries = elements.retriesEl.value.trim();
  const retries = rawRetries ? Number(rawRetries) : defaults.retries;
  return {
    uiLocale: normalizeLocaleSetting(elements.uiLocaleEl.value),
    token: elements.tokenEl.value || defaults.token,
    daemonPort: elements.daemonPortEl.value || defaults.daemonPort,
    daemonHintDismissed: current.daemonHintDismissed,
    summaryRuntime: booleans.summaryRuntime,
    provider,
    providerApiKeys: {
      ...current.providerApiKeys,
      [provider]: elements.providerApiKeyEl.value.trim(),
    },
    providerBaseUrls: {
      ...current.providerBaseUrls,
      [provider]: elements.providerBaseUrlEl.value.trim(),
    },
    model: modelPresets.readCurrentValue(),
    length: current.length,
    language: readPresetOrCustomValue({
      presetValue: elements.languagePresetEl.value,
      customValue: elements.languageCustomEl.value,
      defaultValue: defaults.language,
    }),
    promptOverride: elements.promptOverrideEl.value || defaults.promptOverride,
    hoverPrompt: elements.hoverPromptEl.value || defaults.hoverPrompt,
    autoSummarize: booleans.autoSummarize,
    hoverSummaries: booleans.hoverSummaries,
    chatEnabled: booleans.chatEnabled,
    automationEnabled: booleans.automationEnabled,
    slidesEnabled: current.slidesEnabled,
    slideRuntime: booleans.slideRuntime,
    slidesParallel: booleans.slidesParallel,
    slidesOcrEnabled: booleans.slidesOcrEnabled,
    slidesLayout: current.slidesLayout,
    summaryTimestamps: booleans.summaryTimestamps,
    extendedLogging: booleans.extendedLogging,
    autoCliFallback: booleans.autoCliFallback,
    autoCliOrder: elements.autoCliOrderEl.value || defaults.autoCliOrder,
    maxChars: Number(elements.maxCharsEl.value) || defaults.maxChars,
    ...normalizeSettingChoices({
      requestMode: elements.requestModeEl.value || defaults.requestMode,
      firecrawlMode: elements.firecrawlModeEl.value || defaults.firecrawlMode,
      markdownMode: elements.markdownModeEl.value || defaults.markdownMode,
      preprocessMode: elements.preprocessModeEl.value || defaults.preprocessMode,
      youtubeMode: elements.youtubeModeEl.value || defaults.youtubeMode,
      transcriber: elements.transcriberEl.value || defaults.transcriber,
    }),
    timeout: elements.timeoutEl.value || defaults.timeout,
    retries: Number.isFinite(retries) ? retries : defaults.retries,
    maxOutputTokens: elements.maxOutputTokensEl.value || defaults.maxOutputTokens,
    colorScheme: currentScheme || defaults.colorScheme,
    colorMode: currentMode || defaults.colorMode,
    fontFamily: elements.fontFamilyEl.value || defaults.fontFamily,
    fontSize: Number(elements.fontSizeEl.value) || defaults.fontSize,
    lineHeight: current.lineHeight,
  };
}

export function applyLoadedOptionsSettings({
  settings,
  defaults,
  languagePresets,
  elements,
}: {
  settings: Settings;
  defaults: Settings;
  languagePresets: readonly string[];
  elements: OptionsElements;
}) {
  elements.tokenEl.value = settings.token;
  elements.daemonPortEl.value = settings.daemonPort;
  elements.providerEl.value = settings.provider;
  elements.providerApiKeyEl.value = settings.providerApiKeys[settings.provider] ?? "";
  elements.providerBaseUrlEl.value = settings.providerBaseUrls[settings.provider] ?? "";
  {
    const resolved = resolvePresetOrCustom({
      value: settings.language,
      presets: languagePresets,
    });
    elements.languagePresetEl.value = resolved.presetValue;
    elements.languageCustomEl.hidden = !resolved.isCustom;
    elements.languageCustomEl.value = resolved.customValue;
  }
  elements.promptOverrideEl.value = settings.promptOverride;
  elements.hoverPromptEl.value = settings.hoverPrompt || defaults.hoverPrompt;
  elements.autoCliOrderEl.value = settings.autoCliOrder;
  elements.maxCharsEl.value = String(settings.maxChars);
  elements.requestModeEl.value = settings.requestMode;
  elements.firecrawlModeEl.value = settings.firecrawlMode;
  elements.markdownModeEl.value = settings.markdownMode;
  elements.preprocessModeEl.value = settings.preprocessMode;
  elements.youtubeModeEl.value = settings.youtubeMode;
  elements.transcriberEl.value = settings.transcriber;
  elements.timeoutEl.value = settings.timeout;
  elements.retriesEl.value = typeof settings.retries === "number" ? String(settings.retries) : "";
  elements.maxOutputTokensEl.value = settings.maxOutputTokens;
  elements.fontFamilyEl.value = settings.fontFamily;
  elements.fontSizeEl.value = String(settings.fontSize);
  elements.uiLocaleEl.value = settings.uiLocale;

  return {
    booleans: {
      autoSummarize: settings.autoSummarize,
      hoverSummaries: settings.hoverSummaries,
      chatEnabled: settings.chatEnabled,
      automationEnabled: settings.automationEnabled,
      slidesParallel: settings.slidesParallel,
      slideRuntime: settings.slideRuntime,
      summaryRuntime: settings.summaryRuntime,
      slidesOcrEnabled: settings.slidesOcrEnabled,
      summaryTimestamps: settings.summaryTimestamps,
      extendedLogging: settings.extendedLogging,
      autoCliFallback: settings.autoCliFallback,
    },
    colorScheme: settings.colorScheme,
    colorMode: settings.colorMode,
  };
}
