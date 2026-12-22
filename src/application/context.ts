import { resolveRunApiStatus } from "./api-status.js";
import { resolveConfigState, type ConfigState, type RunConfigInput } from "./config-state.js";
import { resolveCliAvailability } from "./environment.js";

export type RunContextState = ConfigState & {
  apiStatus: ReturnType<typeof resolveRunApiStatus>;
  cliAvailability: ReturnType<typeof resolveCliAvailability>;
  envForAuto: Record<string, string | undefined>;
};

export function resolveRunContextState({
  env,
  envForRun,
  configInput,
}: {
  env: Record<string, string | undefined>;
  envForRun: Record<string, string | undefined>;
  configInput: RunConfigInput;
}): RunContextState {
  const configState = resolveConfigState({
    envForRun,
    input: configInput,
  });
  const apiStatus = resolveRunApiStatus(envForRun, configState.configForCli);
  return {
    ...configState,
    apiStatus,
    cliAvailability: resolveCliAvailability({ env, config: configState.configForCli }),
    envForAuto: apiStatus.openrouterApiKey
      ? { ...envForRun, OPENROUTER_API_KEY: apiStatus.openrouterApiKey }
      : envForRun,
  };
}
