/** File name of a fake program that the current platform can start by its bare name. */
export const executableName = (name: string): string =>
  process.platform === "win32" ? `${name}.exe` : name;
