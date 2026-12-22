import {
  createOscProgressController as createController,
  type OscProgressController,
  type OscProgressOptions,
} from "osc-progress";
export { startOscProgress, supportsOscProgress, type OscProgressController } from "osc-progress";

export function createOscProgressController(options: OscProgressOptions): OscProgressController {
  const controller = createController(options);
  const holdMs = 2000;
  let lastPercentAt = 0;

  return {
    setIndeterminate: (label: string) => {
      if (lastPercentAt > 0 && Date.now() - lastPercentAt < holdMs) {
        return;
      }
      controller.setIndeterminate(label);
    },
    setPercent: (label: string, percent: number) => {
      lastPercentAt = Date.now();
      controller.setPercent(label, percent);
    },
    clear: () => {
      lastPercentAt = 0;
      controller.clear();
    },
  };
}
