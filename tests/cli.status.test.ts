import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { runCli } from "../src/run.js";
import { executableName } from "./helpers/executable-name.js";
import { captureStream as collectStream } from "./helpers/streams.js";

function makeExecutable(dir: string, name: string): string {
  const file = join(dir, executableName(name));
  writeFileSync(file, "#!/bin/sh\nexit 0\n");
  chmodSync(file, 0o755);
  return file;
}

describe("summarize status", () => {
  it.each([false, true])(
    "preserves the compatible-provider host without URL secrets (verbose=%s)",
    async (verbose) => {
      const stdout = collectStream();
      await runCli(["status", ...(verbose ? ["--verbose"] : [])], {
        env: {
          HOME: mkdtempSync(join(tmpdir(), "summarize-status-host-")),
          PATH: "",
          OPENAI_BASE_URL:
            "https://fixture-user:fixture-password@models.example.test:4443/private-path?key=fixture-secret",
        },
        fetch: vi.fn() as unknown as typeof fetch,
        stdout: stdout.stream,
        stderr: collectStream().stream,
      });
      expect(stdout.getText()).toContain("OpenAI-compatible API (models.example.test:4443)");
      for (const secret of ["fixture-user", "fixture-password", "private-path", "fixture-secret"])
        expect(stdout.getText()).not.toContain(secret);
    },
  );
  it("shows the effective model without missing-provider noise", async () => {
    const home = mkdtempSync(join(tmpdir(), "summarize-status-empty-"));
    const stdout = collectStream();
    const stderr = collectStream();

    await runCli(["status"], {
      env: { HOME: home, PATH: "" },
      fetch: vi.fn() as unknown as typeof fetch,
      stdout: stdout.stream,
      stderr: stderr.stream,
    });

    expect(stdout.getText()).toBe("Model: auto (default)\n");
    expect(stdout.getText()).not.toContain("missing");
    expect(stderr.getText()).toBe("");
  });

  it.each(["en", "tr"])("lists configured providers and preserves paths (%s)", async (locale) => {
    const root = mkdtempSync(join(tmpdir(), "summarize-status-configured-"));
    const home = join(root, "Projects (old); Copy failed");
    const configDir = join(home, ".summarize");
    const binDir = join(home, "bin");
    mkdirSync(configDir, { recursive: true });
    mkdirSync(binDir, { recursive: true });
    const claudePath = makeExecutable(binDir, "claude");
    writeFileSync(
      join(configDir, "config.json"),
      JSON.stringify({
        model: "openai/gpt-5.5",
        models: {
          brief: { id: "openai/gpt-5-mini" },
          routed: {
            mode: "auto",
            rules: [{ candidates: ["openrouter/openai/gpt-5-mini"] }],
          },
        },
        env: { OPENAI_API_KEY: "secret-value" },
        cli: { enabled: ["claude"], claude: { model: "sonnet" } },
      }),
    );
    const stdout = collectStream();
    const stderr = collectStream();

    await runCli(["status", "--verbose", "--locale", locale], {
      env: { HOME: home, PATH: binDir },
      fetch: vi.fn() as unknown as typeof fetch,
      stdout: stdout.stream,
      stderr: stderr.stream,
    });

    const out = stdout.getText();
    expect(out).toContain("openai/gpt-5.5");
    expect(out).toContain(join(configDir, "config.json"));
    expect(out).toContain("brief: openai/gpt-5-mini");
    expect(out).toContain("routed: auto -> openrouter/openai/gpt-5-mini");
    expect(out).toContain(
      locale === "tr" ? "OpenAI API: yapılandırıldı" : "OpenAI API: configured",
    );
    expect(out).toContain(claudePath);
    expect(out).not.toContain("Anthropic");
    expect(out).not.toContain("secret-value");
    expect(stderr.getText()).toBe("");
  });

  it("keeps CLI labels and order while respecting configured binaries and disabled providers", async () => {
    const home = mkdtempSync(join(tmpdir(), "summarize-status-clis-"));
    const configDir = join(home, ".summarize");
    mkdirSync(configDir);
    const pi = makeExecutable(home, "pi");
    const codex = makeExecutable(home, "custom");
    makeExecutable(home, "claude");
    writeFileSync(
      join(configDir, "config.json"),
      JSON.stringify({
        cli: { enabled: ["pi", "codex"], codex: { binary: codex, model: "custom-model" } },
      }),
    );
    const stdout = collectStream();
    await runCli(["status", "--json"], {
      env: { HOME: home, PATH: home, CODEX_PATH: "ignored" },
      fetch: vi.fn(),
      stdout: stdout.stream,
      stderr: collectStream().stream,
    });
    expect(JSON.parse(stdout.getText()).providers).toEqual([
      {
        id: "cli-codex",
        label: "Codex CLI",
        kind: "cli",
        state: "available",
        model: "custom-model",
        path: codex,
      },
      { id: "cli-pi", label: "Pi CLI", kind: "cli", state: "available", path: pi },
    ]);
  });

  it("outputs positive-only structured JSON without secrets", async () => {
    const home = mkdtempSync(join(tmpdir(), "summarize-status-json-"));
    const configDir = join(home, ".summarize");
    mkdirSync(configDir, { recursive: true });
    writeFileSync(
      join(configDir, "config.json"),
      JSON.stringify({ env: { ANTHROPIC_API_KEY: "top-secret" } }),
    );
    const stdout = collectStream();
    const stderr = collectStream();

    await runCli(["status", "--json"], {
      env: { HOME: home, PATH: "" },
      fetch: vi.fn() as unknown as typeof fetch,
      stdout: stdout.stream,
      stderr: stderr.stream,
    });

    const raw = stdout.getText();
    const report = JSON.parse(raw) as {
      providers: Array<{ id: string; state: string; source?: string }>;
    };
    expect(report.providers).toEqual([
      expect.objectContaining({
        id: "anthropic",
        state: "configured",
        source: "ANTHROPIC_API_KEY",
      }),
    ]);
    expect(raw).not.toContain("top-secret");
    expect(raw).not.toContain("openai");
    expect(stderr.getText()).toBe("");
  });

  it("reports configured Deepgram transcription without exposing the key", async () => {
    const home = mkdtempSync(join(tmpdir(), "summarize-status-deepgram-"));
    const configDir = join(home, ".summarize");
    mkdirSync(configDir, { recursive: true });
    writeFileSync(
      join(configDir, "config.json"),
      JSON.stringify({
        env: {
          DEEPGRAM_API_KEY: "deepgram-secret",
          SUMMARIZE_DEEPGRAM_TRANSCRIPTION_MODEL: "whisper-large",
        },
      }),
    );
    const stdout = collectStream();
    const stderr = collectStream();

    await runCli(["status", "--json"], {
      env: {
        HOME: home,
        PATH: "",
      },
      fetch: vi.fn() as unknown as typeof fetch,
      stdout: stdout.stream,
      stderr: stderr.stream,
    });

    const raw = stdout.getText();
    const report = JSON.parse(raw) as {
      providers: Array<{ id: string; state: string; source?: string; model?: string }>;
    };
    expect(report.providers).toEqual([
      expect.objectContaining({
        id: "deepgram",
        state: "configured",
        source: "DEEPGRAM_API_KEY",
        model: "whisper-large",
      }),
    ]);
    expect(raw).not.toContain("deepgram-secret");
    expect(stderr.getText()).toBe("");
  });

  it("reports shared runtime provider aliases and endpoints", async () => {
    const home = mkdtempSync(join(tmpdir(), "summarize-status-runtime-"));
    const stdout = collectStream();
    const stderr = collectStream();

    await runCli(["status", "--json"], {
      env: {
        HOME: home,
        PATH: "",
        XAI_API_KEY: "x-secret",
        XAI_BASE_URL: "https://xai.example/v1",
        NGC_API_KEY: "nvidia-secret",
        GH_TOKEN: "github-secret",
      },
      fetch: vi.fn() as unknown as typeof fetch,
      stdout: stdout.stream,
      stderr: stderr.stream,
    });

    const report = JSON.parse(stdout.getText()) as {
      providers: Array<{ id: string; source?: string; endpoint?: string }>;
    };
    expect(report.providers).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: "xai",
          source: "XAI_API_KEY",
          endpoint: "xai.example",
        }),
        expect.objectContaining({
          id: "nvidia",
          source: "NGC_API_KEY",
          endpoint: "integrate.api.nvidia.com",
        }),
      ]),
    );
    expect(stdout.getText()).not.toContain("secret");
    expect(stderr.getText()).toBe("");
  });

  it("discovers a usable Ollama server at the default endpoint when probed", async () => {
    const home = mkdtempSync(join(tmpdir(), "summarize-status-probe-"));
    const stdout = collectStream();
    const stderr = collectStream();
    const fetchImpl = vi.fn(async (url: string, init?: RequestInit) => {
      expect(url).toBe("http://localhost:11434/v1/models");
      expect(init?.headers).toBeUndefined();
      return {
        ok: true,
        json: async () => ({ data: [{ id: "qwen3:14b" }] }),
      } as Response;
    }) as unknown as typeof fetch;

    await runCli(["status", "--probe", "--json"], {
      env: { HOME: home, PATH: "" },
      fetch: fetchImpl,
      stdout: stdout.stream,
      stderr: stderr.stream,
    });

    const report = JSON.parse(stdout.getText()) as {
      providers: Array<{ id: string; state: string; models?: string[] }>;
    };
    expect(report.providers).toEqual([
      expect.objectContaining({
        id: "ollama",
        state: "usable",
        models: ["ollama/qwen3:14b"],
      }),
    ]);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(stderr.getText()).toBe("");
  });

  it("prints dedicated help", async () => {
    const stdout = collectStream();
    const stderr = collectStream();

    await runCli(["status", "--help"], {
      env: {},
      fetch: vi.fn() as unknown as typeof fetch,
      stdout: stdout.stream,
      stderr: stderr.stream,
    });

    expect(stdout.getText()).toContain("Usage: summarize status");
    expect(stdout.getText()).toContain("--probe");
    expect(stderr.getText()).toBe("");
  });
});
