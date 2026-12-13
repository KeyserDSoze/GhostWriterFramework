import { z } from "zod";
import { chapterFilePath, outlineChapterPath, parseChapterFreeze, parseMarkdown } from "narrarium-engine";
import { chapterNumberFromSlug } from "@/lib/chapterSlug";
import { matchKey } from "@/lib/matchText";
import { toolData, toolRefused, type ScopedToolOutcome } from "@/assistant/scopedTools";
import { fieldRow, pageEditsRefusal, pageProposal, proposalHead, readPageFiles, withFrozenNotice, type CurrentFiles } from "@/assistant/pages/proposal";
import { parseEntryFile, renderEntryFile } from "@/assistant/pages/canon";
import { PAGE_TOOL } from "@/assistant/pages/registry";
import type { PageCapability, PageEnv, PageTool } from "@/assistant/pages/types";
import type { Chapter, Paragraph } from "@/types/book";

/**
 * The page of a chapter, and of a scene (a paragraph) of it, with the Copilot: it sees where the chapter stands (its title, its summary, its ghostwriter,
 * whether it is frozen, its Synopsis entry, its scenes with their size), reads what a scene sits between (the scenes before and after it, so that polishing it keeps
 * the story's continuity), and proposes changes to the chapter's title, summary and ghostwriter, reviewed before anything is written. Writing the prose itself stays
 * with the tools that own it (their style, their ghostwriter, their review, the frozen chapters); a change of a frozen chapter says that it is, and what happens
 * after it, as the author chose in the autopilot's Configuration. Nothing here shows a secret: the chapter's files are read by name, and only the fields named
 * here are shown.
 */

const PROMPT = [
  "The author is on the page of a chapter of the book, or of one scene (paragraph) of it: «this chapter», «this scene» and «here» mean it.",
  "To change the chapter's title, summary or ghostwriter, call propose_chapter_changes: the author reviews each field and applies it (a frozen chapter says so, and what will happen once the change is applied).",
  "To know where the chapter stands call read_chapter; before polishing, continuing or rewriting a scene call read_paragraph_context to keep the scenes around it consistent.",
  "The prose itself is written by the other tools (create-paragraph, rewrite-current-paragraph, generate-prose-proposal…), which choose the ghostwriter and ask the author to review. Write the names of characters, places, factions and items as plain text, never as links, and never reveal a secret before the chapter where it may be known.",
].join(" ");

const chapterRef = z.union([z.string().trim().min(1).max(200), z.number().int().min(1).max(100_000)]);
const sceneRef = z.union([z.string().trim().min(1).max(200), z.number().int().min(1).max(999)]);
const MAX_SCENES_READ = 40;

function routeSceneNumber(env: PageEnv): string | null {
  const route = env.context.route;
  return route && "paragraphNum" in route ? route.paragraphNum : null;
}

/** The chapter a request names (its number, its folder, its title), the page's when it names none; `null` when it is not in the book. */
export function findChapter(env: Pick<PageEnv, "structure" | "context">, ref?: string | number): Chapter | null {
  const chapters = env.structure.chapters;
  if (ref === undefined) {
    const route = env.context.route;
    const slug = route && "chapterId" in route ? route.chapterId : null;
    return slug ? chapters.find((chapter) => chapter.slug === slug) ?? null : null;
  }
  const text = String(ref).trim();
  const number = /^\d+$/.test(text) ? Number(text) : null;
  const key = matchKey(text);
  return chapters.find((chapter) => chapter.slug === text)
    ?? (number !== null ? chapters.find((chapter) => chapterNumberFromSlug(chapter.slug) === number) : undefined)
    ?? chapters.find((chapter) => matchKey(chapter.title) === key)
    ?? (key ? (chapters.filter((chapter) => matchKey(chapter.title).includes(key)).length === 1 ? chapters.find((chapter) => matchKey(chapter.title).includes(key)) : undefined) : undefined)
    ?? null;
}

