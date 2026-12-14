import { type AppSettings, type BookEntry } from "@/types/settings";
import { inBook } from "@/repository/bookLocator";
import { type AssistantActionProvenance, type AssistantFileUpdate, type AssistantMessage } from "@/assistant/store";
import { type MutationIntent, classifyMutationIntent } from "@/assistant/mutationIntent";
import { RepositoryConflictError } from "@/repository/safeRepositoryMutation";
import { authorIntentGate } from "@/assistant/writers/guards";
import { branchRevision } from "@/assistant/branchRevision";
import { captureImmediateMutation, commitImmediateMutations, immediateUndoAction, immediateUndoUpdates, isImmediateWriterId, mergeManagedFrontmatter, recordImmediateWrites } from "@/assistant/immediateMutation";
import { copilotToolRegistry } from "@/assistant/tools/registry";
import { isGitHubFileNotFoundError, readFileWithSha } from "@/github/githubClient";
import { sourceRevisionFromFiles } from "@/assistant/actionValidation";
import { type PromptInput } from "./promptInput";
import { makeAssistantMessage, promptIsItalian } from "./messages";
import { parseMarkdown, renderMarkdown } from "./markdown";
import { writerText } from "./writerText";

export async function runImmediateHandler(handler: () => Promise<AssistantMessage>, words: { prompt: string; settings: AppSettings }): Promise<AssistantMessage> {
  try {
    return await handler();
  } catch (error) {
    if (!(error instanceof RepositoryConflictError)) throw error;
    const t = writerText(words);
    const target = error.path ? t("gate.conflictTarget", { path: error.path }) : t("gate.conflictTargets");
    return makeAssistantMessage("assistant", t("gate.conflict", { target }));
  }
}

type PromptWriterInput = PromptInput & { book: BookEntry; branch: string; token: string };

/**
 * A writer of the catalogue that changes the book at once (`IMMEDIATE_WRITER_IDS`): it runs only when the author's words ask for the change
 * (`authorIntentGate`), and what it wrote comes back with an Undo, an `undo-file-updates` action made from the text each file had before. A write that
 * changes the text of a frozen chapter is a proposal instead (`frozenWriteProposal`), and has no Undo to give: nothing is written until it is applied.
 */
export async function writeAtOnce(toolId: string, input: PromptWriterInput, run: (input: PromptWriterInput) => Promise<AssistantMessage>): Promise<AssistantMessage> {
  if (!isImmediateWriterId(toolId)) throw new Error(`Copilot tool ${toolId} is not a writer that writes at once.`);
  const gate = authorIntentGate(input.prompt, toolId);
  if (!gate.allow) return gate.intent === "negated" || gate.intent === "read-only" ? nonPositiveMutationMessage(input.settings, toolId, gate.intent, input.prompt) : ambiguousMutationMessage(input.settings, toolId, input.prompt);
  const { result, priors } = await recordImmediateWrites(() => run(input));
  if (!result.mutation || result.action) return result;
  try {
    const updates = await immediateUndoUpdates({ token: input.token, book: input.book, branch: input.branch, priors, signal: input.signal });
    const undo = immediateUndoAction({ book: input.book, branch: input.branch, toolId, updates });
    return undo ? { ...result, action: undo } : result;
  } catch {
    // The write is made: only the Undo could not be prepared, and the author is told so rather than left to look for it.
    return { ...result, text: `${result.text}\n\n${writerText(input)("gate.undoUnavailable")}` };
  }
}

/** The proposal that stands in for a write of the chat into a frozen chapter: the files as they would be written, to review and apply, with the freeze's notice. */
export async function frozenWriteMessage(input: PromptWriterInput, en: string, it: string, proposed: { updates: AssistantFileUpdate[]; notice: string }): Promise<AssistantMessage> {
  const italian = promptIsItalian(input.prompt, input.settings);
  const provenance = await actionProvenance(input, "multi-file-edit", proposed.updates.map((update) => update.path));
  const head = italian ? `${it}: non l'ho scritto, perché il capitolo è congelato. Ecco la proposta da rivedere: nulla cambia finché non la applichi.` : `${en}: I did not write it, because the chapter is frozen. Here is the proposal to review: nothing changes until you apply it.`;
  return { id: crypto.randomUUID(), role: "assistant", text: `${head}\n\n${proposed.notice}\n\n${proposed.updates.map((update) => `- ${update.path}`).join("\n")}`, action: { ...provenance, kind: "apply-file-updates", bookId: input.book.id, updates: proposed.updates } };
}

