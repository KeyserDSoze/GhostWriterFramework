import { type AssistantMessage } from "@/assistant/store";
import { type BookEntry } from "@/types/settings";
import { canDiscloseSecretBody, secretAccessFromManifest } from "@/assistant/secretPolicy";
import { loadFileContent, readFileWithSha, slugToTitle } from "@/github/githubClient";
import { loadReaderPersonas, readerEvaluationPath } from "@/narrarium/readerEvaluations";
import { optionalRepositoryRead } from "@/repository/repositoryError";
import { canonList, currentFilePath, findCanonFileByPrompt, resolveCanonPathFromRoute, resolveChapterFromPrompt, resolveParagraphFromPrompt, slugFromPath, unresolvedTargetMessage, type CanonSectionKey } from "./targets";
import { type PromptInput } from "./promptInput";
import { actionProvenance } from "./immediate";
import { evaluationTargetFromContext } from "./readers";
import { makeAssistantMessage } from "./messages";
import { parseMarkdown } from "./markdown";

export async function getBookInfo(input: PromptInput & { book: BookEntry }): Promise<AssistantMessage> {
  const structure = input.context.structure;
  if (!structure) return makeAssistantMessage("assistant", "Open a book first so I can read its metadata.");
  const lines = [
    `**${structure.title}**`,
    structure.description || "",
    structure.language ? `Language: ${structure.language}` : "",
    `Chapters: ${structure.chapters.length}`,
    `Characters: ${structure.characters.length} · Locations: ${structure.locations.length} · Factions: ${structure.factions.length} · Items: ${structure.items.length} · Secrets: ${structure.secrets.length} · Timeline events: ${structure.timelines.length}`,
  ].filter(Boolean);
  return makeAssistantMessage("assistant", lines.join("\n"));
}

export async function getChapterInfo(input: PromptInput & { book: BookEntry; token: string }): Promise<AssistantMessage> {
  const unresolved = unresolvedTargetMessage(input);
  if (unresolved) return unresolved;
  const chapter = resolveChapterFromPrompt(input);
  if (!chapter) return makeAssistantMessage("assistant", "Open a chapter or tell me a chapter number, e.g. get chapter 3.");
  const lines = [
    `**${chapter.title}** (${chapter.slug})`,
    `Paragraphs: ${chapter.paragraphs.length}${chapter.hasResume ? " · has resume" : ""}${chapter.hasEvaluation ? " · has evaluation" : ""}`,
    ...chapter.paragraphs.map((paragraph) => `- ${paragraph.number} ${paragraph.title}`),
  ];
  return makeAssistantMessage("assistant", lines.join("\n"));
}

export async function getParagraphInfo(input: PromptInput & { book: BookEntry; branch: string; token: string }): Promise<AssistantMessage> {
  const unresolved = unresolvedTargetMessage(input);
  if (unresolved) return unresolved;
  const target = resolveParagraphFromPrompt(input);
  if (!target) return makeAssistantMessage("assistant", "Open a paragraph or tell me which one, e.g. get paragraph 2 of chapter 3.");
  const raw = await loadFileContent(input.token, input.book.owner, input.book.repo, target.paragraph.path, input.branch);
  const { body } = parseMarkdown(raw);
  if (!body.trim()) return makeAssistantMessage("assistant", `**${target.paragraph.title}** is empty.`);
  return makeAssistantMessage("assistant", `**${target.paragraph.title}**\n\n${body.trim()}`);
}

