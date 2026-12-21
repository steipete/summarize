import { describe, expect, it, vi } from "vitest";
// @vitest-environment happy-dom
import {
  renderSummaryEmptyState,
  renderSummaryMarkdownDisplay,
} from "../apps/chrome-extension/src/entrypoints/sidepanel/summary-renderer.js";
import { message } from "../apps/chrome-extension/src/lib/i18n";

describe("sidepanel summary renderer", () => {
  function createHeaderCopyButton() {
    const button = document.createElement("button");
    button.className = "hidden";
    return button;
  }

  function setClipboard(writeText: (value: string) => Promise<void>) {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });
  }

  type SummaryOptions = Parameters<typeof renderSummaryMarkdownDisplay>[0];

  function renderSummary(
    options: Pick<SummaryOptions, "hostEl" | "markdown" | "headerSetStatus"> &
      Partial<SummaryOptions>,
  ) {
    const url = "https://example.com/watch";
    renderSummaryMarkdownDisplay({
      activeTabUrl: url,
      autoSummarize: false,
      currentSourceTitle: "Video",
      currentSourceUrl: url,
      hasSlides: false,
      inputMode: "video",
      md: { render: (value) => `<p>${value}</p>` },
      phase: "idle",
      renderInlineSlides: vi.fn(),
      slidesEnabled: false,
      slidesLayout: "gallery",
      tabTitle: "Video",
      tabUrl: url,
      ...options,
    });
  }

  it("renders and clears empty states", () => {
    const hostEl = document.createElement("div");
    renderSummaryEmptyState({
      hostEl,
      state: { label: "Loading", message: "Preparing summary", detail: "Video title" },
    });
    expect(hostEl.textContent).toContain("Loading");
    expect(hostEl.textContent).toContain("Preparing summary");
    expect(hostEl.textContent).toContain("Video title");

    renderSummaryEmptyState({ hostEl, state: null });
    expect(hostEl.innerHTML).toBe("");
  });

  it("renders empty states without an optional detail line", () => {
    const hostEl = document.createElement("div");
    renderSummaryEmptyState({
      hostEl,
      state: { label: "Ready", message: "Click Summarize to start.", detail: "" },
    });
    expect(hostEl.querySelector(".renderEmpty__detail")).toBeNull();
  });

  it("renders markdown links and timestamp anchors", () => {
    const hostEl = document.createElement("div");
    const copyButtonEl = createHeaderCopyButton();
    const renderInlineSlides = vi.fn();
    renderSummary({
      headerSetStatus: vi.fn(),
      hostEl,
      copyButtonEl,
      markdown: "[00:10] intro\n\n[link](https://example.com)",
      md: {
        render: (value) =>
          value
            .replace("[00:10](timestamp:10)", '<a href="timestamp:10">00:10</a>')
            .replace("[link](https://example.com)", '<a href="https://example.com">link</a>'),
      },
      renderInlineSlides,
    });

    const links = Array.from(hostEl.querySelectorAll("a"));
    expect(links[0]?.classList.contains("chatTimestamp")).toBe(true);
    expect(links[0]?.getAttribute("target")).toBeNull();
    expect(links[0]?.hasAttribute("rel")).toBe(false);
    expect(links[1]?.getAttribute("target")).toBe("_blank");
    expect(links[1]?.getAttribute("rel")).toBe("noopener noreferrer");
    expect(renderInlineSlides).toHaveBeenCalledWith(hostEl, { fallback: true });
    expect(hostEl.querySelector(".render__copy")).toBeNull();
    expect(copyButtonEl.classList.contains("hidden")).toBe(false);
  });

  it("copies rendered markdown text to the clipboard", async () => {
    const hostEl = document.createElement("div");
    const copyButtonEl = createHeaderCopyButton();
    const setStatus = vi.fn();
    const writeText = vi.fn(async () => {});
    setClipboard(writeText);

    renderSummary({
      headerSetStatus: setStatus,
      hostEl,
      copyButtonEl,
      markdown: "# Title\n\nBody",
    });

    copyButtonEl.click();
    await Promise.resolve();

    expect(writeText).toHaveBeenCalledWith("# Title\n\nBody");
    expect(setStatus).toHaveBeenCalledWith(message("copied"));
  });

  it("reports empty copy attempts without touching the clipboard", async () => {
    const hostEl = document.createElement("div");
    const copyButtonEl = createHeaderCopyButton();
    const setStatus = vi.fn();
    const writeText = vi.fn(async () => {});
    setClipboard(writeText);

    renderSummary({
      headerSetStatus: setStatus,
      hostEl,
      copyButtonEl,
      markdown: "   ",
    });

    expect(hostEl.textContent).toContain("Summarize");
    expect(copyButtonEl.classList.contains("hidden")).toBe(true);
    expect(writeText).not.toHaveBeenCalled();
    expect(setStatus).not.toHaveBeenCalledWith(message("copied"));
  });

  it.each([true, false])(
    "reports the fallback copy result when clipboard access fails (success=%s)",
    async (success) => {
      const copyButtonEl = createHeaderCopyButton();
      const setStatus = vi.fn();
      setClipboard(async () => {
        throw new Error("blocked");
      });
      const execCommand = vi.fn(() => success);
      Object.assign(document, { execCommand });
      renderSummary({
        headerSetStatus: setStatus,
        hostEl: document.createElement("div"),
        copyButtonEl,
        markdown: "Body",
      });

      copyButtonEl.click();
      await Promise.resolve();

      expect(execCommand).toHaveBeenCalledWith("copy");
      expect(setStatus).toHaveBeenCalledWith(success ? message("copied") : message("copy.failed"));
      expect(document.querySelector("textarea")).toBeNull();
    },
  );

  it("falls back to the empty state and reports markdown render errors", () => {
    const hostEl = document.createElement("div");
    const setStatus = vi.fn();

    renderSummary({
      autoSummarize: true,
      headerSetStatus: setStatus,
      hostEl,
      markdown: "",
      md: { render: (value) => value },
      phase: "connecting",
    });
    expect(hostEl.textContent).toContain("Preparing summary");

    renderSummary({
      headerSetStatus: setStatus,
      hostEl,
      markdown: "body",
      md: {
        render: () => {
          throw new Error("broken markdown");
        },
      },
    });
    expect(setStatus).toHaveBeenCalledWith(
      message("error.message", { error: expect.stringContaining("broken markdown") }),
    );

    renderSummary({
      headerSetStatus: setStatus,
      hostEl,
      markdown: "body",
      md: {
        render: () => {
          throw "bad markdown";
        },
      },
    });
    expect(setStatus).toHaveBeenCalledWith(message("error.message", { error: "bad markdown" }));
  });
});
