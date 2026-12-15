import type { AssistantAction } from "@/assistant/store";
import { isEnvironmentWriteToolId } from "./environment/ids.ts";
import { IMMEDIATE_WRITER_IDS } from "./writers/guards.ts";

const QUICK_ACTION_TOOLS: Record<string, string> = {
  fix: "rewrite-current-paragraph",
  review: "review-context",
  evaluation: "write-evaluation",
  resume: "write-resume",
  summary: "summarize-context",
  enrich: "answer-from-context",
  consistency: "answer-from-context",
  appearances: "search-book",
  reveal: "review-context",
  plot: "update-plot",
  search: "search-book",
  note: "create-note",
  diff: "show-branch-diff",
};

export function quickActionToolId(actionId: string): string | null {
  return QUICK_ACTION_TOOLS[actionId] ?? null;
}

export function policyTargetEnabled(targetId: string | null, isEnabled: (toolId: string) => boolean): boolean {
  return Boolean(targetId && isEnabled(targetId));
}

export function assistantActionToolId(action: AssistantAction): string | null {
  const canonical = canonicalAssistantActionToolIds(action);
  if (typeof action.toolId === "string" && canonical.includes(action.toolId)) return action.toolId;
  return canonical[0] ?? null;
}

export function canonicalAssistantActionToolIds(action: AssistantAction): string[] {
  switch (action.kind) {
    case "apply-paragraph-rewrite":
      return ["rewrite-current-paragraph"];
    case "switch-book-branch":
      return ["switch-branch"];
    case "confirm-create-pull-request":
      return ["create-pull-request"];
    case "read-aloud":
      return ["read-aloud"];
    case "live-voice":
      return action.op === "repeat" ? ["repeat-strofe"] : ["rewrite-strofe"];
    case "confirm-delete":
      if (action.target === "note") return ["delete-current-note"];
      if (action.target === "paragraph") return ["delete-current-paragraph"];
      if (action.target === "reader-evaluation") return ["delete-reader-evaluation"];
      return action.target === "entity" ? ["delete-current-entity"] : [];
    case "confirm-create-from-research":
      return ["create-from-research"];
    case "confirm-cancel-feedback-rewrite":
      return ["cancel-feedback-rewrite"];
    case "navigate":
      if (typeof action.to !== "string") return [];
      if (/\/reader\/evaluations(?:[/?#]|$)/.test(action.to)) return ["open-reader-evaluations"];
      if (/\/reader(?:[?#]|$)/.test(action.to)) return ["open-reader"];
      if (/\/audit(?:[/?#]|$)/.test(action.to)) {
        if (/[?&]action=delete(?:&|$)/.test(action.to)) return ["delete-audit"];
        if (/[?&]action=run(?:&|$)/.test(action.to)) return ["run-audit", "update-audit"];
        return ["open-audit"];
      }
      return ["navigate-app"];
    case "raise-routing-limit":
      // A change of the author's own settings, offered after a refusal: no tool of the Copilot runs it.
      return [];
    case "apply-file-updates":
    case "undo-file-updates":
      // A proposal for the outline (the Scaletta) is the Copilot's «Edit the Outline», one for a page (the readers…) «Change This Page»; every other one is
      // «Edit Multiple Files». The Undo of a write the chat made at once belongs to the tool that wrote it (and what that Undo becomes once taken, a proposal
      // that puts the write back, with it).
      return ["multi-file-edit", "edit-outline", "edit-page", ...IMMEDIATE_WRITER_IDS];
    case "confirm-route-change":
    case "confirm-pilot-edit":
    case "confirm-create-saga":
    case "confirm-project-action":
      // A change of the author's own configuration the Copilot proposed: it follows the switch of «Change This Page», the one of the pages' proposing tool.
      return ["edit-page"];
    case "confirm-environment-action":
      // A change of the environments is run by the tool that proposed it, and follows its switch in Settings.
      return isEnvironmentWriteToolId(action.tool) ? [action.tool] : [];
  }
}
