import { type AssistantMessage } from "@/assistant/store";
import { inBook } from "@/repository/bookLocator";
import { type BookEntry } from "@/types/settings";
import { type ReaderEvaluationRecord, type ReaderEvaluationTarget, generateReaderEvaluationSummary, hashReaderSource, loadReaderPersonas, parseReaderEvaluation, runReaderEvaluations, saveReaderPersona } from "@/narrarium/readerEvaluations";
import { currentRequest } from "@/assistant/promptTrust";
import { emptyReaderPersona } from "@/narrarium/readerPersona";
import { loadFileContent, readFileWithSha } from "@/github/githubClient";
import { notePriorState } from "@/assistant/immediateMutation";
import { optionalRepositoryRead } from "@/repository/repositoryError";
import { readerOutputSchema } from "@/assistant/structuredOutput";
import { resolveRepositoryHeadForMutation } from "@/repository/safeRepositoryMutation";
import { slugifyAny } from "@/narrarium/canon";
import { completeStructuredForTask, type PromptInput } from "./promptInput";
import { chapterTargetResolution, paragraphTargetResolution, resolveChapterFromPrompt, resolveParagraphFromPrompt, unresolvedTargetMessage, routeChapterTarget } from "./targets";
import { makeAssistantMessage, mutationMessage } from "./messages";
import { materialBlock } from "./prompt";
import { parseMarkdown } from "./markdown";
import { writerText } from "./writerText";

export async function listSimulatedReaders(input: PromptInput & { book: BookEntry; branch: string; token: string }): Promise<AssistantMessage> {
  const structure = input.context.structure;
  const t = writerText(input);
  if (!structure) return makeAssistantMessage("assistant", t("noBook"));
  const readers = await loadReaderPersonas({ token: input.token, book: input.book, branch: input.branch, structure });
  return makeAssistantMessage("assistant", readers.map((reader) => `- ${reader.enabled ? "[on]" : "[off]"} **${reader.name}** (${reader.readerType}) — ${reader.description}`).join("\n"));
}

export async function createSimulatedReaderFromPrompt(input: PromptInput & { book: BookEntry; branch: string; token: string }): Promise<AssistantMessage> {
  const structure = input.context.structure;
  const t = writerText(input);
  if (!structure) return makeAssistantMessage("assistant", t("noBook"));
  const remoteHeadSha = await resolveRepositoryHeadForMutation(input);
  const parsed = await completeStructuredForTask(input.settings, [
    { role: "system", content: "Return ONLY JSON for a useful simulated reader profile: {\"name\":\"...\",\"description\":\"...\",\"profile\":\"...\",\"aspects\":[\"...\"],\"preferredGenres\":[\"...\"],\"dislikedGenres\":[],\"experienceLevel\":\"...\",\"severity\":1-10,\"audienceAge\":\"...\",\"interests\":[],\"appreciatedElements\":[],\"frequentCriticisms\":[],\"customPrompt\":\"...\"}. Keep it revision-useful, not theatrical roleplay." },
    { role: "user", content: [currentRequest(input.prompt), materialBlock(input)].filter(Boolean).join("\n\n") },
  ], "default", readerOutputSchema, { accountScope: input.accountScope, signal: input.signal, label: "copilot:create-reader" });
  const profile = emptyReaderPersona(structure.language ?? input.settings.ui.language);
  const name = parsed.name;
  const next = { ...profile, ...parsed, slug: slugifyAny(name, "reader", true) };
  const path = await saveReaderPersona({ token: input.token, book: input.book, branch: input.branch, profile: next, remoteHeadSha, signal: input.signal });
  return mutationMessage(t("created.reader", { name: next.name, path }), [path]);
}

export async function toggleSimulatedReaderFromPrompt(input: PromptInput & { book: BookEntry; branch: string; token: string }): Promise<AssistantMessage> {
  const structure = input.context.structure;
  const t = writerText(input);
  if (!structure) return makeAssistantMessage("assistant", t("noBook"));
  const remoteHeadSha = await resolveRepositoryHeadForMutation(input);
  const readers = await loadReaderPersonas({ token: input.token, book: input.book, branch: input.branch, structure });
  const lower = input.prompt.toLowerCase();
  const reader = readers.sort((a, b) => b.name.length - a.name.length).find((entry) => lower.includes(entry.name.toLowerCase()) || lower.includes(entry.slug.replace(/-/g, " ")));
  if (!reader) return makeAssistantMessage("assistant", t("readers.noReader"));
  const enabled = !/\b(disable|disabilita|spegni|off)\b/.test(lower);
  const path = await saveReaderPersona({ token: input.token, book: input.book, branch: input.branch, profile: { ...reader, enabled }, remoteHeadSha, signal: input.signal });
  return mutationMessage(t("readers.toggled", { name: reader.name, state: t(enabled ? "readers.enabled" : "readers.disabled") }), [path]);
}

