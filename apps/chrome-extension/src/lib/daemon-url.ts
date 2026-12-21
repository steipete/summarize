import { loadSettings } from "./settings";

export function daemonOrigin(port: string): string {
  return new URL(`http://127.0.0.1:${port}`).origin;
}

export async function getDaemonOrigin(): Promise<string> {
  const { daemonPort } = await loadSettings();
  return daemonOrigin(daemonPort);
}
