import { execFile } from "node:child_process";
import { promises as fs } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterEach, describe, expect, it } from "vitest";
import { transcribeWithWhisperCppFile } from "../packages/core/src/transcription/whisper/whisper-cpp.js";

const execFileAsync = promisify(execFile);
const directories: string[] = [];

afterEach(async () => {
  await Promise.all(
    directories.splice(0).map((path) => fs.rm(path, { recursive: true, force: true })),
  );
});

async function hangBinary(root: string): Promise<string> {
  if (process.platform === "win32") {
    const sourceDir = join(root, "hang");
    await fs.mkdir(sourceDir);
    await fs.writeFile(join(sourceDir, "go.mod"), "module hang\n\ngo 1.22\n", "utf8");
    await fs.writeFile(
      join(sourceDir, "main.go"),
      `package main

import (
  "os"
  "strconv"
  "time"
)

func main() {
  if len(os.Args) > 1 && os.Args[1] == "--help" {
    os.Exit(0)
  }
  if path := os.Getenv("SUMMARIZE_TEST_PID_FILE"); path != "" {
    _ = os.WriteFile(path, []byte(strconv.Itoa(os.Getpid())), 0o644)
  }
  time.Sleep(time.Hour)
}
`,
      "utf8",
    );
    const exe = join(root, "hang.exe");
    await execFileAsync("go", ["build", "-o", exe, "."], { cwd: sourceDir });
    return exe;
  }

  const script = join(root, "hang.sh");
  await fs.writeFile(
    script,
    `#!/bin/sh
if [ "$1" = "--help" ]; then exit 0; fi
if [ -n "$SUMMARIZE_TEST_PID_FILE" ]; then printf '%s' "$$" > "$SUMMARIZE_TEST_PID_FILE"; fi
sleep 3600
`,
    "utf8",
  );
  await fs.chmod(script, 0o755);
  return script;
}

describe("whisper.cpp transcription deadline", () => {
  it("stops a whisper.cpp process that never exits", async () => {
    const root = await fs.mkdtemp(join(tmpdir(), "whisper-deadline-"));
    directories.push(root);
    const binary = await hangBinary(root);
    const modelPath = join(root, "ggml-base.bin");
    const filePath = join(root, "audio.wav");
    const pidFile = join(root, "pid");
    await fs.writeFile(modelPath, new Uint8Array([1]));
    await fs.writeFile(filePath, new Uint8Array([1, 2, 3]));
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const result = await Promise.race([
        transcribeWithWhisperCppFile({
          filePath,
          mediaType: "audio/wav",
          totalDurationSeconds: null,
          timeoutMs: 300,
          env: {
            SUMMARIZE_DISABLE_LOCAL_WHISPER_CPP: "0",
            SUMMARIZE_WHISPER_CPP_BINARY: binary,
            SUMMARIZE_WHISPER_CPP_MODEL_PATH: modelPath,
            SUMMARIZE_TEST_PID_FILE: pidFile,
          },
        }),
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(() => reject(new Error("test watchdog")), 15_000);
        }),
      ]);
      expect(result.error?.message).toMatch(/timed out/i);
    } finally {
      clearTimeout(timer);
      const pid = Number(await fs.readFile(pidFile, "utf8").catch(() => ""));
      if (pid) {
        try {
          process.kill(pid);
        } catch {
          // The deadline already stopped the child.
        }
      }
    }
  }, 60_000);
});
