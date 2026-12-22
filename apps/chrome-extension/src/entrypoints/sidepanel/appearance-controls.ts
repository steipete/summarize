import { message as uiMessage } from "../../lib/i18n";
import { defaultSettings, type Settings } from "../../lib/settings";
import { applyTheme, type ColorMode, type ColorScheme } from "../../lib/theme";
import { mountCheckbox } from "../../ui/checkbox";
import { mountSidepanelLengthPicker, mountSidepanelPickers } from "./pickers";

export function createAppearanceControls(options: {
  autoToggleRoot: HTMLDivElement;
  pickersRoot: HTMLDivElement;
  lengthRoot: HTMLDivElement;
  patchSettings: typeof import("../../lib/settings").patchSettings;
  sendSetAuto: (checked: boolean) => void;
  sendSetLength: (value: string) => void;
  applyTypography: (fontFamily: string, fontSize: number, lineHeight: number) => void;
}) {
  let pickerSettings = {
    scheme: defaultSettings.colorScheme,
    mode: defaultSettings.colorMode,
    fontFamily: defaultSettings.fontFamily,
    length: defaultSettings.length,
  };

  let autoValue = false;

  const autoProps = () => ({
    id: "sidepanel-auto",
    label: uiMessage("auto.summarize"),
    checked: autoValue,
    onCheckedChange: (checked: boolean) => {
      autoValue = checked;
      options.sendSetAuto(checked);
    },
  });
  async function saveTheme(patch: { colorScheme: ColorScheme } | { colorMode: ColorMode }) {
    const next = await options.patchSettings(patch);
    pickerSettings = { ...pickerSettings, scheme: next.colorScheme, mode: next.colorMode };
    applyTheme({ scheme: next.colorScheme, mode: next.colorMode });
  }
  const pickerHandlers = {
    onSchemeChange: (colorScheme: ColorScheme) => void saveTheme({ colorScheme }),
    onModeChange: (colorMode: ColorMode) => void saveTheme({ colorMode }),
    onFontChange: (value: string) => {
      void (async () => {
        const next = await options.patchSettings({ fontFamily: value });
        pickerSettings = { ...pickerSettings, fontFamily: next.fontFamily };
        options.applyTypography(next.fontFamily, next.fontSize, next.lineHeight);
      })();
    },
    onLengthChange: (value: string) => {
      pickerSettings = { ...pickerSettings, length: value };
      options.sendSetLength(value);
    },
  };

  const pickerProps = () => ({
    scheme: pickerSettings.scheme,
    mode: pickerSettings.mode,
    fontFamily: pickerSettings.fontFamily,
    onSchemeChange: pickerHandlers.onSchemeChange,
    onModeChange: pickerHandlers.onModeChange,
    onFontChange: pickerHandlers.onFontChange,
  });
  const lengthProps = () => ({
    length: pickerSettings.length,
    onLengthChange: pickerHandlers.onLengthChange,
  });
  const pickers = mountSidepanelPickers(options.pickersRoot, pickerProps());
  const lengthPicker = mountSidepanelLengthPicker(options.lengthRoot, lengthProps());
  const autoToggle = mountCheckbox(options.autoToggleRoot, autoProps());

  return {
    getLengthValue: () => pickerSettings.length,
    getFontFamily: () => pickerSettings.fontFamily,
    setAutoValue: (checked: boolean) => {
      if (autoValue === checked) return;
      autoValue = checked;
      autoToggle.update(autoProps());
    },
    syncLengthFromState: (length: string) => {
      if (pickerSettings.length === length) return false;
      pickerSettings = { ...pickerSettings, length };
      lengthPicker.update(lengthProps());
      return true;
    },
    initializeFromSettings: (
      settings: Pick<
        Settings,
        | "autoSummarize"
        | "colorScheme"
        | "colorMode"
        | "fontFamily"
        | "length"
        | "fontSize"
        | "lineHeight"
      >,
    ) => {
      autoValue = settings.autoSummarize;
      autoToggle.update(autoProps());
      pickerSettings = {
        scheme: settings.colorScheme,
        mode: settings.colorMode,
        fontFamily: settings.fontFamily,
        length: settings.length,
      };
      pickers.update(pickerProps());
      lengthPicker.update(lengthProps());
      options.applyTypography(settings.fontFamily, settings.fontSize, settings.lineHeight);
      applyTheme({ scheme: settings.colorScheme, mode: settings.colorMode });
    },
  };
}
