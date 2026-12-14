import type { LoadedWriterContext } from "@/assistant/context";
import { resolveTaskCandidates } from "@/assistant/router";
import type { AssistantAttachment, AssistantMessage } from "@/assistant/store";
import type { AppSettings, BookEntry, ChatCapability } from "@/types/settings";
import type { AttachmentImportTarget } from "@/assistant/attachmentImport";
import type { LiveReadingState } from "@/assistant/liveStrofe";
import type { CopilotToolDescriptor, CopilotToolPrerequisite } from "./types";
import { githubRemoteAvailability, type GitHubRemoteAvailability } from "@/github/remoteAvailability";
import { ENVIRONMENT_LLM_TASKS } from "@/assistant/environment/catalog";

export interface CopilotToolRuntimeContext {
  settings: AppSettings;
  book: BookEntry | null;
  token: string;
  branch: string;
  context: LoadedWriterContext;
  attachments: AssistantAttachment[];
  attachmentTarget?: AttachmentImportTarget;
  /** What the author is listening to (the stanzas of a reading, a proposal waiting for their answer): the tools of the live reading exist only then. */
  liveReading?: LiveReadingState;
}

export interface CopilotToolContractResult {
  available: boolean;
  missing: string[];
}

const LLM_TASKS: Readonly<Record<string, ChatCapability>> = {
  "answer-from-context": "copilot",
  "ask-provocateurs": "provocateurs",
  "ask-guardians": "guardians",
  "create-chapter": "default",
  "create-entity": "default",
  "create-from-research": "create-from-research",
  "create-note": "default",
  "create-paragraph": "default",
  "create-script": "script",
  "create-simulated-reader": "default",
  "deep-research": "deep-research",
  "evaluate-chapter-paragraphs": "review",
  "evaluate-with-readers": "reader-evaluation",
  "import-attachments": "default",
  "multi-file-edit": "default",
  "edit-outline": "default",
  "edit-page": "copilot",
  "review-context": "review",
  "rewrite-current-paragraph": "default",
  "rewrite-strofe": "default",
  "run-audit": "audit",
  "summarize-context": "copilot",
  "summarize-reader-evaluations": "reader-evaluation-summary",
  "update-audit": "audit",
  "update-plot": "default",
  "write-evaluation": "review",
  "write-resume": "chat-resume",
  // The tools of the environments that spend AI credits: a model of their own task must be there (the work itself goes through the engine's routes).
  ...ENVIRONMENT_LLM_TASKS,
};

export function llmTaskForTool(toolId: string): ChatCapability | null {
  return LLM_TASKS[toolId] ?? null;
}

export function evaluateToolContract(tool: CopilotToolDescriptor, runtime: CopilotToolRuntimeContext): CopilotToolContractResult {
  // The tools of the remote repository (its branches, commits, pull requests) need GitHub itself, and say which part is missing; every other tool works on the
  // working copy and needs no credential.
  const remote = githubRemoteAvailability(runtime.book ?? undefined, runtime.token);
  const missing: string[] = tool.prerequisites
    .filter((requirement) => requirement === "GitHub" ? remote !== "ready" : !hasPrerequisite(requirement, runtime))
    .map((requirement) => requirement === "GitHub" && remote !== "ready" ? GITHUB_REMOTE_REQUIREMENT[remote] : requirement);
  if (tool.requiresLlm) {
    const task = llmTaskForTool(tool.id);
    if (!task || !resolveTaskCandidates(runtime.settings, task).some((candidate) => candidate.integration && candidate.model && (!toolRequiresForcedTool(tool.id) || candidate.supportsToolCalls !== false))) {
      missing.push("configured compatible AI model");
    }
  }
  if (tool.id === "import-attachments" && !runtime.attachmentTarget) missing.push("attachment import target");
  return { available: missing.length === 0, missing };
}

function toolRequiresForcedTool(toolId: string): boolean {
  return toolId === "evaluate-with-readers" || toolId === "summarize-reader-evaluations" || toolId === "write-evaluation" || toolId === "evaluate-chapter-paragraphs" || toolId === "run-audit" || toolId === "update-audit";
}

const GITHUB_REMOTE_REQUIREMENT = { local: "GitHub repository", "no-credential": "GitHub credential", offline: "connection" } as const satisfies Record<Exclude<GitHubRemoteAvailability, "ready">, string>;