function findScene(chapter: Chapter, ref: string | number | null | undefined): Paragraph | null {
  if (ref === null || ref === undefined) return null;
  const text = String(ref).trim();
  const number = /^\d+$/.test(text) ? Number(text) : null;
  const key = matchKey(text);
  return chapter.paragraphs.find((paragraph) => paragraph.number === text || paragraph.path === text)
    ?? (number !== null ? chapter.paragraphs.find((paragraph) => Number(paragraph.number) === number) : undefined)
    ?? chapter.paragraphs.find((paragraph) => matchKey(paragraph.title) === key)
    ?? null;
}

const words = (text: string): number => (text.trim() ? text.trim().split(/\s+/).length : 0);
const oneLine = (text: string, max: number): string => {
  const clean = text.replace(/\s+/g, " ").trim();
  return clean.length > max ? `${clean.slice(0, max - 1).trimEnd()}…` : clean;
};
const textOf = (value: unknown): string => (typeof value === "string" ? value.trim() : "");

interface ChapterFileFacts {
  title: string;
  summary: string;
  ghostwriter: string;
  status: string;
  frozen: string;
  unreadable: boolean;
}

/** What chapter.md says, only the fields named here (a chapter file may hold others that are not the Copilot's to show). */
export function chapterFacts(chapter: Chapter, raw: string | undefined): ChapterFileFacts {
  if (raw === undefined) return { title: chapter.title, summary: "", ghostwriter: chapter.ghostwriter ?? "", status: "", frozen: "", unreadable: false };
  const file = parseEntryFile(raw);
  const frontmatter = file.frontmatter;
  let frozen = "";
  try {
    const freeze = parseChapterFreeze(frontmatter.frozen).freeze;
    if (freeze) frozen = `frozen ${freeze.at} by ${freeze.by}`;
  } catch {
    frozen = "";
  }
  return { title: textOf(frontmatter.title) || chapter.title, summary: textOf(frontmatter.summary), ghostwriter: textOf(frontmatter.ghostwriter) || chapter.ghostwriter || "", status: textOf(frontmatter.status) || textOf(frontmatter.canon), frozen, unreadable: Boolean(file.unreadable) };
}

function synopsisEntry(raw: string | undefined): string {
  if (!raw) return "";
  try {
    const parsed = parseMarkdown(raw);
    const title = textOf(parsed.frontmatter.title);
    return [title ? `title «${title}»` : "", oneLine(parsed.body, 400)].filter(Boolean).join(": ");
  } catch {
    return "";
  }
}

async function describeChapter(env: PageEnv, chapter: Chapter, openScene: string | null, withScenes: boolean): Promise<string> {
  const number = chapterNumberFromSlug(chapter.slug);
  const scenes = chapter.paragraphs.slice(0, MAX_SCENES_READ);
  const paths = [chapterFilePath(chapter.slug), ...(number !== null ? [outlineChapterPath(number)] : []), ...(withScenes ? scenes.map((scene) => scene.path) : [])];
  const files = await readPageFiles(env, paths);
  const raw = files.get(chapterFilePath(chapter.slug))?.content;
  const facts = chapterFacts(chapter, raw);
  const defaultGhostwriter = env.structure.ghostwriter || "";
  const lines = [
    `Chapter ${number ?? chapter.slug} «${facts.title}» (${chapter.path})`,
    `- ghostwriter: ${facts.ghostwriter ? `${facts.ghostwriter} (this chapter's own)` : `${defaultGhostwriter || "none"} (the book's default)`}`,
    `- summary: ${facts.summary ? oneLine(facts.summary, 400) : "none yet"}`,
    `- status: ${[facts.status, facts.frozen || "not frozen"].filter(Boolean).join("; ")}`,
    `- resume: ${chapter.hasResume ? "written" : "not written"}; evaluation: ${chapter.hasEvaluation ? "written" : "not written"}`,
  ];
  if (facts.unreadable) lines.push("- chapter.md has a frontmatter that cannot be read: it is never written over by the Copilot.");
  const entry = number !== null ? synopsisEntry(files.get(outlineChapterPath(number))?.content) : "";
  if (entry) lines.push(`- Synopsis entry: ${entry}`);
  lines.push(`Scenes: ${chapter.paragraphs.length}${chapter.paragraphs.length > MAX_SCENES_READ ? ` (the first ${MAX_SCENES_READ} are listed)` : ""}.`);
  if (withScenes) {
    for (const scene of scenes) {
      const body = files.get(scene.path)?.content;
      const size = body ? `${words(parseMarkdown(body).body)} words` : "size unknown";
      lines.push(`- ${scene.number} «${scene.title}» · ${size}${scene.ghostwriter ? ` · ghostwriter ${scene.ghostwriter}` : ""}${openScene === scene.number ? " · open on the page" : ""}`);
    }
  }
  return lines.join("\n");
}

