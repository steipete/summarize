import type {
  AgentToolCall as ToolCall,
  AgentToolResultMessage as ToolResultMessage,
} from "@steipete/summarize-core/runtime";
import { hasDebuggerCapability } from "../lib/automation-capabilities";
import { message as uiMessage } from "../lib/i18n";
import {
  executeAskUserWhichElementTool,
  type AskUserWhichElementArgs,
} from "./ask-user-which-element";
import { executeNavigateTool, type NavigateArgs } from "./navigate";
import { executeReplTool, type ReplArgs } from "./repl";
import { executeSkillTool, type SkillToolArgs } from "./skills";
import { getActiveTabUrl } from "./tools/active-tab";
import { executeArtifactsTool, type ArtifactsToolArgs } from "./tools/artifacts";
import { executeDebuggerTool } from "./tools/debugger";
import { executeSummarizeTool, type SummarizeToolArgs } from "./tools/summarize";
import { getUserScriptsStatus, userScriptsGuidanceMessage } from "./userscripts";

const TOOL_NAMES = [
  "navigate",
  "repl",
  "ask_user_which_element",
  "skill",
  "artifacts",
  "summarize",
  "debugger",
] as const;

export type AutomationToolName = (typeof TOOL_NAMES)[number];

export function getAutomationToolNames(): AutomationToolName[] {
  return TOOL_NAMES.filter((name) => name !== "debugger" || hasDebuggerCapability());
}

async function maybeNotifyUserScriptsNotice(message: string) {
  if (
    typeof window === "undefined" ||
    !(
      /* i18n-ignore: English automation-tool error protocol; the notice itself is keyed. */ /user scripts|userscripts/i.test(
        message,
      )
    )
  )
    return;
  window.dispatchEvent(
    new CustomEvent("summarize:automation-permissions", {
      detail: {
        title: uiMessage("automation.userScriptsRequired"),
        message: userScriptsGuidanceMessage(await getUserScriptsStatus()),
        ctaLabel: uiMessage("open.extension.details"),
        ctaAction: "extensions",
      },
    }),
  );
}

export async function executeToolCall(toolCall: ToolCall): Promise<ToolResultMessage> {
  const reply = (
    { text, details }: { text: string; details?: unknown },
    isError = false,
  ): ToolResultMessage => ({
    role: "toolResult",
    toolCallId: toolCall.id,
    toolName: toolCall.name,
    content: [{ type: "text", text }],
    details,
    isError,
    timestamp: Date.now(),
  });

  try {
    if (toolCall.name === "navigate") {
      const result = await executeNavigateTool(toolCall.arguments as NavigateArgs);
      let text = "";
      if (result.tabs) {
        text =
          result.tabs.length === 0
            ? "No open tabs."
            : result.tabs
                .map((tab) => `- [${tab.id}] ${tab.title ?? "Untitled"} (${tab.url ?? "no url"})`)
                .join("\n");
      } else if (typeof result.switchedToTab === "number") {
        text = `Switched to tab ${result.switchedToTab}${result.finalUrl ? `: ${result.finalUrl}` : ""}`;
      } else {
        text = `Navigated to ${result.finalUrl ?? "unknown url"}`;
      }

      if (result.skills && result.skills.length > 0) {
        const skillLines = result.skills.map(
          (skill) => `- ${skill.name}: ${skill.shortDescription}`,
        );
        text = `${text}\n\nSkills:\n${skillLines.join("\n")}`;
      }
      return reply({ text, details: result });
    }

    if (toolCall.name === "repl") {
      const { output, files } = await executeReplTool(toolCall.arguments as ReplArgs);
      return reply({ text: output, details: files?.length ? { files } : undefined });
    }
    if (toolCall.name === "ask_user_which_element") {
      const result = await executeAskUserWhichElementTool(
        toolCall.arguments as AskUserWhichElementArgs,
      );
      return reply({ text: `Selected ${result.selector}`, details: result });
    }
    if (toolCall.name === "skill") {
      return reply(await executeSkillTool(toolCall.arguments as SkillToolArgs, getActiveTabUrl));
    }
    if (toolCall.name === "debugger") {
      return reply(await executeDebuggerTool(toolCall.arguments));
    }
    if (toolCall.name === "summarize") {
      return reply(await executeSummarizeTool(toolCall.arguments as SummarizeToolArgs));
    }
    if (toolCall.name === "artifacts") {
      return reply(await executeArtifactsTool(toolCall.arguments as ArtifactsToolArgs));
    }
    return reply({ text: `Unknown tool: ${toolCall.name}` }, true);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (toolCall.name === "repl") await maybeNotifyUserScriptsNotice(message).catch(() => {});
    return reply({ text: message }, true);
  }
}
