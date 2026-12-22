import { createRequire, findPackageJSON } from "node:module";
import { resolve } from "node:path";
import { expect, it } from "vitest";

const extension = createRequire(resolve("apps/chrome-extension/package.json"));
const webExt = createRequire(extension.resolve("web-ext"));
const linter = createRequire(webExt.resolve("addons-linter"));
const cheerio = createRequire(linter.resolve("cheerio"));

it("uses a single patched parse5 for extension linting and streamed HTML", async () => {
  const parser = cheerio.resolve("parse5");
  const manifest = findPackageJSON("parse5", linter.resolve("cheerio"));
  expect(cheerio(manifest!).version).toBe("8.1.1");
  for (const dependency of ["parse5-htmlparser2-tree-adapter", "parse5-parser-stream"]) {
    expect(createRequire(cheerio.resolve(dependency)).resolve("parse5")).toBe(parser);
  }
  const { load, stringStream } = linter("cheerio");
  const html = "<p>One 🦞 &amp; two</p>";
  expect(load(html)("p").text()).toBe("One 🦞 & two");
  const text = await new Promise<string>((resolve, reject) => {
    const stream = stringStream({}, (error: Error | null, $: ReturnType<typeof load>) => {
      if (error) reject(error);
      else resolve($("p").text());
    });
    stream.end(html);
  });
  expect(text).toBe("One 🦞 & two");
});
