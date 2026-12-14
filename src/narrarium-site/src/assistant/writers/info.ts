import { type AssistantMessage } from "@/assistant/store";
import { inBook } from "@/repository/bookLocator";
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
import { writerText } from "./writerText";

export async function getBookInfo(input: PromptInput & { book: BookEntry }): Promise<AssistantMessage> {
  const structure = input.context.structure;
  const t = writerText(input);
  if (!structure) return makeAssistantMessage("assistant", t("info.noBookMeta"));
  const lines = [
    `**${structure.title}**`,
    structure.description || "",
    structure.language ? t("info.language", { language: structure.language }) : "",
    t("info.chapters", { count: structure.chapters.length }),
    t("info.canonCounts", { characters: structure.characters.length, locations: structure.locations.length, factions: structure.factions.length, items: structure.items.length, secrets: structure.secrets.length, timelines: structure.timelines.length }),
  ].filter(Boolean);
  return makeAssistantMessage("assistant", lines.join("\n"));
}

export async function getChapterInfo(input: PromptInput & { book: BookEntry; token: string }): Promise<AssistantMessage> {
  const unresolved = unresolvedTargetMessage(input);
  if (unresolved) return unresolved;
  const chapter = resolveChapterFromPrompt(input);
  const t = writerText(input);
  if (!chapter) return makeAssistantMessage("assistant", t("info.noChapter"));
  const lines = [
    `**${chapter.title}** (${chapter.slug})`,
    t("info.chapterParagraphs", { count: chapter.paragraphs.length, resume: chapter.hasResume ? t("info.hasResume") : "", evaluation: chapter.hasEvaluation ? t("info.hasEvaluation") : "" }),
    ...chapter.paragraphs.map((paragraph) => `- ${paragraph.number} ${paragraph.title}`),
  ];
  return makeAssistantMessage("assistant", lines.join("\n"));
}

export async function getParagraphInfo(input: PromptInput & { book: BookEntry; branch: string; token: string }): Promise<AssistantMessage> {
  const unresolved = unresolvedTargetMessage(input);
  if (unresolved) return unresolved;
  const target = resolveParagraphFromPrompt(input);
  const t = writerText(input);
  if (!target) return makeAssistantMessage("assistant", t("info.noParagraph"));
  const raw = await loadFileContent(input.token, input.book.owner, input.book.repo, inBook(input.book, target.paragraph.path), input.branch);
  const { body } = parseMarkdown(raw);
  if (!body.trim()) return makeAssistantMessage("assistant", t("info.paragraphEmpty", { title: target.paragraph.title }));
  return makeAssistantMessage("assistant", `**${target.paragraph.title}**\n\n${body.trim()}`);
}

export async function getCanonEntityInfo(section: CanonSectionKey, input: PromptInput & { book: BookEntry; branch: string; token: string }): Promise<AssistantMessage> {
  const structure = input.context.structure;
  const t = writerText(input);
  if (!structure) return makeAssistantMessage("assistant", t("noBook"));
  const allFiles = canonList(structure, section);
  const explicitlyRequested = section === "secrets" ? findCanonFileByPrompt(allFiles, input.prompt) : null;
  if (explicitlyRequested && secretAccessFromManifest(input.context, explicitlyRequested.path) === "hidden") {
    return makeAssistantMessage("assistant", t("info.secretHidden"));
  }
  const files = section === "secrets"
    ? allFiles.filter((file) => secretAccessFromManifest(input.context, file.path) !== "hidden")
    : allFiles;
  if (section === "secrets" && !files.length) return makeAssistantMessage("assistant", t("info.noSecretVisible"));
  if (!files.length) return makeAssistantMessage("assistant", t("info.noEntries", { section: t(`info.section.${section}`) }));
  const file = explicitlyRequested ?? findCanonFileByPrompt(files, input.prompt) ?? (files.length === 1 ? files[0] : null);
  if (!file) {
    const names = files.slice(0, 20).map((entry) => `- ${entry.name ?? slugToTitle(slugFromPath(entry.path))}`).join("\n");
    return makeAssistantMessage("assistant", `${t("info.which", { section: t(`info.section.${section}`) })}\n${names}`);
  }
  if (section === "secrets" && !canDiscloseSecretBody(secretAccessFromManifest(input.context, file.path))) {
    return makeAssistantMessage("assistant", t("info.secretNotRevealed"));
  }
  const raw = await loadFileContent(input.token, input.book.owner, input.book.repo, inBook(input.book, file.path), input.branch);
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
  const t = writerText(input);
  if (!current) return makeAssistantMessage("assistant", t("info.noFile"));
  const raw = await loadFileContent(input.token, input.book.owner, input.book.repo, inBook(input.book, current.path), input.branch);
  const { body } = parseMarkdown(raw);
  if (!body.trim()) return makeAssistantMessage("assistant", t("info.noBody", { title: current.title }));
  return makeAssistantMessage("assistant", `**${current.title}**\n\n${body.trim()}`);
}

