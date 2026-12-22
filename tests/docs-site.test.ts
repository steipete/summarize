import { describe, expect, it } from "vitest";
import { canonicalPath, hrefToOutRel } from "../scripts/docs-site-layout.mjs";
import { renderMarkdown } from "../scripts/docs-site-markdown.mjs";

describe("documentation site", () => {
  it.each([
    ["index.html", "", "../../"],
    ["docs/commands/index.html", "docs/commands/", "./"],
    ["docs/quickstart.html", "docs/quickstart.html", "../quickstart.html"],
    ["docs/commands/slides.html", "docs/commands/slides.html", "slides.html"],
  ])("keeps published URLs for %s", (path, canonical, link) => {
    expect(canonicalPath(path)).toBe(canonical);
    expect(hrefToOutRel(path, "docs/commands/daemon.html")).toBe(link);
  });

  it("preserves escaped pipes, alignment and inline markup in tables", () => {
    const markdown = [
      "| Modes | Guide |",
      "| :--- | ---: |",
      "| `on\\|off` | [CLI](cli.md) |",
    ].join("\n");
    const html = renderMarkdown(markdown, "index.md", {
      rewriteHref: (href: string) => href.replace(".md", ".html"),
    });
    expect(html).toContain('<th style="text-align:left">Modes</th>');
    expect(html).toContain('<td style="text-align:left"><code>on|off</code></td>');
    expect(html).toContain('<td style="text-align:right"><a href="cli.html">CLI</a></td>');
  });

  it("escapes tag and attribute delimiters in code and links", () => {
    const html = renderMarkdown("[go](example)\n\n```html\n<div>\n```", "index.md", {
      rewriteHref: () => 'a"&b',
    });
    expect(html).toContain('href="a&quot;&amp;b"');
    expect(html).toContain("&lt;div&gt;");
  });
});
