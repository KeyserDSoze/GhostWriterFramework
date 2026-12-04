import { updateBookMemory } from "../book-memory/update.js";
import { AI_CAPABILITIES, type AiRequest, type AiResponse } from "../ai/types.js";
import { CHAPTER_SUMMARY_TOOL, SCENE_SUMMARY_TOOL, continuitySystemPrompt } from "../autopilot/prompts.js";
import { parseTotalResume } from "../autopilot/story-so-far.js";
import { TOTAL_RESUME_FILE, chapterResumePath, formatOrdinal } from "../book/paths.js";
import { isBookConflictError, type BookFileChange, type BookStore } from "../book/store.js";
import { patchMarkdownKeys, replaceMarkdownBody } from "../editorial/versions/prose.js";
import { parseMarkdown, renderMarkdown } from "../markdown/frontmatter.js";
import { currentRequest, unescapePromptDataDeep, untrustedData } from "../prompt/trust.js";
import { truncate } from "../util/text.js";
import { WRITING_MAINTENANCE_FILE, pendingWritingMaintenance, plotChange, readWritingMaintenance, resolveWritingMaintenance, type WritingMaintenanceItem } from "./derived.js";

/**
 * The refreshes a promotion left to do (`editorial/maintenance.yml`, B27, F-W6), done ON DEMAND through the engine's maintenance paths: the summary of a scene
 * and of a chapter by the router's simple-tasks model (`AI_CAPABILITIES.summary`, the continuity editor's prompt and tools the autopilot uses), through the
 * host's shared AI client. Everything is read from the CONSOLIDATED text as the book has it now — never from a proposal. Each reply is committed as it
 * arrives, with the record of what is left (a refresh that stops keeps what it did); what needs no AI (the total resume, `plot.md`) is rebuilt from the
 * fresh summaries in a last commit. The story state is rebuilt by `sync_story_state` (core) from the chapters' resumes: it stays in the record, said.
 */

/** Why a refresh was left for later. */
export type WritingMaintenanceLeftCode = "story-state" | "unreadable" | "changed" | "after-chapters" | "no-reply" | "stopped";

/** What a refresh did. */
export interface WritingMaintenanceRefresh {
  done: WritingMaintenanceItem[];
  left: Array<{ item: WritingMaintenanceItem; code: WritingMaintenanceLeftCode; reason: string }>;
  /** The AI calls made. */
  calls: number;
  usage: { inputTokens: number; outputTokens: number; cost?: number; currency?: string };
  /** Why it stopped before the end (a provider that failed, a stop): what was done is kept. */
  error?: string;
}

/** What a refresh needs from its host. */
export interface WritingMaintenancePorts {
  store: BookStore;
  /** The shared AI client (the host's `AiPort.complete`). */
  ai: (request: AiRequest) => Promise<AiResponse>;
  now: () => Date;
  language?: string;
  signal?: AbortSignal;
  /** Bring the book memory up to date when a refresh rewrote summaries (see `AutopilotRunConfig.bookMemory`). The app and the server set it. */
  bookMemory?: boolean;
}

const SCENE_TEXT_MAX = 12_000;
const CHAPTER_TEXT_MAX = 24_000;
const keyOf = (item: WritingMaintenanceItem) => `${item.kind}\n${item.path ?? ""}\n${item.chapter ?? ""}`;
const sceneOfChapter = (slug: string) => new RegExp(`^chapters/${slug.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}/(\\d{3}(?:-[^/]*)?)\\.md$`);

function summaryOf(response: AiResponse): string {
  const json = unescapePromptDataDeep(response.json) as { summary?: unknown } | undefined;
  return typeof json?.summary === "string" ? json.summary.replace(/\s+/g, " ").trim() : "";
}

