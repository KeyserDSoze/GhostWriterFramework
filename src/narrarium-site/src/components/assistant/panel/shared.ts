import { type AssistantMessage, type AssistantSession } from "@/assistant/store";
import { type BranchDiffFile } from "@/github/githubClient";
import { Sparkles } from "lucide-react";
import { type TurnRequest, type TurnUsage } from "@/assistant/turnContext";
import "@/i18n/assistant";

export const ATTACHMENT_TARGETS = [
  { value: "paragraph", labelKey: "assistant.importParagraph" },
  { value: "chapter", labelKey: "assistant.importChapter" },
  { value: "note", labelKey: "assistant.importNote" },
  { value: "character", labelKey: "assistant.importCharacter" },
  { value: "location", labelKey: "assistant.importLocation" },
  { value: "faction", labelKey: "assistant.importFaction" },
  { value: "item", labelKey: "assistant.importItem" },
  { value: "secret", labelKey: "assistant.importSecret" },
  { value: "timeline", labelKey: "assistant.importTimeline" },
  { value: "script", labelKey: "assistant.importScript" },
  { value: "draft", labelKey: "assistant.importDraft" },
] as const;

export type QuickAction = {
  id: string;
  labelKey: string;
  icon: typeof Sparkles;
  run: () => void;
  disabled?: boolean;
};

export type MediaOperation = { generation: number; signal: AbortSignal };

export type ConfirmedMutationOperation = { id: string; controller: AbortController; account: string | null; sessionId: string; bookId: string; branch: string; pathname: string };

export type PendingDiffRevert = {
  file: BranchDiffFile;
  sourceBranch: string;
  destinationBranch: string;
  sourceHash: string | null;
  destinationHash: string | null;
};

export function speechRecognitionResultDelta(results: ArrayLike<{ 0?: { transcript?: string }; isFinal?: boolean }>, resultIndex: number) {
  const all = Array.from(results).map((result) => result[0]?.transcript ?? "").join(" ").trim();
  let hasFinal = false;
  const delta = Array.from(results).slice(resultIndex).map((result) => {
    if (result.isFinal) hasFinal = true;
    return result[0]?.transcript ?? "";
  }).join(" ").trim();
  return { all, delta, hasFinal };
}

export function diffRevertRevisionsMatch(pending: { sourceHash: string | null; destinationHash: string | null }, sourceHash: string | null, destinationHash: string | null) {
  return pending.sourceHash === sourceHash && pending.destinationHash === destinationHash;
}

/** The chat the ring measures before there is one: empty, in the mode of the panel. */
export function emptyChat(brainstorming: boolean): Pick<AssistantSession, "mode" | "messages" | "attachments" | "archive" | "compactSummary"> {
  return { ...(brainstorming ? { mode: "brainstorming" as const } : {}), messages: [], attachments: [], compactSummary: "" };
}

/** What a turn told of its requests (`turnContext.ts`): the first request of the chat's own task, the provider's count of it, and of the whole turn. */
export interface TurnRecord {
  request?: TurnRequest;
  usage?: TurnUsage;
  total: { inputTokens: number; cachedInputTokens: number; outputTokens: number };
}

/** What the request of a turn carried that tells whether the next one starts the same way (the cached share, `chatContext.ts`), and whether it set the last compaction aside. */
export interface SentKeys {
  attachmentsKey: string;
  summaryKey: string;
  pasted: boolean;
  undone: boolean;
}

/** The conversation the model reads with a request: every message but the request itself, and, for a request sent again, only what came before it. */
export function conversationBefore(messages: readonly AssistantMessage[], requestId: string, again: boolean): AssistantMessage[] {
  if (!again) return messages.filter((message) => message.id !== requestId);
  const at = messages.findIndex((message) => message.id === requestId);
  return at < 0 ? messages.filter((message) => message.id !== requestId) : messages.slice(0, at);
}