export async function getCanonEntityInfo(section: CanonSectionKey, input: PromptInput & { book: BookEntry; branch: string; token: string }): Promise<AssistantMessage> {
  const structure = input.context.structure;
  if (!structure) return makeAssistantMessage("assistant", "Open a book first.");
  const allFiles = canonList(structure, section);
  const explicitlyRequested = section === "secrets" ? findCanonFileByPrompt(allFiles, input.prompt) : null;
  if (explicitlyRequested && secretAccessFromManifest(input.context, explicitlyRequested.path) === "hidden") {
    return makeAssistantMessage("assistant", "That secret is not available at the current story position. Open its canon page for explicit author access, or move to a chapter at or after its disclosure threshold.");
  }
  const files = section === "secrets"
    ? allFiles.filter((file) => secretAccessFromManifest(input.context, file.path) !== "hidden")
    : allFiles;
  if (section === "secrets" && !files.length) return makeAssistantMessage("assistant", "No secret is available at the current story position. Open the secret's canon page for explicit author access, or move to a chapter at or after its disclosure threshold.");
  if (!files.length) return makeAssistantMessage("assistant", `There are no ${section} in this book yet.`);
  const file = explicitlyRequested ?? findCanonFileByPrompt(files, input.prompt) ?? (files.length === 1 ? files[0] : null);
  if (!file) {
    const names = files.slice(0, 20).map((entry) => `- ${entry.name ?? slugToTitle(slugFromPath(entry.path))}`).join("\n");
    return makeAssistantMessage("assistant", `Which one? Available ${section}:\n${names}`);
  }
  if (section === "secrets" && !canDiscloseSecretBody(secretAccessFromManifest(input.context, file.path))) {
    return makeAssistantMessage("assistant", "That secret is known at the current story position but is not fully revealed yet, so its secret sheet remains hidden.");
  }
  const raw = await loadFileContent(input.token, input.book.owner, input.book.repo, file.path, input.branch);
  const { frontmatter, body } = parseMarkdown(raw);
  const name = file.name ?? slugToTitle(slugFromPath(file.path));
  const facts = Object.entries(frontmatter)
    .filter(([key]) => !["id", "type"].includes(key))
    .slice(0, 12)
    .map(([key, value]) => `- ${key}: ${formatFrontmatterValue(value)}`)
    .join("\n");
  const sections = [`**${name}**`, facts ? `\n${facts}` : "", body.trim() ? `\n${body.trim()}` : ""].filter(Boolean);
  return makeAssistantMessage("assistant", sections.join("\n"));
}

export async function getBodyInfo(input: PromptInput & { book: BookEntry; branch: string; token: string }): Promise<AssistantMessage> {
  const unresolved = unresolvedTargetMessage(input);
  if (unresolved) return unresolved;
  const current = currentFilePath(input);
  if (!current) return makeAssistantMessage("assistant", "Open a paragraph, chapter or canon entity first, or tell me which file you mean.");
  const raw = await loadFileContent(input.token, input.book.owner, input.book.repo, current.path, input.branch);
  const { body } = parseMarkdown(raw);
  if (!body.trim()) return makeAssistantMessage("assistant", `**${current.title}** has no body text.`);
  return makeAssistantMessage("assistant", `**${current.title}**\n\n${body.trim()}`);
}

export async function getFrontmatterInfo(input: PromptInput & { book: BookEntry; branch: string; token: string }): Promise<AssistantMessage> {
  const unresolved = unresolvedTargetMessage(input);
  if (unresolved) return unresolved;
  const current = currentFilePath(input);
  if (!current) return makeAssistantMessage("assistant", "Open a paragraph, chapter or canon entity first, or tell me which file you mean.");
  const raw = await loadFileContent(input.token, input.book.owner, input.book.repo, current.path, input.branch);
  const { frontmatter } = parseMarkdown(raw);
  const entries = Object.entries(frontmatter);
  if (!entries.length) return makeAssistantMessage("assistant", `**${current.title}** has no frontmatter.`);
  const lines = entries.map(([key, value]) => `- ${key}: ${formatFrontmatterValue(value)}`);
  return makeAssistantMessage("assistant", `Frontmatter of **${current.title}**:\n${lines.join("\n")}`);
}

export function formatFrontmatterValue(value: unknown): string {
  if (Array.isArray(value)) return value.map((item) => String(item)).join(", ");
  if (value && typeof value === "object") return JSON.stringify(value);
  return String(value ?? "");
}

