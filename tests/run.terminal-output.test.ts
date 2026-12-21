import { describe, expect, it } from "vitest";
import { writeTerminalText } from "../src/run/terminal-output.js";
import { captureStream } from "./helpers/streams.js";

describe("terminal output", () => {
  it.each([
    ["text", false, false, "\n\nBody\n"],
    ["text", true, false, "\n\nBody\n"],
    ["markdown", false, false, "\n\nBody\n"],
    ["markdown", true, true, "\n\nBody\n"],
    ["summary", false, false, "Body\n"],
    ["summary", true, true, "\nBody\n"],
  ] as const)(
    "preserves the %s leading whitespace policy with tty=%s and plain=%s",
    (mode, isTTY, plain, expected) => {
      for (const tail of ["", "\n"]) {
        const output = captureStream();
        const stdout = Object.assign(output.stream, { isTTY });
        writeTerminalText({ stdout, env: {}, envForRun: {} }, "\n\nBody" + tail, mode, plain);
        expect(output.getText()).toBe(expected);
      }
    },
  );

  it.each(["summary", "markdown"] as const)("renders %s links once on a TTY", (mode) => {
    const output = captureStream();
    const stdout = Object.assign(output.stream, { isTTY: true });
    writeTerminalText(
      { stdout, env: {}, envForRun: { NO_COLOR: "1" } },
      "\n\n[Guide](https://example.org)",
      mode,
      false,
    );
    expect(output.getText()).toBe("\nGuide: https://example.org\n");
  });
});
