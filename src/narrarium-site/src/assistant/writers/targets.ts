import { type AssistantMessage } from "@/assistant/store";
import { type CanonContextCandidate, selectMentionedCanonFiles } from "@/assistant/canonContext";
import { type LoadedWriterContext } from "@/assistant/context";
import { generatedNameLabel } from "@/lib/fallbackTitle";
import { loadFileContent, slugToTitle } from "@/github/githubClient";
import { optionalRepositoryRead } from "@/repository/repositoryError";
import { resolveChapterTarget, resolveParagraphTarget } from "@/assistant/targetRules";
import { type PromptInput } from "./promptInput";
import { makeAssistantMessage } from "./messages";
import { parseMarkdown } from "./markdown";

// ─── Local utility tools (no LLM) ────────────────────────────────────────────

export type CanonSectionKey = "characters" | "locations" | "factions" | "items" | "secrets" | "timelines";

export function slugFromPath(path: string): string {
  return path.split("/").pop()?.replace(/\.md$/, "") ?? path;
}

export function canonList(structure: NonNullable<LoadedWriterContext["structure"]>, section: CanonSectionKey) {
  return structure[section];
}

/** Best-effort match of a canon file by a name/slug mentioned in the prompt. */
export function findCanonFileByPrompt<T extends { path: string; name?: string }>(files: T[], prompt: string): T | null {
  const lower = prompt.toLowerCase();
  let best: { file: T; len: number } | null = null;
  for (const file of files) {
    // A file with no name of its own is listed as "Character" or "Secret": that says what it is, not who, so it is never a match.
    const generic = generatedNameLabel(slugFromPath(file.path));
    const candidates = [file.name, slugToTitle(slugFromPath(file.path)), slugFromPath(file.path).replace(/-/g, " ")]
      .filter((value): value is string => Boolean(value && value.length >= 3 && value !== generic));
    for (const candidate of candidates) {
      const needle = candidate.toLowerCase();
      if (lower.includes(needle) && (!best || needle.length > best.len)) best = { file, len: needle.length };
    }
  }
  return best?.file ?? null;
}

/** What the model that called the tool said to focus on, as a line after the author's words (empty when it said nothing). */
export function focusOf(input: PromptInput): string {
  return input.toolArgs?.focus ? `\n${input.toolArgs.focus}` : "";
}

export function chapterTargetResolution(input: PromptInput) {
  return resolveChapterTarget(input.toolArgs?.chapter || input.prompt, input.context.structure?.chapters ?? [], input.context.chapter);
}

export function resolveChapterFromPrompt(input: PromptInput): NonNullable<LoadedWriterContext["chapter"]> | null {
  return chapterTargetResolution(input).value;
}

export function resolvedMutationChapter(input: PromptInput): { chapter: NonNullable<LoadedWriterContext["chapter"]> | null; error: AssistantMessage | null } {
  const error = unresolvedTargetMessage(input);
  if (error) return { chapter: null, error };
  const resolution = chapterTargetResolution(input);
  return { chapter: resolution.value, error: null };
}

export function paragraphTargetResolution(input: PromptInput) {
  return resolveParagraphTarget(input.toolArgs?.paragraph || input.prompt, chapterTargetResolution(input), input.context.chapter, input.context.paragraph);
}

export function resolveParagraphFromPrompt(input: PromptInput): { chapter: NonNullable<LoadedWriterContext["chapter"]>; paragraph: NonNullable<LoadedWriterContext["paragraph"]> } | null {
  return paragraphTargetResolution(input).value;
}

export function unresolvedTargetMessage(input: PromptInput): AssistantMessage | null {
  const paragraph = paragraphTargetResolution(input);
  if (paragraph.explicit && !paragraph.value) {
    return makeAssistantMessage("assistant", paragraph.status === "ambiguous"
      ? `The paragraph target “${paragraph.reference ?? input.prompt}” is ambiguous. Specify its chapter and exact number or title.`
      : `I could not find the requested paragraph “${paragraph.reference ?? input.prompt}”. No current paragraph or chapter was used instead.`);
  }
  const chapter = chapterTargetResolution(input);
  if (chapter.explicit && !chapter.value) {
    return makeAssistantMessage("assistant", chapter.status === "ambiguous"
      ? `The chapter target “${chapter.reference ?? input.prompt}” is ambiguous. Specify its exact number or title.`
      : `I could not find the requested chapter “${chapter.reference ?? input.prompt}”. No current chapter was used instead.`);
  }
  return null;
}