const GITHUB_REMOTE_TEXT: Record<keyof typeof GITHUB_REMOTE_REQUIREMENT, { en: string; it: string }> = {
  local: { en: "This needs GitHub: connect the book to GitHub to use it.", it: "Serve GitHub: collega il libro a GitHub per usare questa funzione." },
  "no-credential": { en: "This needs GitHub: connect GitHub to use it.", it: "Serve GitHub: collega GitHub per usare questa funzione." },
  offline: { en: "You are offline: this needs GitHub.", it: "Sei offline: questa funzione richiede GitHub." },
};

export function assertToolExecutionResult(tool: CopilotToolDescriptor, message: AssistantMessage): void {
  if (!tool.mutatesData && message.mutation) throw new Error(`Read-only Copilot tool ${tool.id} returned a repository mutation.`);
  if (tool.destructive && message.mutation) {
    throw new Error(`Destructive Copilot tool ${tool.id} must require confirmation instead of mutating during dispatch.`);
  }
}

export function missingToolRequirementsMessage(tool: CopilotToolDescriptor, missing: readonly string[], language: string): string {
  const remote = (Object.keys(GITHUB_REMOTE_REQUIREMENT) as Array<keyof typeof GITHUB_REMOTE_REQUIREMENT>).find((reason) => missing.includes(GITHUB_REMOTE_REQUIREMENT[reason]));
  if (remote) return githubNeededMessage(remote, language);
  const requirements = missing.join(", ");
  return language === "it"
    ? `Il tool ${tool.name} non può essere eseguito ora. Requisiti mancanti: ${requirements}.`
    : `${tool.name} cannot run right now. Missing requirements: ${requirements}.`;
}

/** What an action that needs GitHub itself says when GitHub cannot be used now. */
export function githubNeededMessage(remote: Exclude<GitHubRemoteAvailability, "ready">, language: string): string {
  return GITHUB_REMOTE_TEXT[remote][language === "it" ? "it" : "en"];
}

/** A branch without a working copy on this device comes only from GitHub. */
export function branchNotOnDeviceMessage(branch: string, remote: Exclude<GitHubRemoteAvailability, "ready">, language: string): string {
  if (language === "it") return remote === "offline"
    ? `Il branch \`${branch}\` non è su questo dispositivo: potrai scaricarlo da GitHub quando tornerai online.`
    : `Il branch \`${branch}\` non è su questo dispositivo: collega GitHub per scaricarlo.`;
  return remote === "offline"
    ? `Branch \`${branch}\` is not on this device: you can download it from GitHub once you are back online.`
    : `Branch \`${branch}\` is not on this device: connect GitHub to download it.`;
}

function hasPrerequisite(requirement: CopilotToolPrerequisite, runtime: CopilotToolRuntimeContext): boolean {
  const { context } = runtime;
  switch (requirement) {
    case "attachments": return runtime.attachments.length > 0;
    case "book open": return Boolean(runtime.book);
    case "canon entity open": return context.route?.kind === "canon";
    case "chapter open": return Boolean(context.chapter || routeChapterTarget(context));
    case "chapter or paragraph open": return Boolean(context.chapter || context.paragraph || routeChapterTarget(context));
    case "context loaded": return Boolean(context.structure && context.branchReady && context.branch === runtime.branch);
    case "current page": return Boolean(context.chapter || context.paragraph || context.relevantFiles?.length);
    case "GitHub": return githubRemoteAvailability(runtime.book ?? undefined, runtime.token) === "ready";
    case "live reading": return Boolean(runtime.liveReading?.strofe);
    case "local app": return true;
    case "non-default branch": return Boolean(context.structure && runtime.branch !== context.structure.defaultBranch);
    case "note open": return Boolean(context.noteTargetPath);
    case "paragraph open": return Boolean(context.paragraph || routeChapterTarget(context)?.paragraphNum);
    case "reader evaluations available": return Boolean(context.structure?.readerEvaluationFiles?.length && context.chapter);
    case "research available": return Boolean(context.structure?.researchFiles?.length);
  }
}

function routeChapterTarget(context: LoadedWriterContext): { chapterId: string; paragraphNum?: string } | null {
  const route = context.route;
  if (!route || !("chapterId" in route)) return null;
  return { chapterId: route.chapterId, ...("paragraphNum" in route ? { paragraphNum: route.paragraphNum } : {}) };
}
