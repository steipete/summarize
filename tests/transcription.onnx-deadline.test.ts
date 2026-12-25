import { promises as fs } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  transcribeWithOnnxCli,
  transcribeWithOnnxCliFile,
} from "../packages/core/src/transcription/onnx-cli.js";
import { expectWorkerStopped } from "./helpers/worker-exit.js";

const directories: string[] = [];

afterEach(async () => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  await Promise.all(
    directories.splice(0).map((path) => fs.rm(path, { recursive: true, force: true })),
  );
});

async function workspace() {
  const root = await fs.mkdtemp(join(tmpdir(), "onnx-deadline-"));
  directories.push(root);
  const modelDir = join(root, "cache", "parakeet");
  const options = {
    model: "parakeet" as const,
    filePath: join(root, "input.wav"),
    mediaType: "audio/wav",
    env: {
      SUMMARIZE_ONNX_CACHE_DIR: join(root, "cache"),
      SUMMARIZE_ONNX_MODEL_BASE_URL: "https://example.invalid/model",
      SUMMARIZE_ONNX_PARAKEET_CMD: JSON.stringify([
        process.execPath,
        "-e",
        "process.stdout.write('ok')",
      ]),
    },
  };
  return { root, modelDir, options };
}

describe("onnx transcription deadline", () => {
  it("aborts a model request stalled before headers", async () => {
    const { modelDir, options } = await workspace();
    vi.spyOn(global, "fetch").mockImplementation((_input, init) => {
      return new Promise((_resolve, reject) => {
        const signal = init?.signal;
        signal?.addEventListener("abort", () => reject(signal.reason), { once: true });
      });
    });
    const result = await transcribeWithOnnxCliFile({ ...options, timeoutMs: 100 });
    expect(result.error?.message).toMatch(/download timed out/i);
    expect(await fs.readdir(modelDir)).toEqual([]);
  });

  it("cancels a stalled body, removes the partial file and retries from scratch", async () => {
    const { modelDir, options } = await workspace();
    const cancel = vi.fn();
    const stalled = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(Buffer.from("partial"));
      },
      cancel,
    });
    const fetchMock = vi
      .spyOn(global, "fetch")
      .mockResolvedValueOnce(new Response(stalled))
      .mockResolvedValueOnce(new Response("complete"))
      .mockResolvedValueOnce(new Response("vocab"));
    const result = await transcribeWithOnnxCliFile({ ...options, timeoutMs: 100 });
    expect(result.error?.message).toMatch(/download timed out/i);
    expect(cancel).toHaveBeenCalledOnce();
    expect(await fs.readdir(modelDir)).toEqual([]);
    expect((await transcribeWithOnnxCliFile(options)).text).toBe("ok");
    expect(await fs.readFile(join(modelDir, "model.onnx"), "utf8")).toBe("complete");
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("allows an active download to take longer than ten minutes", async () => {
    const { modelDir, options } = await workspace();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    let stream!: ReadableStreamDefaultController<Uint8Array>;
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        stream = controller;
      },
    });
    vi.spyOn(global, "fetch")
      .mockResolvedValueOnce(new Response(body))
      .mockResolvedValueOnce(new Response("vocab"));
    const work = transcribeWithOnnxCliFile(options);
    for (let i = 1; i <= 4; i++) {
      stream.enqueue(Buffer.from("x"));
      await vi.waitFor(async () => {
        const [file] = await fs.readdir(modelDir);
        expect((await fs.stat(join(modelDir, file))).size).toBe(i);
      });
      await vi.advanceTimersByTimeAsync(4 * 60_000);
    }
    stream.close();
    expect((await work).text).toBe("ok");
    expect(await fs.readFile(join(modelDir, "model.onnx"), "utf8")).toBe("xxxx");
  });

  it.each([
    new Response("short", { headers: { "content-length": "500" } }),
    new Response("range", { status: 206 }),
    new Response(""),
  ])("does not cache an incomplete response %#", async (response) => {
    const { modelDir, options } = await workspace();
    vi.spyOn(global, "fetch").mockResolvedValue(response);
    const result = await transcribeWithOnnxCliFile(options);
    expect(result.error?.message).toContain("model download failed");
    expect(await fs.readdir(modelDir)).toEqual([]);
  });

  it("waits for a successful wrapper's worker to finish writing the transcript", async () => {
    const { modelDir, options } = await workspace();
    await fs.mkdir(modelDir, { recursive: true });
    await fs.writeFile(join(modelDir, "model.onnx"), "model");
    await fs.writeFile(join(modelDir, "vocab.txt"), "vocabulary");
    options.env.SUMMARIZE_ONNX_PARAKEET_CMD = JSON.stringify([
      process.execPath,
      "-e",
      `require("node:child_process").spawn(process.execPath,
        ["-e", "setTimeout(() => console.log('finished'), 200)"],
        { stdio: "inherit", detached: process.platform === "win32" }).unref();`,
    ]);
    const result = await transcribeWithOnnxCliFile(options);
    expect(result.text).toBe("finished");
  });

  it("returns complete stdout even when a quiet helper remains", async () => {
    const { root, modelDir, options } = await workspace();
    await fs.mkdir(modelDir, { recursive: true });
    await fs.writeFile(join(modelDir, "model.onnx"), "model");
    await fs.writeFile(join(modelDir, "vocab.txt"), "vocab");
    const record = join(root, "helper");
    options.env.SUMMARIZE_ONNX_PARAKEET_CMD = JSON.stringify([
      process.execPath,
      "-e",
      `const helper = require("node:child_process").spawn(process.execPath,
        ["-e", "setTimeout(() => {}, 20000)"],
        { stdio: "ignore", detached: process.platform === "win32" });
        require("node:fs").writeFileSync(process.argv[1], String(helper.pid));
        helper.unref();
        console.log("finished");`,
      record,
    ]);
    const result = await transcribeWithOnnxCliFile({
      ...options,
      timeoutMs: process.platform === "win32" ? 8000 : 1000,
    });
    expect(result.text).toBe("finished");
    await expectWorkerStopped(Number(await fs.readFile(record, "utf8")));
  });

  it("keeps argv and stdout intact with an idle limit", async () => {
    const { modelDir, options } = await workspace();
    await fs.mkdir(modelDir, { recursive: true });
    await fs.writeFile(join(modelDir, "model.onnx"), "model");
    await fs.writeFile(join(modelDir, "vocab.txt"), "vocabulary");
    const argument = 'audio "sample" & 100% \\';
    options.env.SUMMARIZE_ONNX_PARAKEET_CMD = JSON.stringify([
      "node",
      "-e",
      "process.stdout.write(process.argv[1])",
      argument,
    ]);
    const result = await transcribeWithOnnxCliFile({ ...options, timeoutMs: 10_000 });
    expect(result.text).toBe(argument);
  });

  it.each(["idle", "failure"])("stops a worker after two launchers exit (%s)", async (mode) => {
    const { root, modelDir, options } = await workspace();
    await fs.mkdir(modelDir, { recursive: true });
    await fs.writeFile(join(modelDir, "model.onnx"), "model");
    await fs.writeFile(join(modelDir, "vocab.txt"), "vocabulary");
    const record = join(root, "worker");
    const launcher = join(root, "launch worker.cjs");
    await fs.writeFile(
      launcher,
      `
      const { spawn } = require("node:child_process");
      const options = { stdio: "inherit", detached: process.platform === "win32" };
      if (process.argv[3]) {
        const launcher = spawn(process.execPath, [__filename, process.argv[2]], options);
        launcher.on("exit", () => { process.exitCode = ${mode === "failure" ? 1 : 0}; });
      } else {
        const worker = spawn(process.execPath, ["-e", "setTimeout(() => {}, 20000)"], options);
        require("node:fs").writeFileSync(process.argv[2], String(worker.pid));
        worker.unref();
      }
    `,
    );
    options.env.SUMMARIZE_ONNX_PARAKEET_CMD = JSON.stringify([
      process.execPath,
      launcher,
      record,
      "{input}",
    ]);
    const result = await transcribeWithOnnxCliFile({
      ...options,
      timeoutMs: mode === "failure" ? undefined : process.platform === "win32" ? 6000 : 1500,
    });
    expect(result.error?.message).toMatch(mode === "failure" ? /failed \(1\)/ : /timed out/);
    const pid = Number(await fs.readFile(record, "utf8"));
    await expectWorkerStopped(pid);
  });

  it("stops a silent ONNX process and removes its staged input", async () => {
    const { root, modelDir, options } = await workspace();
    const record = join(root, "record");
    await fs.mkdir(modelDir, { recursive: true });
    await fs.writeFile(join(modelDir, "model.onnx"), "model");
    await fs.writeFile(join(modelDir, "vocab.txt"), "vocabulary");
    const result = await transcribeWithOnnxCli({
      model: options.model,
      mediaType: options.mediaType,
      filename: "input.wav",
      bytes: Buffer.from("audio"),
      env: {
        ...options.env,
        SUMMARIZE_LOCAL_TRANSCRIPTION_IDLE_TIMEOUT_MS:
          process.platform === "win32" ? "4000" : "750",
        SUMMARIZE_ONNX_PARAKEET_CMD: JSON.stringify([
          process.execPath,
          "-e",
          "require('node:fs').writeFileSync(process.argv[1],process.argv[2]);setTimeout(()=>{},20000)",
          record,
          "{input}",
        ]),
      },
    });
    expect(result.error?.message).toMatch(/timed out/i);
    await expect(fs.stat(await fs.readFile(record, "utf8"))).rejects.toMatchObject({
      code: "ENOENT",
    });
  });
});
