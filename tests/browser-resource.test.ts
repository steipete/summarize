import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchBrowserMediaWithLimit } from "../apps/chrome-extension/src/entrypoints/background/browser-media.js";
import { fetchBrowserUrlContent } from "../apps/chrome-extension/src/lib/browser-url-content.js";

const url = "https://story.example/page";
const page = { url, maxCharacters: 500 };
const html = () =>
  new Response("<article>Today is Monday.</article>", { headers: { "content-type": "text/html" } });

describe("browser resource addresses", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("uses the browser address space in Chrome", async () => {
    vi.stubEnv("BROWSER", "chrome");
    const fetchImpl = vi.fn(async () => html());
    await fetchBrowserUrlContent({ ...page, fetchImpl });
    expect(fetchImpl).toHaveBeenCalledWith(
      url,
      expect.objectContaining({ targetAddressSpace: "public" }),
    );
  });

  it.each([{ addresses: [] }, { addresses: ["93.184.216.34", "192.0.2.1"] }])(
    "requires public Firefox answers for pages and media %#",
    async ({ addresses }) => {
      vi.stubEnv("BROWSER", "firefox");
      const resolve = vi.fn(async () => ({ addresses }));
      vi.stubGlobal("browser", { dns: { resolve } });
      const fetchImpl = vi.fn(async () => html());
      await expect(fetchBrowserUrlContent({ ...page, fetchImpl })).rejects.toThrow("public HTTP");
      await expect(fetchBrowserMediaWithLimit(fetchImpl, url)).rejects.toThrow("public HTTP");
      expect(fetchImpl).not.toHaveBeenCalled();
    },
  );

  it("requires the Firefox resolver for hostnames", async () => {
    vi.stubEnv("BROWSER", "firefox");
    vi.stubGlobal("browser", {});
    const fetchImpl = vi.fn(async () => html());
    await expect(fetchBrowserUrlContent({ ...page, fetchImpl })).rejects.toThrow("public HTTP");
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("honors cancellation while a name is pending", async () => {
    vi.stubEnv("BROWSER", "firefox");
    vi.stubGlobal("browser", { dns: { resolve: () => new Promise(() => {}) } });
    const controller = new AbortController();
    const fetchImpl = vi.fn(async () => html());
    const pending = fetchBrowserUrlContent({ ...page, fetchImpl, signal: controller.signal });
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("suggests the final URL when the browser hides a redirect", async () => {
    vi.stubEnv("BROWSER", "firefox");
    vi.stubGlobal("browser", { dns: { resolve: async () => ({ addresses: ["93.184.216.34"] }) } });
    const fetchImpl = vi.fn(async () => {
      const response = Response.error();
      Object.defineProperty(response, "type", { value: "opaqueredirect" });
      return response;
    });
    await expect(fetchBrowserUrlContent({ ...page, fetchImpl })).rejects.toThrow("final URL");
    expect(fetchImpl).toHaveBeenCalledOnce();
  });

  it("checks the next name before following a visible redirect", async () => {
    vi.stubEnv("BROWSER", "firefox");
    const resolve = vi
      .fn()
      .mockResolvedValueOnce({ addresses: ["93.184.216.34"] })
      .mockResolvedValueOnce({ addresses: [] });
    vi.stubGlobal("browser", { dns: { resolve } });
    const fetchImpl = vi.fn(async () => Response.redirect("https://cdn.example/page"));
    await expect(fetchBrowserUrlContent({ ...page, fetchImpl })).rejects.toThrow(
      "redirected to a non-public",
    );
    expect(resolve.mock.calls).toEqual([["story.example"], ["cdn.example"]]);
    expect(fetchImpl).toHaveBeenCalledOnce();
  });

  it("keeps ranges while following a media redirect", async () => {
    vi.stubEnv("BROWSER", "firefox");
    vi.stubGlobal("browser", { dns: { resolve: async () => ({ addresses: ["93.184.216.34"] }) } });
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(Response.redirect("https://cdn.example/media"))
      .mockResolvedValueOnce(new Response(null, { status: 206 }));
    await fetchBrowserMediaWithLimit(fetchImpl, url, {
      headers: { Range: "bytes=0-1", Authorization: "fixture" },
    });
    const init = fetchImpl.mock.calls[1][1];
    expect(init.headers.get("range")).toBe("bytes=0-1");
    expect(init.headers.has("authorization")).toBe(false);
    expect(init.redirect).toBe("manual");
  });
});
