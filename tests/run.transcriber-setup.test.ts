import { describe, expect, it } from "vitest";
import { handleTranscriberCliRequest } from "../src/run/transcriber-cli.js";
import { parseTestProgram } from "./helpers/cli-program.js";
import { captureStream } from "./helpers/streams.js";

describe("transcriber setup", () => {
  it.each(["parakeet", "canary"])("prints a runnable command template for %s", async (model) => {
    const stdout = captureStream();
    await handleTranscriberCliRequest({
      program: parseTestProgram("transcriber", "setup", "--model", model),
      envForRun: {
        SUMMARIZE_LOCALE: "en",
        PATH: "",
        SUMMARIZE_WHISPER_CPP_BINARY: "nonexistent-test-binary",
      },
      stdout: stdout.stream,
    });
    const examples = stdout
      .getText()
      .split("\n")
      .filter((line) => line.trimStart().startsWith("export "));
    expect(examples).toEqual([
      `  export SUMMARIZE_ONNX_${model.toUpperCase()}_CMD='["sherpa-onnx", "--tokens", "{vocab}", "--offline-ctc-model", "{model}", "--input-wav", "{input}"]'`,
    ]);
  });

  it("omits the setup example when a command is already configured", async () => {
    const stdout = captureStream();
    await handleTranscriberCliRequest({
      program: parseTestProgram("transcriber", "setup", "--model", "canary"),
      envForRun: {
        PATH: "",
        SUMMARIZE_ONNX_PARAKEET_CMD: "synthetic-onnx {input}",
        SUMMARIZE_WHISPER_CPP_BINARY: "nonexistent-test-binary",
      },
      stdout: stdout.stream,
    });
    expect(stdout.getText()).not.toContain("export SUMMARIZE_ONNX_");
  });
});
