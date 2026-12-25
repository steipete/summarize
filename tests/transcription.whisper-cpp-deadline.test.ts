import { promises as fs } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { transcribeWithWhisperCppFile } from "../packages/core/src/transcription/whisper/whisper-cpp.js";
import { expectWorkerStopped } from "./helpers/worker-exit.js";

describe.skipIf(process.platform === "win32")("whisper.cpp transcription deadline", () => {
  it("waits for a quiet file writer after its wrapper closes both pipes", async () => {
    const root = await fs.mkdtemp(join(tmpdir(), "whisper-writer-"));
    try {
      const binary = join(root, "whisper-cli");
      const modelPath = join(root, "ggml-base.bin");
      const filePath = join(root, "audio.wav");
      await fs.writeFile(modelPath, "model");
      await fs.writeFile(filePath, "audio");
      await fs.writeFile(
        binary,
        `#!/bin/sh
while [ "$1" != "--output-file" ]; do shift; done
( sleep 0.2; printf 'finished' > "$2.txt" ) </dev/null >/dev/null 2>&1 &
exit 0
`,
        { mode: 0o700 },
      );
      const result = await transcribeWithWhisperCppFile({
        filePath,
        mediaType: "audio/wav",
        totalDurationSeconds: null,
        env: { SUMMARIZE_WHISPER_CPP_BINARY: binary, SUMMARIZE_WHISPER_CPP_MODEL_PATH: modelPath },
      });
      expect(result.text).toBe("finished");
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  });

  it.each(["timeout", "failure", "quiet worker timeout"])(
    "cleans up descendants and partial text on %s",
    async (mode) => {
      const root = await fs.mkdtemp(join(tmpdir(), "whisper-deadline-"));
      try {
        const binary = join(root, "whisper-cli");
        const modelPath = join(root, "ggml-base.bin");
        const filePath = join(root, "audio.wav");
        await fs.writeFile(modelPath, "model");
        await fs.writeFile(filePath, "audio");
        await fs.writeFile(
          binary,
          `#!/bin/sh
while [ "$#" -gt 0 ]; do
  if [ "$1" = "--output-file" ]; then
    shift
    printf 'partial' > "$1.txt"
    printf '%s' "$1.txt" > "$RECORD/output"
    break
  fi
  shift
done
sleep 8 </dev/null >/dev/null 2>&1 &
printf '%s' "$!" > "$RECORD/pid"
${mode === "timeout" ? "wait" : mode === "failure" ? "exit 1" : "exit 0"}
`,
          { mode: 0o700 },
        );
        const result = await transcribeWithWhisperCppFile({
          filePath,
          mediaType: "audio/wav",
          totalDurationSeconds: null,
          env: {
            SUMMARIZE_WHISPER_CPP_BINARY: binary,
            SUMMARIZE_WHISPER_CPP_MODEL_PATH: modelPath,
            SUMMARIZE_LOCAL_TRANSCRIPTION_IDLE_TIMEOUT_MS: "500",
            RECORD: root,
          },
        });
        expect(result.error?.message).toMatch(mode === "failure" ? /failed \(1\)/ : /timed out/);
        const pid = Number(await fs.readFile(join(root, "pid"), "utf8"));
        await expectWorkerStopped(pid);
        const output = await fs.readFile(join(root, "output"), "utf8");
        await expect(fs.stat(output)).rejects.toMatchObject({ code: "ENOENT" });
        expect(await fs.readFile(filePath, "utf8")).toBe("audio");
      } finally {
        await fs.rm(root, { recursive: true, force: true });
      }
    },
  );
});