const readChapter: PageTool = {
  id: "read_chapter",
  description: "where a chapter stands: this page's, or another by its number, its folder or its title (its title, summary, ghostwriter, whether it is frozen, resume and evaluation, its entry in the Synopsis and its scenes with their size; no prose)",
  args: '{"chapter"?:"3"}',
  schema: z.object({ chapter: chapterRef.optional() }).strict() as never,
  async run(args: { chapter?: string | number }, env: PageEnv): Promise<ScopedToolOutcome> {
    const chapter = findChapter(env, args.chapter);
    if (!chapter) return toolData("read_chapter", `No chapter is ${args.chapter === undefined ? "open on this page" : `called «${args.chapter}»`}. The book has: ${env.structure.chapters.slice(0, 60).map((item) => `${chapterNumberFromSlug(item.slug) ?? item.slug} «${item.title}»`).join(", ") || "no chapter yet"}.`);
    return toolData("read_chapter", await describeChapter(env, chapter, routeSceneNumber(env), true));
  },
};

/** The summary of a scene for the one next to it: its own summary when its file has one, else its first words. */
function sceneGist(raw: string | undefined): string {
  if (!raw) return "(cannot be read)";
  const parsed = parseMarkdown(raw);
  return oneLine(textOf(parsed.frontmatter.summary) || parsed.body, 320) || "(empty)";
}

const readSceneContext: PageTool = {
  id: "read_paragraph_context",
  description: "what a scene sits between: the scene open on this page, or another of the chapter by its number, with the summary of the scene before it and of the one after it and the chapter's summary and Synopsis entry; use it before polishing, continuing or rewriting a scene. Never a later chapter",
  args: '{"paragraph"?:"2"}',
  schema: z.object({ paragraph: sceneRef.optional() }).strict() as never,
  async run(args: { paragraph?: string | number }, env: PageEnv): Promise<ScopedToolOutcome> {
    const chapter = findChapter(env);
    if (!chapter) return toolData("read_paragraph_context", "No chapter is open on this page: open a scene first, or ask with read_chapter.");
    const scene = findScene(chapter, args.paragraph ?? routeSceneNumber(env));
    if (!scene) return toolData("read_paragraph_context", `No scene is ${args.paragraph === undefined ? "open on this page" : `numbered «${args.paragraph}»`} in chapter ${chapter.slug}. It has: ${chapter.paragraphs.map((item) => `${item.number} «${item.title}»`).join(", ") || "no scene"}.`);
    const index = chapter.paragraphs.indexOf(scene);
    const before = chapter.paragraphs[index - 1];
    const after = chapter.paragraphs[index + 1];
    const number = chapterNumberFromSlug(chapter.slug);
    const files = await readPageFiles(env, [scene.path, chapterFilePath(chapter.slug), ...(number !== null ? [outlineChapterPath(number)] : []), ...(before ? [before.path] : []), ...(after ? [after.path] : [])]);
    const facts = chapterFacts(chapter, files.get(chapterFilePath(chapter.slug))?.content);
    const sceneRaw = files.get(scene.path)?.content;
    const entry = number !== null ? synopsisEntry(files.get(outlineChapterPath(number))?.content) : "";
    return toolData("read_paragraph_context", [
      `Scene ${scene.number} «${scene.title}» of chapter ${number ?? chapter.slug} «${facts.title}» (${scene.path}): ${sceneRaw ? `${words(parseMarkdown(sceneRaw).body)} words` : "cannot be read"}; scene ${index + 1} of ${chapter.paragraphs.length}.`,
      facts.summary ? `Chapter summary: ${oneLine(facts.summary, 400)}` : "",
      entry ? `Synopsis entry of the chapter: ${entry}` : "",
      before ? `Before (${before.number} «${before.title}»): ${sceneGist(files.get(before.path)?.content)}` : "It is the first scene of the chapter.",
      after ? `After (${after.number} «${after.title}»): ${sceneGist(files.get(after.path)?.content)}` : "It is the last scene of the chapter.",
    ].filter(Boolean).join("\n"));
  },
};