// ─── Destructive tools (return a confirmation gate, never delete directly) ────

export async function requestDeleteNote(input: PromptInput & { book: BookEntry; branch: string; token: string }): Promise<AssistantMessage> {
  const path = input.context.noteTargetPath;
  if (!path) return makeAssistantMessage("assistant", "There is no note file associated with this page.");
  const provenance = await actionProvenance(input, "delete-current-note", [path]);
  return {
    id: crypto.randomUUID(),
    role: "assistant",
    text: `This will delete the note file \`${path}\` (all notes it contains). Confirm to proceed.`,
    action: { ...provenance, kind: "confirm-delete", bookId: input.book.id, target: "note", path, title: path },
  };
}

export async function requestDeleteParagraph(input: PromptInput & { book: BookEntry; branch: string; token: string }): Promise<AssistantMessage> {
  const unresolved = unresolvedTargetMessage(input);
  if (unresolved) return unresolved;
  const target = resolveParagraphFromPrompt(input);
  if (!target) return makeAssistantMessage("assistant", "Open the paragraph you want to delete first.");
  const provenance = await actionProvenance(input, "delete-current-paragraph", [target.paragraph.path]);
  return {
    id: crypto.randomUUID(),
    role: "assistant",
    text: `This will delete paragraph ${target.paragraph.number} “${target.paragraph.title}” and renumber the following paragraphs. Confirm to proceed.`,
    action: { ...provenance, kind: "confirm-delete", bookId: input.book.id, target: "paragraph", path: target.paragraph.path, title: target.paragraph.title, chapterSlug: target.chapter.slug },
  };
}

export async function requestDeleteEntity(input: PromptInput & { book: BookEntry; branch: string; token: string }): Promise<AssistantMessage> {
  const path = resolveCanonPathFromRoute(input);
  if (!path) return makeAssistantMessage("assistant", "Open the canon entity you want to delete first.");
  const title = slugToTitle(slugFromPath(path));
  const provenance = await actionProvenance(input, "delete-current-entity", [path]);
  return {
    id: crypto.randomUUID(),
    role: "assistant",
    text: `This will delete the canon entity \`${path}\`. Confirm to proceed.`,
    action: { ...provenance, kind: "confirm-delete", bookId: input.book.id, target: "entity", path, title },
  };
}

export async function requestDeleteReaderEvaluation(input: PromptInput & { book: BookEntry; branch: string; token: string }): Promise<AssistantMessage> {
  const structure = input.context.structure;
  if (!structure) return makeAssistantMessage("assistant", "Open a book first.");
  const [target, readers] = await Promise.all([evaluationTargetFromContext(input), loadReaderPersonas({ token: input.token, book: input.book, branch: input.branch, structure })]);
  if (!target) return makeAssistantMessage("assistant", "Open or name the evaluated chapter or paragraph first.");
  const lower = input.prompt.toLowerCase();
  const reader = readers.sort((a, b) => b.name.length - a.name.length).find((entry) => lower.includes(entry.name.toLowerCase()) || lower.includes(entry.slug.replace(/-/g, " ")));
  if (!reader) return makeAssistantMessage("assistant", "Tell me which reader evaluation to delete.");
  const path = readerEvaluationPath(target, reader);
  const existing = await optionalRepositoryRead(() => readFileWithSha(input.token, input.book.owner, input.book.repo, input.branch, path));
  if (!existing) return makeAssistantMessage("assistant", `No current evaluation by ${reader.name} exists for this target.`);
  const provenance = await actionProvenance(input, "delete-reader-evaluation", [path]);
  return { id: crypto.randomUUID(), role: "assistant", text: `This will delete the evaluation by **${reader.name}** for **${target.title}**. Confirm to proceed.`, action: { ...provenance, kind: "confirm-delete", bookId: input.book.id, target: "reader-evaluation", path, title: `${reader.name} — ${target.title}` } };
}
