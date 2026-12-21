import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  executeToolCall,
  getAutomationToolNames,
} from "../apps/chrome-extension/src/automation/tools.js";
import { resolveDirectTools } from "../apps/chrome-extension/src/lib/direct-prompts.js";

describe("automation build capabilities", () => {
  beforeEach(() => {
    vi.stubGlobal("chrome", {
      runtime: { getManifest: () => ({ permissions: ["tabs"] }) },
    });
  });

  it("updates literal script text and keeps library code out of list results", async () => {
    const local: Record<string, unknown> = { "automation.skillsSeeded": true };
    vi.stubGlobal("chrome", {
      storage: {
        local: {
          get: async (key: string) => ({ [key]: local[key] }),
          set: async (data: Record<string, unknown>) => {
            Object.assign(local, data);
          },
        },
      },
    });
    const call = (args: Record<string, unknown>) =>
      executeToolCall({ type: "toolCall", id: "s", name: "skill", arguments: args });
    const name = "Demo";
    const data = {
      name,
      domainPatterns: ["example.com/docs/*"],
      shortDescription: "Read",
      library: "log(foo,foo)",
    };
    expect(await call({ action: "create", data })).toMatchObject({
      isError: false,
      details: { name, library: "" },
    });
    expect(
      await call({
        action: "update",
        name,
        updates: {
          library: { old_string: "foo", new_string: "$&" },
          domainPatterns: { old_string: "docs", new_string: "other" },
        },
      }),
    ).toMatchObject({ isError: false, details: { library: "" } });
    expect(await call({ action: "get", name, includeLibraryCode: true })).toMatchObject({
      details: { library: "log($&,$&)" },
    });
    expect(await call({ action: "list", url: "https://www.example.com/docs/index" })).toMatchObject(
      { details: { skills: [{ name, library: "" }] } },
    );
    expect(await call({ action: "list", url: "https://example.com/other/index" })).toMatchObject({
      details: { skills: [] },
    });
  });

  it("hides debugger tools from summary builds", () => {
    expect(getAutomationToolNames()).not.toContain("debugger");
    expect(resolveDirectTools(true, ["navigate", "debugger"]).map((tool) => tool.name)).toEqual([
      "navigate",
    ]);
  });

  it("exposes debugger tools in debugger-enabled automation builds", () => {
    vi.stubGlobal("chrome", {
      runtime: { getManifest: () => ({ permissions: ["tabs", "debugger"] }) },
    });

    expect(getAutomationToolNames()).toContain("debugger");
    expect(resolveDirectTools(true, ["navigate", "debugger"]).map((tool) => tool.name)).toEqual([
      "navigate",
      "debugger",
    ]);
  });
});
