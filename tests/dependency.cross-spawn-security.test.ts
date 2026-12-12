import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const extensionRequire = createRequire(resolve("apps/chrome-extension/package.json"));
const wxtRequire = createRequire(extensionRequire.resolve("wxt"));
const eslintRequire = createRequire(wxtRequire.resolve("eslint"));
const spawnRequire = createRequire(eslintRequire.resolve("cross-spawn"));
const escape = spawnRequire("./lib/util/escape.js");
const spawn = eslintRequire("cross-spawn");

describe("cross-spawn Windows escaping security", () => {
  it("rejects line breaks and quotes entire command names", () => {
    expect(() => escape.argument("one\ntwo")).toThrow(TypeError);
    expect(() => escape.command("one\rtwo")).toThrow(TypeError);
    expect(escape.command("npm install")).toBe('"npm install"');
  });

  it("escapes all backslashes before quotes and at the end", () => {
    const input = "x" + "\\".repeat(2) + '" --evil';
    const encoded = escape.argument(input).replace(/\^(.)/g, "$1");
    expect(encoded).toBe('"x' + "\\".repeat(5) + '" --evil"');
    expect(escape.argument("x" + "\\".repeat(3)).replace(/\^(.)/g, "$1")).toBe(
      '"x' + "\\".repeat(6) + '"',
    );
  });

  it.skipIf(process.platform !== "win32")(
    "round-trips hostile arguments through an actual batch file",
    () => {
      const dir = mkdtempSync(join(tmpdir(), "summarize-spawn-security-"));
      try {
        const batch = join(dir, "proxy.cmd");
        writeFileSync(
          join(dir, "args.cjs"),
          "process.stdout.write(JSON.stringify(process.argv.slice(2)))",
        );
        writeFileSync(batch, `@"${process.execPath}" "%~dp0args.cjs" %*\r\n`);
        const args = [
          "x" + "\\".repeat(2) + '" --evil',
          '" & echo INJECTED & rem "',
          "%UNTRUSTED%",
          "!UNTRUSTED!",
          "ends\\\\",
        ];
        for (const command of [batch, `"${batch}"`, `${batch} `]) {
          const result = spawn.sync(command, args, {
            encoding: "utf8",
            timeout: 5000,
            env: {
              ...process.env,
              UNTRUSTED: "expanded",
              "UNTRUSTED^": "expanded",
              PATHEXT: ".CMD;.EXE",
            },
          });
          expect(result.error).toBeFalsy();
          expect(result.status, result.stderr).toBe(0);
          expect(JSON.parse(result.stdout)).toEqual(args);
        }
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
  );
});