export async function evaluationTargetFromContext(input: PromptInput & { book: BookEntry; branch: string; token: string }): Promise<ReaderEvaluationTarget | null> {
  if (unresolvedTargetMessage(input)) return null;
  const chapter = resolveChapterFromPrompt(input);
  if (!chapter) return null;
  const paragraph = resolveParagraphFromPrompt(input);
  if (paragraph) {
    const file = await readFileWithSha(input.token, input.book.owner, input.book.repo, input.branch, inBook(input.book, paragraph.paragraph.path));
    return { type: "paragraph", bookId: input.book.id, chapterId: chapter.slug, paragraphId: paragraph.paragraph.path.split("/").pop()?.replace(/\.md$/i, ""), title: paragraph.paragraph.title, text: parseMarkdown(file.content).body.trim(), sourcePath: paragraph.paragraph.path, sourceVersion: file.sha, sourceRevisions: { [paragraph.paragraph.path]: file.sha } };
  }
  const files = await Promise.all(chapter.paragraphs.map((entry) => readFileWithSha(input.token, input.book.owner, input.book.repo, input.branch, inBook(input.book, entry.path))));
  return { type: "chapter", bookId: input.book.id, chapterId: chapter.slug, title: chapter.title, text: files.map((file, index) => `## ${chapter.paragraphs[index].title}\n\n${parseMarkdown(file.content).body.trim()}`).join("\n\n"), sourcePath: `${chapter.path}/chapter.md`, sourceVersion: files.map((file) => file.sha).join(":"), sourceRevisions: Object.fromEntries(chapter.paragraphs.map((paragraph, index) => [paragraph.path, files[index].sha])) };
}