export async function getFrontmatterInfo(input: PromptInput & { book: BookEntry; branch: string; token: string }): Promise<AssistantMessage> {
  const unresolved = unresolvedTargetMessage(input);
  if (unresolved) return unresolved;
  const current = currentFilePath(input);
  const t = writerText(input);
  if (!current) return makeAssistantMessage("assistant", t("info.noFile"));
  const raw = await loadFileContent(input.token, input.book.owner, input.book.repo, inBook(input.book, current.path), input.branch);
  const { frontmatter } = parseMarkdown(raw);
  const entries = Object.entries(frontmatter);
  if (!entries.length) return makeAssistantMessage("assistant", t("info.noFrontmatter", { title: current.title }));
  const lines = entries.map(([key, value]) => `- ${key}: ${formatFrontmatterValue(value)}`);
  return makeAssistantMessage("assistant", `${t("info.frontmatterOf", { title: current.title })}\n${lines.join("\n")}`);
}

export function formatFrontmatterValue(value: unknown): string {
  if (Array.isArray(value)) return value.map((item) => String(item)).join(", ");
  if (value && typeof value === "object") return JSON.stringify(value);
  return String(value ?? "");
}

// ─── Destructive tools (return a confirmation gate, never delete directly) ────

export async function requestDeleteNote(input: PromptInput & { book: BookEntry; branch: string; token: string }): Promise<AssistantMessage> {
  const path = input.context.noteTargetPath;
  const t = writerText(input);
  if (!path) return makeAssistantMessage("assistant", t("info.noNoteFile"));
  const provenance = await actionProvenance(input, "delete-current-note", [path]);
  return {
    id: crypto.randomUUID(),
    role: "assistant",
    text: t("info.deleteNote", { path }),
    action: { ...provenance, kind: "confirm-delete", bookId: input.book.id, target: "note", path, title: path },
  };
}

export async function requestDeleteParagraph(input: PromptInput & { book: BookEntry; branch: string; token: string }): Promise<AssistantMessage> {
  const unresolved = unresolvedTargetMessage(input);
  if (unresolved) return unresolved;
  const target = resolveParagraphFromPrompt(input);
  const t = writerText(input);
  if (!target) return makeAssistantMessage("assistant", t("info.noParagraphDelete"));
  const provenance = await actionProvenance(input, "delete-current-paragraph", [target.paragraph.path]);
  return {
    id: crypto.randomUUID(),
    role: "assistant",
    text: t("info.deleteParagraph", { number: target.paragraph.number, title: target.paragraph.title }),
    action: { ...provenance, kind: "confirm-delete", bookId: input.book.id, target: "paragraph", path: target.paragraph.path, title: target.paragraph.title, chapterSlug: target.chapter.slug },
  };
}

export async function requestDeleteEntity(input: PromptInput & { book: BookEntry; branch: string; token: string }): Promise<AssistantMessage> {
  const path = resolveCanonPathFromRoute(input);
  const t = writerText(input);
  if (!path) return makeAssistantMessage("assistant", t("info.noEntityDelete"));
  const title = slugToTitle(slugFromPath(path));
  const provenance = await actionProvenance(input, "delete-current-entity", [path]);
  return {
    id: crypto.randomUUID(),
    role: "assistant",
    text: t("info.deleteEntity", { path }),
    action: { ...provenance, kind: "confirm-delete", bookId: input.book.id, target: "entity", path, title },
  };
}

export async function requestDeleteReaderEvaluation(input: PromptInput & { book: BookEntry; branch: string; token: string }): Promise<AssistantMessage> {
  const structure = input.context.structure;
  const t = writerText(input);
  if (!structure) return makeAssistantMessage("assistant", t("noBook"));
  const [target, readers] = await Promise.all([evaluationTargetFromContext(input), loadReaderPersonas({ token: input.token, book: input.book, branch: input.branch, structure })]);
  if (!target) return makeAssistantMessage("assistant", t("info.noEvalTarget"));
  const lower = input.prompt.toLowerCase();
  const reader = readers.sort((a, b) => b.name.length - a.name.length).find((entry) => lower.includes(entry.name.toLowerCase()) || lower.includes(entry.slug.replace(/-/g, " ")));
  if (!reader) return makeAssistantMessage("assistant", t("info.noReaderToDelete"));
  const path = readerEvaluationPath(target, reader);
  const existing = await optionalRepositoryRead(() => readFileWithSha(input.token, input.book.owner, input.book.repo, input.branch, inBook(input.book, path)));
  if (!existing) return makeAssistantMessage("assistant", t("info.noEvaluation", { reader: reader.name }));
  const provenance = await actionProvenance(input, "delete-reader-evaluation", [path]);
  return { id: crypto.randomUUID(), role: "assistant", text: t("info.deleteEvaluation", { reader: reader.name, target: target.title }), action: { ...provenance, kind: "confirm-delete", bookId: input.book.id, target: "reader-evaluation", path, title: `${reader.name} — ${target.title}` } };
}