/** Resolve the "current file" for generic body/frontmatter tools. */
export function currentFilePath(input: PromptInput): { path: string; title: string } | null {
  if (unresolvedTargetMessage(input)) return null;
  const paragraph = resolveParagraphFromPrompt(input);
  if (paragraph) return { path: paragraph.paragraph.path, title: paragraph.paragraph.title };
  if (input.context.route.kind === "canon") {
    const path = resolveCanonPathFromRoute(input);
    if (path) return { path, title: slugToTitle(slugFromPath(path)) };
  }
  const chapter = resolveChapterFromPrompt(input);
  if (chapter) return { path: `${chapter.path}/chapter.md`, title: chapter.title };
  return null;
}

export function resolveCanonPathFromRoute(input: PromptInput): string | null {
  const route = input.context.route;
  if (route.kind !== "canon") return null;
  const structure = input.context.structure;
  if (!structure) return null;
  const map: Record<string, CanonSectionKey> = {
    characters: "characters", locations: "locations", factions: "factions",
    items: "items", secrets: "secrets", timelines: "timelines",
  };
  const section = map[route.section];
  if (!section) return null;
  return canonList(structure, section).find((file) => slugFromPath(file.path) === route.slug)?.path ?? null;
}

export async function resolveTargetBody(input: PromptInput, token: string): Promise<{ kind: string; title: string; body: string } | null> {
  if (unresolvedTargetMessage(input)) return null;
  const book = input.context.book;
  const branch = input.branch;
  if (!book || !branch || !token) return null;
  const paragraph = resolveParagraphFromPrompt(input);
  if (paragraph) {
    const raw = await loadFileContent(token, book.owner, book.repo, paragraph.paragraph.path, branch);
    const { body } = parseMarkdown(raw);
    if (body.trim()) return { kind: "paragraph", title: paragraph.paragraph.title, body: await appendRelatedCanon(input, token, `${input.prompt}\n${body.trim()}`, body.trim()) };
  }
  const wantsChapter = /\b(capitolo|chapter)\b/.test(input.prompt.toLowerCase());
  if (wantsChapter || (!paragraph && input.context.chapter)) {
    const chapter = resolveChapterFromPrompt(input);
    if (chapter) {
      const intro = await loadFileContent(token, book.owner, book.repo, `${chapter.path}/chapter.md`, branch);
      const paragraphs = await Promise.all(chapter.paragraphs.map((entry) => loadFileContent(token, book.owner, book.repo, entry.path, branch)));
      const body = [intro, ...paragraphs].map((raw) => parseMarkdown(raw).body.trim()).filter(Boolean).join("\n\n");
      if (body.trim()) return { kind: "chapter", title: chapter.title, body: await appendRelatedCanon(input, token, `${input.prompt}\n${body.trim()}`, body.trim()) };
    }
  }
  return null;
}

export async function appendRelatedCanon(input: PromptInput, token: string, sourceText: string, body: string): Promise<string> {
  const structure = input.context.structure;
  const book = input.context.book;
  const branch = input.branch;
  if (!structure || !book || !branch) return body;
  const sections = ["characters", "locations", "factions", "items", "timelines"] as const;
  const candidates: CanonContextCandidate[] = sections.flatMap((section) =>
    structure[section].map((file) => ({ path: file.path, name: file.name, section })),
  );
  const selected = selectMentionedCanonFiles(candidates, sourceText);
  if (!selected.length) return body;
  const loaded = await Promise.all(selected.map(async (entry) => {
    const raw = await optionalRepositoryRead(() => loadFileContent(token, book.owner, book.repo, entry.path, branch)) ?? "";
    if (!raw.trim()) return "";
    return `RELATED CANON (${entry.section}): ${entry.path}\n${raw.trim()}`;
  }));
  const related = loaded.filter(Boolean).join("\n\n---\n\n");
  return related ? `${body.trim()}\n\nRelated canon context:\n\n${related}` : body;
}

export function routeChapterTarget(context: LoadedWriterContext): { chapterId: string; paragraphNum?: string } | null {
  const route = context.route;
  if (!route || !("chapterId" in route)) return null;
  return { chapterId: route.chapterId, ...("paragraphNum" in route ? { paragraphNum: route.paragraphNum } : {}) };
}