export const chapterChangesSchema = z.object({
  summary: z.string().max(2_000).optional(),
  chapter: chapterRef.optional(),
  set: z.object({
    title: z.string().trim().min(1).max(200).optional(),
    summary: z.union([z.string().max(2_000), z.null()]).optional(),
    ghostwriter: z.union([z.string().trim().max(100), z.null()]).optional(),
  }).strict().refine((set) => Object.keys(set).length > 0, { message: "set has nothing to change" }),
}).strict();
type ChapterChanges = z.infer<typeof chapterChangesSchema>;

/** The chapter.md after the changes, and one row for every field it has, before and after. */
export function planChapterChanges(input: { chapter: Chapter; raw: string | null; ghostwriters: ReadonlyArray<{ slug: string; name?: string }>; changes: ChapterChanges["set"]; italian: boolean }): { content: string; rows: ReturnType<typeof fieldRow>[]; problems: string[]; unreadable: boolean } {
  const problems: string[] = [];
  const file = input.raw === null
    ? { frontmatter: { type: "chapter", id: `chapter:${input.chapter.slug}`, title: input.chapter.title } as Record<string, unknown>, body: "" }
    : parseEntryFile(input.raw);
  if (input.raw !== null && "unreadable" in file && file.unreadable) return { content: "", rows: [], problems, unreadable: true };
  const frontmatter = { ...file.frontmatter };
  if (input.changes.title !== undefined) frontmatter.title = input.changes.title;
  if (input.changes.summary !== undefined) {
    if (input.changes.summary === null || !input.changes.summary.trim()) delete frontmatter.summary;
    else frontmatter.summary = input.changes.summary.trim();
  }
  if (input.changes.ghostwriter !== undefined) {
    const wanted = input.changes.ghostwriter?.trim();
    if (!wanted) delete frontmatter.ghostwriter;
    else {
      const key = matchKey(wanted);
      const found = input.ghostwriters.find((entry) => entry.slug === wanted || matchKey(entry.slug) === key || (entry.name !== undefined && matchKey(entry.name) === key));
      if (found) frontmatter.ghostwriter = found.slug;
      else problems.push(input.italian ? `Non c'è un ghostwriter «${wanted}» nel libro: il ghostwriter del capitolo non cambia.` : `There is no ghostwriter «${wanted}» in the book: the chapter's ghostwriter does not change.`);
    }
  }
  const labels: Array<[string, string]> = [["title", "title"], ["summary", "summary"], ["ghostwriter", "ghostwriter"]];
  const before = file.frontmatter;
  const rows = labels.map(([key, label]) => fieldRow(key, label, key === "title" ? before.title ?? input.chapter.title : before[key], frontmatter[key])).map((row) => (row.change === "edited" && row.to === "—" ? { ...row, change: "removed" as const } : row.change === "edited" && row.from === "—" ? { ...row, change: "created" as const } : row));
  const raw = input.raw ?? "";
  return { content: renderEntryFile(raw, { frontmatter, body: file.body }), rows, problems, unreadable: false };
}

