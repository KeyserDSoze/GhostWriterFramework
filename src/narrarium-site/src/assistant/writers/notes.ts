import { type AssistantMessage } from "@/assistant/store";
import { inBook } from "@/repository/bookLocator";
import { type BookEntry } from "@/types/settings";
import { canSearchAvailableFile } from "@/assistant/secretPolicy";
import { captureImmediateMutation, commitImmediateMutation } from "@/assistant/immediateMutation";
import { createFile, loadFileContent, readFileWithSha, updateFile } from "@/github/githubClient";
import { currentRequest } from "@/assistant/promptTrust";
import { optionalRepositoryRead } from "@/repository/repositoryError";
import { retryChatNoteConflict } from "@/assistant/chatNoteSave";
import { searchBookTexts } from "@/assistant/bookSearch";
import { completeForTask, type PromptInput } from "./promptInput";
import { buildSystemMessage, buildUserMessage } from "./prompt";
import { chapterDraftNoteFrontmatter, defaultNoteTitle, parseMarkdown, renderMarkdown } from "./markdown";
import { makeAssistantMessage, mutationMessage, noAiMessage } from "./messages";
import { writerText } from "./writerText";

export async function createContextNote(input: PromptInput & { book: BookEntry; branch: string; token: string }): Promise<AssistantMessage> {
  const t = writerText(input);
  const targetPath = input.context.noteTargetPath;
  if (!targetPath) return makeAssistantMessage("assistant", t("note.noTarget"));
  const snapshot = await captureImmediateMutation({ token: input.token, book: input.book, branch: input.branch, path: targetPath });
  const answer = await completeForTask(input.settings, [
    buildSystemMessage(input, "You create concise writer notes for the current context. Return only the note body in markdown, no frontmatter and no wrapping commentary."),
    buildUserMessage(input, currentRequest(`Create a note. ${input.prompt}`)),
  ], "default", { accountScope: input.accountScope, signal: input.signal, label: "copilot:create-note" });
  if (!answer) return noAiMessage(writerText(input)("noAi"));
  const timestamp = new Date().toISOString();
  const section = `## ${timestamp}\n\n${answer.trim()}\n`;
  const parsed = snapshot.content ? parseMarkdown(snapshot.content) : null;
  const frontmatter = parsed?.frontmatter ?? (targetPath === "notes.md"
    ? { type: "note", id: "note:book:notes", title: defaultNoteTitle(targetPath), scope: "book", bucket: "notes", entries: [] }
    : chapterDraftNoteFrontmatter(targetPath, defaultNoteTitle(targetPath)));
  const body = parsed ? `${parsed.body.trim()}\n\n${section}`.trim() + "\n" : section;
  await commitImmediateMutation({ token: input.token, book: input.book, branch: input.branch, snapshot, content: renderMarkdown(frontmatter, body), message: `${snapshot.content ? "Update" : "Add"} notes ${targetPath}`, signal: input.signal });
  return mutationMessage(`${t("note.saved", { path: targetPath })}\n\n${answer.trim()}`, [targetPath]);
}

export async function searchCurrentBook(input: PromptInput & { book: BookEntry; token: string }): Promise<AssistantMessage> {
  const { context, prompt, book, token } = input;
  const structure = context.structure;
  const t = writerText(input);
  if (!structure) return makeAssistantMessage("assistant", t("search.noStructure"));
  const candidates = context.availableFiles.filter((file) => file.exists && /\.(md|txt)$/i.test(file.path) && canSearchAvailableFile(file));
  const loaded: Array<{ ok: true; path: string; role: string; content: string } | { ok: false; path: string }> = [];
  for (let offset = 0; offset < candidates.length; offset += 8) {
    const batch = await Promise.all(candidates.slice(offset, offset + 8).map(async (file) => {
      const content = await optionalRepositoryRead(() => loadFileContent(token, book.owner, book.repo, inBook(book, file.path), input.branch));
      return content === null ? { ok: false as const, path: file.path } : { ok: true as const, path: file.path, role: file.role, content };
    }));
    loaded.push(...batch);
  }
  const searchable = loaded.filter((entry): entry is Extract<(typeof loaded)[number], { ok: true }> => entry.ok);
  const search = searchBookTexts(searchable, prompt);
  const failed = loaded.length - searchable.length;
  if (!search.results.length) return makeAssistantMessage("assistant", t("search.noMatches", { failed: failed ? t("search.failedInline", { count: failed }) : "" }));
  const lines = search.results.map((result) => `- \`${result.path}\` (${result.role})\n  ${result.excerpt || t("search.matchInPath")}`);
  return makeAssistantMessage("assistant", `${t("search.results", { total: search.total })}\n${lines.join("\n")}${search.total > search.results.length ? `\n${t("search.omitted", { count: search.total - search.results.length })}` : ""}${failed ? `\n${t("search.failedLine", { count: failed })}` : ""}`);
}

export async function appendAssistantNote(input: { token: string; owner: string; repo: string; root?: string; branch: string; path: string; title?: string; noteBody: string; idempotencyKey?: string; signal?: AbortSignal }): Promise<"appended" | "already-appended"> {
  const marker = input.idempotencyKey ? `<!-- narrarium-chat-note:${input.idempotencyKey} -->` : "";
  const timestamp = new Date().toISOString();
  const section = `## ${timestamp}\n\n${marker ? `${marker}\n\n` : ""}${input.noteBody.trim()}\n`;
  return retryChatNoteConflict(async () => {
    input.signal?.throwIfAborted();
    const existing = await optionalRepositoryRead(() => readFileWithSha(input.token, input.owner, input.repo, input.branch, inBook(input, input.path), input.signal));
    input.signal?.throwIfAborted();
    if (existing && marker && existing.content.includes(marker)) return "already-appended";
    if (existing) {
      const parsed = parseMarkdown(existing.content);
      const nextBody = `${parsed.body.trim()}\n\n${section}`.trim() + "\n";
      await updateFile(input.token, input.owner, input.repo, input.branch, inBook(input, input.path), existing.sha, renderMarkdown(parsed.frontmatter, nextBody), `Update notes ${input.path}`, input.signal);
    } else {
      const title = input.title ?? defaultNoteTitle(input.path);
      const frontmatter = input.path === "notes.md"
        ? { type: "note", id: "note:book:notes", title, scope: "book", bucket: "notes", entries: [] }
        : chapterDraftNoteFrontmatter(input.path, title);
      await createFile(input.token, input.owner, input.repo, input.branch, inBook(input, input.path), renderMarkdown(frontmatter, section), `Add notes ${input.path}`, input.signal);
    }
    return "appended";
  });
}
