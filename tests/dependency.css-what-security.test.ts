import { createRequire } from "node:module";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const coreRequire = createRequire(resolve("packages/core/package.json"));
const cheerioRequire = createRequire(coreRequire.resolve("cheerio"));
const cheerioSelectRequire = createRequire(cheerioRequire.resolve("cheerio-select"));
const cssSelectRequire = createRequire(cheerioSelectRequire.resolve("css-select"));
const { parse, stringify } = cheerioSelectRequire("css-what");
const nestedSelector = ":not(".repeat(10_000) + "a" + ")".repeat(10_000);

describe("css-what dependency security", () => {
  it("uses the same patched parser in both Cheerio selector consumers", () => {
    expect(cssSelectRequire.resolve("css-what")).toBe(cheerioSelectRequire.resolve("css-what"));
    expect(cheerioSelectRequire("css-what/package.json").version).toBe("8.1.0");
  });

  it("rejects raw rule delimiters and preserves escaped selector names", () => {
    expect(() => parse(".scope }body{color:red}x")).toThrow();
    expect(stringify(parse(String.raw`.scope\{\} body`))).toBe(String.raw`.scope\{\} body`);
  });

  it("parses deeply nested selectors without exhausting the call stack", () => {
    expect(parse(nestedSelector)).toHaveLength(1);
  });

  it("serializes deeply nested selector trees without exhausting the call stack", () => {
    let selector: unknown = [[{ type: "tag", name: "a", namespace: null }]];
    for (let depth = 0; depth < 10_000; depth++) {
      selector = [[{ type: "pseudo", name: "not", data: selector }]];
    }
    expect(stringify(selector)).toBe(nestedSelector);
  });

  it("preserves Cheerio filtering and nested selector behavior", () => {
    const { load } = coreRequire("cheerio");
    const $ = load(
      '<article><p class="item">Visible</p><p class="item hidden">Hidden</p></article>',
    );
    expect($("article > p.item:not(.hidden)").text()).toBe("Visible");
    expect($("article:has(p.item) .item:first").text()).toBe("Visible");
  });
});