export async function evaluateWithReadersFromPrompt(input: PromptInput & { book: BookEntry; branch: string; token: string }): Promise<AssistantMessage> {
  const structure = input.context.structure;
  const t = writerText(input);
  if (!structure) return makeAssistantMessage("assistant", t("noBook"));
  const unresolved = unresolvedTargetMessage(input);
  if (unresolved) return unresolved;
  const remoteHeadSha = await resolveRepositoryHeadForMutation(input);
  const [target, readers] = await Promise.all([evaluationTargetFromContext(input), loadReaderPersonas({ token: input.token, book: input.book, branch: input.branch, structure })]);
  if (!target) return makeAssistantMessage("assistant", t("readers.noTarget"));
  const lower = input.prompt.toLowerCase();
  const named = readers.filter((reader) => lower.includes(reader.name.toLowerCase()) || reader.preferredGenres.some((genre) => lower.includes(genre.toLowerCase())));
  const selected = named.length ? named.filter((reader) => reader.enabled) : readers.filter((reader) => reader.enabled);
  if (!selected.length) return makeAssistantMessage("assistant", t("readers.noneEnabled"));
  // Its records are written by the readers' own module in one commit: what the files of this chapter held before is noted here, for the Undo.
  await Promise.all(structure.readerEvaluationFiles.filter((file) => file.path.includes(`/${target.chapterId}/`)).map(async (file) => notePriorState(file.path, file.content ?? await optionalRepositoryRead(() => loadFileContent(input.token, input.book.owner, input.book.repo, inBook(input.book, file.path), input.branch)))));
  const result = await runReaderEvaluations({ token: input.token, book: input.book, branch: input.branch, structure, settings: input.settings, accountScope: input.accountScope, target, readers: selected, depth: /\b(deep|approfondit)\b/.test(lower) ? "deep" : "brief", includeContext: true, concurrency: 2, signal: input.signal, remoteHeadSha, onProgress: (progress) => input.onText?.(`**${progress.readerName}**: ${progress.status} (${progress.completed}/${progress.total})`) });
  for (const path of result.changedPaths) notePriorState(path, null);
  return mutationMessage(`${t("readers.completed", { count: result.completed.length, failed: result.failed.length ? t("readers.failed", { count: result.failed.length }) : "" })}\n\n${result.completed.map((record) => `- **${record.readerName}**: ${record.score ?? "-"}/10 — \`${record.path}\``).join("\n")}`, result.changedPaths);
}

export function readerEvaluationPrefixes(target: ReaderEvaluationTarget): string[] {
  if (target.type === "chapter") return [`evaluations/readers/chapters/${target.chapterId}/`];
  const kind = target.type === "paragraph" ? "paragraphs" : "selections";
  return [`evaluations/readers/${kind}/${target.chapterId}/${target.paragraphId ?? "chapter"}/`];
}

export async function summarizeReaderEvaluationsFromPrompt(input: PromptInput & { book: BookEntry; branch: string; token: string }): Promise<AssistantMessage> {
  const structure = input.context.structure;
  const t = writerText(input);
  if (!structure) return makeAssistantMessage("assistant", t("noBook"));
  const unresolved = unresolvedTargetMessage(input);
  if (unresolved) return unresolved;
  const remoteHeadSha = await resolveRepositoryHeadForMutation(input);
  const target = await evaluationTargetFromContext(input);
  if (!target) return makeAssistantMessage("assistant", t("readers.noTarget"));
  const hash = await hashReaderSource(target.text);
  const prefixes = readerEvaluationPrefixes(target);
  const records = await Promise.all(structure.readerEvaluationFiles.filter((file) => prefixes.some((prefix) => file.path.startsWith(prefix))).map(async (file) => {
    const raw = file.content ?? await optionalRepositoryRead(() => loadFileContent(input.token, input.book.owner, input.book.repo, inBook(input.book, file.path), input.branch)) ?? "";
    return raw ? parseReaderEvaluation(file.path, raw, hash) : null;
  }));
  const seen = new Set<string>();
  const latest = records
    .filter((record): record is ReaderEvaluationRecord => record !== null)
    .filter((record) => record.status === "completed" && record.readerId !== "summary" && !record.stale)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .filter((record) => !seen.has(record.readerId) && Boolean(seen.add(record.readerId)));
  if (latest.length < 2) return makeAssistantMessage("assistant", t("readers.needTwo"));
  const summary = await generateReaderEvaluationSummary({ token: input.token, book: input.book, branch: input.branch, settings: input.settings, accountScope: input.accountScope, target, evaluations: latest, language: structure.language, signal: input.signal, remoteHeadSha });
  return mutationMessage(`${t("readers.summarySaved", { path: summary.path })}\n\n${summary.body}`, [summary.path]);
}

export async function openReaderEvaluationsFromContext(input: PromptInput & { book: BookEntry }): Promise<AssistantMessage> {
  const t = writerText(input);
  const unresolved = unresolvedTargetMessage(input);
  if (unresolved) return unresolved;
  const chapterResolution = chapterTargetResolution(input);
  const paragraphResolution = paragraphTargetResolution(input);
  if (chapterResolution.explicit || paragraphResolution.explicit) {
    const chapter = chapterResolution.value;
    if (!chapter) return makeAssistantMessage("assistant", t("readers.noChapter"));
    const paragraph = paragraphResolution.value?.paragraph;
    const to = paragraph
      ? `/app/books/${input.book.id}/chapters/${chapter.slug}/paragraphs/${paragraph.number}/reader-evaluations`
      : `/app/books/${input.book.id}/chapters/${chapter.slug}/reader-evaluations`;
    return { id: crypto.randomUUID(), role: "assistant", text: t("readers.opening"), action: { kind: "navigate", to, label: t("readers.openingLabel") } };
  }
  const routeTarget = routeChapterTarget(input.context);
  if (routeTarget) {
    const base = `/app/books/${input.book.id}/chapters/${routeTarget.chapterId}`;
    const to = routeTarget.paragraphNum ? `${base}/paragraphs/${routeTarget.paragraphNum}/reader-evaluations` : `${base}/reader-evaluations`;
    return { id: crypto.randomUUID(), role: "assistant", text: t("readers.opening"), action: { kind: "navigate", to, label: t("readers.openingLabel") } };
  }
  const chapter = resolveChapterFromPrompt(input);
  if (!chapter) return makeAssistantMessage("assistant", t("readers.noChapter"));
  const paragraph = resolveParagraphFromPrompt(input);
  const to = paragraph
    ? `/app/books/${input.book.id}/chapters/${chapter.slug}/paragraphs/${paragraph.paragraph.number}/reader-evaluations`
    : `/app/books/${input.book.id}/chapters/${chapter.slug}/reader-evaluations`;
  return { id: crypto.randomUUID(), role: "assistant", text: t("readers.opening"), action: { kind: "navigate", to, label: t("readers.openingLabel") } };
}