const proposeChapter: PageTool = {
  id: "propose_chapter_changes",
  description: "changes to a chapter's title, summary or ghostwriter (this page's chapter, or another named in \"chapter\"), shown to the author field by field and applied only if the author confirms; a frozen chapter says that it is, and what will happen after (the freeze is kept). Its prose is not written here. \"summary\": null removes it; \"ghostwriter\": null gives the chapter back to the book's default ghostwriter",
  args: '{"summary"?:"one sentence for the author","chapter"?:"3","set":{"title"?:"…","summary"?:"…"|null,"ghostwriter"?:"slug or name"|null}}',
  schema: chapterChangesSchema as never,
  writes: true,
  async run(args: ChapterChanges, env: PageEnv): Promise<ScopedToolOutcome> {
    const off = pageEditsRefusal(env.settings);
    if (off) return toolRefused("propose_chapter_changes", off);
    const chapter = findChapter(env, args.chapter);
    if (!chapter) return toolRefused("propose_chapter_changes", `There is no chapter ${args.chapter === undefined ? "open on this page" : `«${args.chapter}»`} to change: name a chapter of the book by its number or its title.`);
    const path = chapterFilePath(chapter.slug);
    const current: CurrentFiles = await readPageFiles(env, [path]);
    const raw = current.get(path)?.content ?? null;
    const plan = planChapterChanges({ chapter, raw, ghostwriters: env.structure.ghostwriters, changes: args.set, italian: env.italian });
    if (plan.unreadable) return toolRefused("propose_chapter_changes", `${path} has a frontmatter that cannot be read: the author corrects it on its page first.`);
    if (!plan.rows.some((row) => row.change !== "unchanged")) return toolRefused("propose_chapter_changes", plan.problems.length ? `Nothing to propose: ${plan.problems.join(" ")}` : "Nothing would change: the chapter is already as asked.");
    const frozen = await withFrozenNotice(env, [{ path, content: plan.content, reason: chapter.title }], current);
    const number = chapterNumberFromSlug(chapter.slug) ?? chapter.slug;
    const head = proposalHead({ en: `Proposed changes to chapter ${number}`, it: `Modifiche proposte al capitolo ${number}` }, plan.rows, env.italian, plan.problems);
    const message = pageProposal({ env, toolId: PAGE_TOOL, page: "chapter", updates: frozen.updates, current, rows: plan.rows, text: frozen.text ? `${head}\n\n${frozen.text}` : head });
    return { tool: "propose_chapter_changes", kind: "proposal", message, text: `Proposed to the author: changes to ${path}${frozen.text ? ` (${frozen.text})` : ""}. Nothing is applied until the author confirms.` };
  },
};

export const chapterPage: PageCapability = {
  id: "chapter",
  prompt: PROMPT,
  async state(env) {
    const chapter = findChapter(env);
    if (!chapter) return "";
    const scene = routeSceneNumber(env);
    const open = scene ? findScene(chapter, scene) : null;
    return [await describeChapter(env, chapter, scene, false), open ? `The scene open on the page: ${open.number} «${open.title}».` : "", env.view ? `On the page now: ${Object.entries(env.view).map(([key, value]) => `${key}: ${Array.isArray(value) ? value.join(", ") : String(value)}`).join("; ")}.` : ""].filter(Boolean).join("\n");
  },
  tools: [readChapter, readSceneContext, proposeChapter],
  proposeToolId: "propose_chapter_changes",
  proposeParameters: { type: "object", properties: { summary: { type: "string" }, chapter: { type: "string" }, set: { type: "object" } } },
};
