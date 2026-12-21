import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { renderSlidesInline } from "../src/run/slides-render.js";
import { captureStream } from "./helpers/streams.js";

const pngData = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO3kq0cAAAAASUVORK5CYII=",
  "base64",
);

const dirs: string[] = [];
async function createTempSlide(data: Buffer | null = pngData) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "summarize-slides-"));
  dirs.push(dir);
  const imagePath = path.join(dir, "slide_0001.png");
  if (data) await fs.writeFile(imagePath, data);
  return imagePath;
}

describe("renderSlidesInline", () => {
  afterEach(async () => {
    for (const dir of dirs.splice(0)) await fs.rm(dir, { recursive: true, force: true });
  });

  it.each([
    ["none", true, { KITTY_WINDOW_ID: "1" }],
    ["kitty", false, { TERM: "xterm-kitty" }],
    ["auto", true, { TERM_PROGRAM: "Terminal.app" }],
  ] as const)("skips %s output with tty=%s on %j", async (mode, isTTY, env) => {
    const output = captureStream();
    const result = await renderSlidesInline({
      slides: [{ index: 1, timestamp: 0, imagePath: "unused.png" }],
      mode,
      env,
      stdout: Object.assign(output.stream, { isTTY }),
      labelForSlide: () => {
        throw new Error("disabled renderer requested a label");
      },
    });
    expect(result).toEqual({ rendered: 0, protocol: "none" });
    expect(output.getText()).toBe("");
  });

  it.each([
    ["kitty", { KITTY_WINDOW_ID: "1", TERM: "xterm-kitty" }, 120, 64],
    ["kitty", { TERM_PROGRAM: "konsole" }, 120, 64],
    ["kitty", { TERM: "xterm-kitty", COLUMNS: "90" }, undefined, 54],
    ["kitty", { TERM: "xterm-kitty" }, 200, 64],
    ["iterm", { TERM_PROGRAM: "iTerm.app" }, 120, 64],
    ["iterm", { TERM_PROGRAM: "WezTerm" }, 120, 64],
    ["iterm", { WEZTERM_EXECUTABLE: "/usr/bin/wezterm" }, 120, 64],
  ] as const)("renders %s images for %j in %s columns", async (protocol, env, columns, width) => {
    const output = captureStream();
    const imagePath = await createTempSlide();
    const result = await renderSlidesInline({
      slides: [{ index: 1, timestamp: 1.2, imagePath }],
      mode: "auto",
      env,
      stdout: Object.assign(output.stream, { isTTY: true, columns }),
      labelForSlide: (slide) => "Slide " + slide.index,
    });
    expect(result).toEqual({ rendered: 1, protocol });
    expect(output.getText()).toContain(
      "Slide 1\n" + (protocol === "kitty" ? "\u001b_G" : "\u001b]1337;File="),
    );
    expect(output.getText()).toContain((protocol === "kitty" ? "c=" : "width=") + width);
    expect(output.getText()).toContain(pngData.toString("base64"));
  });

  it.each(["kitty", "iterm"] as const)("reports missing and empty images with %s", async (mode) => {
    const output = captureStream();
    const result = await renderSlidesInline({
      slides: [
        { index: 1, timestamp: 0, imagePath: await createTempSlide(null) },
        { index: 2, timestamp: 1, imagePath: await createTempSlide(Buffer.alloc(0)) },
      ],
      mode,
      env: {},
      stdout: Object.assign(output.stream, { isTTY: true }),
    });
    expect(result).toEqual({ rendered: 0, protocol: mode });
    expect(output.getText()).toBe("(missing slide image)\n(empty slide image)\n");
  });
});