type GeneratedDocumentWrite = { path: string; content: string; mode?: "create" | "replace" | "if-absent" };

export async function commitGeneratedDocuments(
  input: PromptInput & { book: BookEntry; branch: string; token: string },
  remoteHeadSha: string,
  documents: GeneratedDocumentWrite[],
  message: string,
): Promise<string[]> {
  const prepared = await Promise.all(documents.map(async (document) => {
    const snapshot = await captureImmediateMutation({ token: input.token, book: input.book, branch: input.branch, path: document.path, remoteHeadSha });
    if (snapshot.content !== null && (document.mode ?? "create") === "create") throw new RepositoryConflictError(`File already exists: ${document.path}`, document.path);
    if (snapshot.content !== null && document.mode === "if-absent") return null;
    let content = document.content;
    if (snapshot.content !== null && document.mode === "replace") {
      const existing = parseMarkdown(snapshot.content);
      const generated = parseMarkdown(document.content);
      content = renderMarkdown(mergeManagedFrontmatter(existing.frontmatter, generated.frontmatter, Object.keys(generated.frontmatter)), generated.body);
    }
    return { snapshot, content };
  }));
  const writes = prepared.filter((entry): entry is NonNullable<typeof entry> => entry !== null);
  if (!writes.length) return [];
  await commitImmediateMutations({ token: input.token, book: input.book, branch: input.branch, snapshots: writes, message, signal: input.signal });
  return writes.map(({ snapshot }) => snapshot.path);
}

export async function actionProvenance(
  input: { book: BookEntry; branch: string; token: string },
  toolId: string,
  paths: string[] = [],
  revisionBranch = input.branch,
): Promise<AssistantActionProvenance> {
  const sourceRevisions: Record<string, string | null> = {};
  for (const path of [...new Set(paths)].sort()) {
    const current = await readFileWithSha(input.token, input.book.owner, input.book.repo, input.branch, inBook(input.book, path)).catch((error) => {
      if (isGitHubFileNotFoundError(error)) return null;
      throw error;
    });
    sourceRevisions[path] = current?.sha ?? null;
  }
  let sourceRevision = sourceRevisionFromFiles(sourceRevisions);
  if (!paths.length) {
    const revision = await branchRevision(input.book, input.token, revisionBranch);
    if (!revision) throw new Error(`Could not resolve the source revision for branch ${revisionBranch}.`);
    sourceRevision = revision;
  }
  return {
    toolId,
    owner: input.book.owner,
    repo: input.book.repo,
    branch: input.branch,
    sourceRevision,
    sourceRevisions,
    generatedAt: new Date().toISOString(),
  };
}

export function handlerMutationIntent(prompt: string, handlerId: string): MutationIntent | null {
  const tool = copilotToolRegistry.list().find((entry) => entry.handlerId === handlerId && entry.mutatesData);
  return tool ? classifyMutationIntent(prompt, tool.id) : null;
}

/** The words of the gate are in the language of the request when it shows one, and the app's otherwise (`prompt` empty: the app's). */
export function ambiguousMutationMessage(settings: AppSettings, toolId?: string, prompt = ""): AssistantMessage {
  return makeAssistantMessage("assistant", writerText({ prompt, settings })("gate.ambiguous", { name: toolId ? ` (${toolId})` : "" }));
}

export function nonPositiveMutationMessage(settings: AppSettings, toolId: string, intent: "negated" | "read-only", prompt = ""): AssistantMessage {
  return makeAssistantMessage("assistant", writerText({ prompt, settings })(intent === "negated" ? "gate.negated" : "gate.readOnly", { tool: toolId }));
}

export function disabledCopilotToolMessage(settings: AppSettings, toolId?: string): AssistantMessage {
  const name = toolId ? ` (${toolId})` : "";
  return makeAssistantMessage(
    "assistant",
    settings.ui.language === "it"
      ? `Questo tool del Copilota${name} è disabilitato nelle impostazioni. Puoi riattivarlo in Impostazioni > Tools for Copilot.`
      : `This Copilot tool${name} is disabled in settings. You can enable it again under Settings > Tools for Copilot.`,
  );
}