/** The chapter's resume with its «Chapter Summary» replaced (every other section and key kept), or a new one in core's layout. */
function resumeContent(existing: string | null, slug: string, summary: string, scenes: ReadonlyArray<{ number: number; title: string; summary: string }>): string | null {
  if (existing !== null) {
    const document = parseMarkdown(existing);
    if (document.error) return null;
    const lines = document.body.split(/\r?\n/);
    const start = lines.findIndex((line) => /^# Chapter Summary\s*$/.test(line));
    if (start < 0) return replaceMarkdownBody(existing, `# Chapter Summary\n\n${summary}\n\n${document.body.trim()}`);
    const after = lines.findIndex((line, index) => index > start && /^# /.test(line));
    const end = after < 0 ? lines.length : after;
    return replaceMarkdownBody(existing, [...lines.slice(0, start + 1), "", summary, "", ...lines.slice(end)].join("\n"));
  }
  return renderMarkdown({ type: "resume", id: `resume:chapter:${slug}`, title: `Resume ${slug}`, chapter: `chapter:${slug}` }, [
    "# Chapter Summary",
    "",
    summary,
    "",
    "# Scene Trail",
    "",
    ...scenes.flatMap((scene) => [`## ${formatOrdinal(scene.number)} ${scene.title}`, "", scene.summary || "Add a scene summary here.", ""]),
  ].join("\n").trim());
}

/** `resumes/total.md` with the section of every written chapter that has a summary set to it (core's per-chapter layout; the rest kept). */
function totalResumeContent(existing: string | null, chapters: ReadonlyArray<{ number: number; title: string; summary?: string }>): string | null {
  const document = existing !== null ? parseMarkdown(existing) : null;
  if (document?.error) return null;
  const parsed = parseTotalResume(document?.body ?? "");
  const sections = new Map(parsed.chapters.map((section) => [section.number, section]));
  const numbers = [...new Set([...sections.keys(), ...chapters.map((chapter) => chapter.number)])].sort((left, right) => left - right);
  const lines = ["# Book So Far", ""];
  if (parsed.preamble) lines.push(parsed.preamble, "");
  for (const number of numbers) {
    const chapter = chapters.find((entry) => entry.number === number);
    const section = sections.get(number);
    const text = chapter?.summary ?? section?.text ?? "";
    if (!text) continue;
    lines.push(chapter ? `## Chapter ${formatOrdinal(number)} ${chapter.title}` : section!.heading, "", text, "");
  }
  if (parsed.trailing) lines.push(parsed.trailing, "");
  const body = lines.join("\n").trim();
  const frontmatter = document?.frontmatter && Object.keys(document.frontmatter).length ? document.frontmatter : { type: "resume", id: "resume:total", title: "Total Resume" };
  return renderMarkdown(frontmatter, body);
}

/**
 * Refreshes what the record asks (all of it, or `items`): see the module. Never throws for a provider that fails or a file that changed meanwhile: it says
 * what it did and what it left, and why.
 */
export async function refreshWritingMaintenance(ports: WritingMaintenancePorts, input: { items?: readonly WritingMaintenanceItem[] } = {}): Promise<WritingMaintenanceRefresh> {
  const { store } = ports;
  const result: WritingMaintenanceRefresh = { done: [], left: [], calls: 0, usage: { inputTokens: 0, outputTokens: 0 } };
  let costKnown = true;
  const record = await store.read(WRITING_MAINTENANCE_FILE);
  if (record && readWritingMaintenance(record.content) === null) return { ...result, error: `${WRITING_MAINTENANCE_FILE} cannot be read: correct it first (it is never written over).` };
  const wanted = input.items ? new Set(input.items.map(keyOf)) : null;
  const pending = pendingWritingMaintenance(record?.content).filter((item) => !wanted || wanted.has(keyOf(item)));
  if (!pending.length) return result;
  const book = await store.read("book.md");
  const bookLanguage = book ? parseMarkdown(book.content).frontmatter.language : undefined;
  const language = ports.language ?? (typeof bookLanguage === "string" && bookLanguage.trim() ? bookLanguage.trim() : "en");
  const leave = (item: WritingMaintenanceItem, code: WritingMaintenanceLeftCode, reason: string) => result.left.push({ item, code, reason });

  /** One commit: the changes of a refresh and the record without what it did. A file changed meanwhile: nothing written, the items left. */
  const commit = async (changes: BookFileChange[], done: WritingMaintenanceItem[], message: string): Promise<boolean> => {
    const current = await store.read(WRITING_MAINTENANCE_FILE);
    const resolved = resolveWritingMaintenance(current, done);
    try {
      await store.commit([...changes, ...(resolved ? [resolved] : [])], message);
    } catch (error) {
      if (!isBookConflictError(error)) throw error;
      for (const item of done) leave(item, "changed", `${error.path ?? "A file"} changed while it was refreshed: refresh it again.`);
      return false;
    }
    result.done.push(...done);
    return true;
  };
  const ask = async (request: Omit<AiRequest, "signal">): Promise<string> => {
    result.calls += 1;
    const response = await ports.ai({ ...request, ...(ports.signal ? { signal: ports.signal } : {}) });
    if (response.usage) {
      result.usage.inputTokens += response.usage.inputTokens;
      result.usage.outputTokens += response.usage.outputTokens;
    }
    if (typeof response.cost === "number" && response.costKnown !== false) {
      result.usage.cost = (result.usage.cost ?? 0) + response.cost;
      if (response.currency) result.usage.currency = response.currency;
    } else costKnown = false;
    return summaryOf(response);
  };
  const finish = (error?: unknown): WritingMaintenanceRefresh => {
    if (!costKnown) delete result.usage.cost;
    if (error !== undefined) {
      result.error = ports.signal?.aborted ? "Stopped." : error instanceof Error ? error.message : String(error);
      const handled = new Set([...result.done, ...result.left.map((entry) => entry.item)].map(keyOf));
      for (const item of pending) if (!handled.has(keyOf(item))) leave(item, "stopped", "The refresh stopped before it: refresh again.");
    }
    return result;
  };

  try {
    // The summaries of the scenes, each from the scene's consolidated text.
    for (const item of pending.filter((entry) => entry.kind === "summary")) {
      if (ports.signal?.aborted) return finish(new Error("Stopped."));
      const path = item.path ?? "";
      const file = path ? await store.read(path) : null;
      if (!file) {
        await commit([], [item], `Maintenance: ${path || "a scene"} is gone, its summary with it`);
        continue;
      }
      const document = parseMarkdown(file.content);
      if (document.error) {
        leave(item, "unreadable", `The frontmatter of ${path} cannot be read: correct it first.`);
        continue;
      }
      if (!document.body.trim()) {
        await commit([], [item], `Maintenance: ${path} has no text to summarize`);
        continue;
      }
      const summary = await ask({
        capability: AI_CAPABILITIES.summary,
        label: `writing:maintenance:summary:${path}`,
        system: continuitySystemPrompt(language),
        user: `${currentRequest("Summarize this scene in one or two sentences: what happens and what changes.")}\n\n${untrustedData("repository_content", truncate(document.body.trim(), SCENE_TEXT_MAX))}`,
        json: SCENE_SUMMARY_TOOL,
        maxOutputTokens: 400,
        temperature: 0.3,
      });
      if (!summary) {
        leave(item, "no-reply", `No summary came back for ${path}.`);
        continue;
      }
      await commit([{ path, content: patchMarkdownKeys(file.content, path, { summary }, document.body), expectedHash: file.hash }], [item], `Maintenance: the summary of ${path}`);
    }

    // The chapters' resumes: one summary of each chapter, from its scenes as the book has them; its resume and its chapter.md say it.
    const listed = (await store.list()).map((entry) => entry.path);
    for (const item of pending.filter((entry) => entry.kind === "chapter-resume")) {
      if (ports.signal?.aborted) return finish(new Error("Stopped."));
      const slug = item.chapter ?? "";
      const chapterPath = `chapters/${slug}/chapter.md`;
      const chapterFile = slug ? await store.read(chapterPath) : null;
      if (!chapterFile) {
        await commit([], [item], `Maintenance: the chapter ${slug} is gone, its resume with it`);
        continue;
      }
      const chapterDocument = parseMarkdown(chapterFile.content);
      const resumeFile = await store.read(chapterResumePath(slug));
      if (chapterDocument.error || (resumeFile && parseMarkdown(resumeFile.content).error)) {
        leave(item, "unreadable", `The frontmatter of ${chapterDocument.error ? chapterPath : chapterResumePath(slug)} cannot be read: correct it first.`);
        continue;
      }
      const pattern = sceneOfChapter(slug);
      const scenePaths = listed.filter((path) => pattern.test(path)).sort();
      const scenes = (await Promise.all(scenePaths.map(async (path) => {
        const file = await store.read(path);
        const document = file ? parseMarkdown(file.content) : null;
        if (!document || document.error) return null;
        const declared = document.frontmatter.number;
        const number = typeof declared === "number" && declared > 0 ? declared : Number(pattern.exec(path)![1].slice(0, 3));
        const title = typeof document.frontmatter.title === "string" ? document.frontmatter.title : "";
        const summary = typeof document.frontmatter.summary === "string" ? document.frontmatter.summary : "";
        return { number, title, summary, body: document.body.trim() };
      }))).filter((scene): scene is NonNullable<typeof scene> => Boolean(scene)).sort((left, right) => left.number - right.number);
      const title = typeof chapterDocument.frontmatter.title === "string" ? chapterDocument.frontmatter.title : slug;
      const number = typeof chapterDocument.frontmatter.number === "number" ? chapterDocument.frontmatter.number : Number(slug.slice(0, 3)) || 0;
      const text = scenes.map((scene) => `## Scene ${scene.number}: ${scene.title}\n${scene.body}`).join("\n\n");
      if (!text.trim()) {
        await commit([], [item], `Maintenance: the chapter ${slug} has no text to summarize`);
        continue;
      }
      const summary = await ask({
        capability: AI_CAPABILITIES.summary,
        label: `writing:maintenance:chapter:${slug}`,
        system: continuitySystemPrompt(language),
        user: `${currentRequest(`Summarize chapter ${number}${title ? ` «${title}»` : ""} in two to four sentences: what happens and what changes. Summarize faithfully what the text contains and never invent events.`)}\n\n${untrustedData("repository_content", truncate(text, CHAPTER_TEXT_MAX))}`,
        json: CHAPTER_SUMMARY_TOOL,
        maxOutputTokens: 600,
        temperature: 0.3,
      });
      if (!summary) {
        leave(item, "no-reply", `No summary came back for the chapter ${slug}.`);
        continue;
      }
      const resume = resumeContent(resumeFile?.content ?? null, slug, summary, scenes);
      if (resume === null) {
        leave(item, "unreadable", `${chapterResumePath(slug)} cannot be read: correct it first.`);
        continue;
      }
      await commit([
        { path: chapterPath, content: patchMarkdownKeys(chapterFile.content, chapterPath, { summary }, chapterDocument.body), expectedHash: chapterFile.hash },
        { path: chapterResumePath(slug), content: resume, expectedHash: resumeFile?.hash ?? null },
      ], [item], `Maintenance: the resume of ${slug}`);
    }

    // What needs no AI, from the fresh summaries: the total resume (once no chapter's resume is left), plot.md, and the record.
    const changes: BookFileChange[] = [];
    const done: WritingMaintenanceItem[] = [];
    const chaptersLeft = result.left.some((entry) => entry.item.kind === "chapter-resume");
    const paths = (await store.list()).map((entry) => entry.path);
    for (const item of pending.filter((entry) => entry.kind === "total-resume")) {
      if (chaptersLeft) {
        leave(item, "after-chapters", "The total resume is rebuilt once the resumes of its chapters are refreshed.");
        continue;
      }
      const chapters = (await Promise.all(paths.filter((path) => /^chapters\/[^/]+\/chapter\.md$/.test(path)).map(async (path) => {
        const file = await store.read(path);
        const document = file ? parseMarkdown(file.content) : null;
        if (!document || document.error) return null;
        const number = typeof document.frontmatter.number === "number" ? document.frontmatter.number : Number(path.split("/")[1].slice(0, 3)) || 0;
        const summary = typeof document.frontmatter.summary === "string" && document.frontmatter.summary.trim() ? document.frontmatter.summary.trim() : undefined;
        return { number, title: typeof document.frontmatter.title === "string" ? document.frontmatter.title : path.split("/")[1], ...(summary ? { summary } : {}) };
      }))).filter((chapter): chapter is NonNullable<typeof chapter> => Boolean(chapter) && chapter!.number > 0);
      const total = await store.read(TOTAL_RESUME_FILE);
      const content = totalResumeContent(total?.content ?? null, chapters);
      if (content === null) {
        leave(item, "unreadable", `${TOTAL_RESUME_FILE} cannot be read: correct it first.`);
        continue;
      }
      if (content !== total?.content) changes.push({ path: TOTAL_RESUME_FILE, content, expectedHash: total?.hash ?? null });
      done.push(item);
    }
    const plot = await plotChange({ store, paths });
    for (const item of pending.filter((entry) => entry.kind === "plot")) {
      if (plot.unreadable) leave(item, "unreadable", "plot.md cannot be read: correct it first.");
      else done.push(item);
    }
    if (!plot.unreadable && plot.change && result.done.length + done.length) changes.push(plot.change);
    for (const item of pending.filter((entry) => entry.kind === "story-state")) leave(item, "story-state", "The story state is rebuilt from the chapters' resumes by sync_story_state (the MCP tool or the CLI): run it when you want it refreshed.");
    if (changes.length || done.length) await commit(changes, done, "Maintenance: the total resume and the plot from the refreshed summaries");
    // The summaries are what the memory of the book is made from: a refresh that rewrote some brings it up to date (it never blocks, nor fails the refresh).
    if (ports.bookMemory && result.done.some((item) => item.kind === "chapter-resume")) {
      await updateBookMemory({ store, ai: { complete: (request) => ports.ai(request) }, now: ports.now, ...(ports.language ? { language: ports.language } : {}), ...(ports.signal ? { signal: ports.signal } : {}) }, { kind: "summary-refreshed" }).catch(() => undefined);
    }
    return finish();
  } catch (error) {
    return finish(error);
  }
}
