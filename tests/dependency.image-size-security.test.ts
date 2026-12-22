import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const extensionRequire = createRequire(resolve("apps/chrome-extension/package.json"));
const webExtRequire = createRequire(extensionRequire.resolve("web-ext"));

describe("image-size dependency security", () => {
  it("rejects zero-length boxes and ICNS entries without looping", () => {
    const probe = String.raw`
      const assert = require("node:assert/strict");
      const { imageSize } = require(process.argv[1]);
      const { findBox } = require(process.argv[2]);
      const { View } = require(process.argv[3]);

      const zeroLengthBox = Uint8Array.from([
        0x00, 0x00, 0x00, 0x00,
        0x69, 0x73, 0x70, 0x65,
      ]);
      assert.equal(findBox(View.from(zeroLengthBox), "ispe", 0), undefined);

      const zeroLengthIcns = Uint8Array.from([
        0x69, 0x63, 0x6e, 0x73,
        0x00, 0x00, 0x00, 0x10,
        0x69, 0x73, 0x33, 0x32,
        0x00, 0x00, 0x00, 0x00,
      ]);
      assert.throws(() => imageSize(zeroLengthIcns), { name: "TypeError", message: /Invalid ICNS/ });
    `;

    expect(() =>
      execFileSync(
        process.execPath,
        [
          "--eval",
          probe,
          webExtRequire.resolve("image-size"),
          webExtRequire.resolve("image-size/types/utils"),
          webExtRequire.resolve("image-size/types/view"),
        ],
        { stdio: "pipe", timeout: 2_000 },
      ),
    ).not.toThrow();
  });
});
