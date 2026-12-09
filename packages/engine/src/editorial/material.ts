import { decisionsBlock, readBibleDecisions } from "../book/bible.js";
import { canonManifest, loadBrainstormerProfile, loadDirectorProfile, loadGhostwriter, loadReaderPanel, secretRules } from "../book/context.js";
import { BIBLE_THEMES_FILE, BIBLE_WORLD_FILE } from "../book/design.js";
import { parseOutline, type OutlineChapterEntry, type ParsedOutline } from "../book/outline.js";
import { OUTLINE_BOOK_FILE } from "../book/paths.js";
import { loadBookSnapshot, type BookSnapshot, type ChapterInfo } from "../book/snapshot.js";
import { readText, type BookStore } from "../book/store.js";
import { BIBLE_DECISIONS_FILE } from "../book/bible.js";
import { parseMarkdown } from "../markdown/frontmatter.js";
import type { BrainstormerProfile } from "../profiles/brainstormer.js";
import type { DirectorProfile } from "../profiles/director.js";
import type { GhostwriterProfile } from "../profiles/ghostwriter.js";
import type { ReaderPersonaProfile } from "../profiles/readers.js";
import { loadTeamProfiles } from "../team/migration.js";
import { parseTeamProfile, type TeamProfile } from "../team/profiles.js";
import { parseTeamProfileId } from "../team/families.js";
import { IDEAS_JOURNAL_FILE, parseIdeasJournal, rejectedIdeas } from "../wildcards/journal.js";
import { IDEAS_ARCHIVE_FILE, memoryBlock, memoryForTarget, readIdeasArchive } from "./memory/index.js";
import { BIBLE_VISION_FILE, composeAuthorVision, visionBlock, visionFreedom, type AuthorVision } from "../vision/constitution.js";
import { truncate } from "../util/text.js";
import { annotationsChapterPath } from "../annotations/paths.js";
import { liveAnnotations, parseChapterAnnotations } from "../annotations/format.js";
import type { EditorialPayload, ProsePayload } from "./payloads.js";
import { researchSecretFragments } from "./research.js";
import { readSynopsisCandidate, synopsisCandidatePath, type SynopsisCandidate } from "./versions/synopsis.js";
import { editorialPreset } from "./presets.js";
import type { EditorialRole, EditorialRunConfig, EditorialRunState } from "./types.js";
import { resolveGhostwriter } from "../writing/ghostwriter.js";
import { writingMaterial, type WritingMaterial } from "../writing/sources.js";
import type { WritingScriptContext } from "../writing/request.js";
import { INSTRUCTIONS_FILE, instructionTargetOfRun, instructionsBlock, instructionsFor, requireInstructions } from "./instructions/index.js";
import { entryUid } from "./consolidation/units.js";
import { scriptBaseOf, scriptScopeText } from "../script/editorial.js";
import { bookMemoryBlock } from "../book-memory/block.js";
import type { PromptTier } from "../ai/tiers.js";

/**
 * The material of an editorial step: what the book says that the agents need, loaded once for a step and given to each role according to what
 * it may know. The parts that do not change during a run (the Constitution, the locked decisions, the saga, the canon, the context of the
 * scope, the base version) come first in every prompt, in a fixed order and without timestamps, so that a provider that caches prompts serves
 * them from its cache; what changes with the round comes after.
 *
 * Who knows what: the materializer, the Director, the Guardians and the auditors with author access know the secrets of the book; the
 * Provocateurs, the other Guardians and the auditors with threshold access know only what the scope may know; a reader of a first reading receives the version
 * and the story up to the scope, nothing of the plan, of the secrets, of the ideas or of what the others think.
 */

/** Context the host or the integrator adds: the saga, the narrative network and the memory of the book, already formatted for a prompt. */
export interface EditorialContextProviders {
  /** The saga the book belongs to (its Constitution, shared canon, multi-book threads), for the agents that may know it. */
  saga?: (input: { state: EditorialRunState; snapshot: BookSnapshot; role: EditorialRole }) => Promise<string>;
  /** The obligations and the links of the network for the scope (incoming, here, outgoing), for a role. */
  graph?: (input: { state: EditorialRunState; snapshot: BookSnapshot; outline: ParsedOutline; role: EditorialRole; access?: "author" | "threshold" }) => Promise<string>;
  /** The memory of the book for the scope: decisions, rejected ideas with their reasons, accepted ones not implemented yet. */
  memory?: (input: { state: EditorialRunState; snapshot: BookSnapshot; role: EditorialRole }) => Promise<string>;
}

/** A text at each tier of the context ladder (see `PROMPT_TIERS`). */
export type TierText = Record<PromptTier, string>;

/**
 * The material of a step at each tier of the context ladder. `extended` is the material as it always was (plus the extended book memory); `compact` keeps the scope in full and lets the book memory say
 * the rest (it replaces the canon and the summaries it already holds); `minimal` is the compact memory trimmed and the scope alone. The memory is read through its views: an agent with the author's
 * access gets `author`, the others `threshold` up to the scope's chapter, and a reader of a first reading the chapters before it: no secret is told before its threshold, in any tier.
 */
export interface EditorialMaterialTiers {
  /** The context of the scope (`scopeText` at `extended`). */
  scope: TierText;
  /** The secrets with their thresholds (`secretsText` at `extended`), for the agents with author access. */
  secrets: TierText;
  canonPublic: TierText;
  canonAuthor: TierText;
  /** What a first reader has read before the version (`readerStory` at `extended`): at the smaller tiers the book memory as the chapters before the scope make it. */
  readerStory: TierText;
  /** The book memory by access: `author` (what is true now), `threshold` (what a reader of the scope's chapter may know), `reader` (what a first reader has read before the scope). Empty when the book has none. */
  memory: { author: TierText; threshold: TierText; reader: TierText };
  /** The book has a memory: it replaces the canon and the summaries at the smaller tiers. */
  hasMemory: boolean;
}

/** A scene of a chapter that is not written yet, with what it is written from: the Script (through the Scripting's safe brief), the author's working draft, and the Ghostwriter who writes it. */
export interface EditorialWritingScene {
  /** The name of its file (its key in a version of the prose). */
  slot: string;
  number: number;
  title: string;
  uid?: string;
  script?: WritingScriptContext;
  draft?: string;
  /** The Ghostwriter of the scene in the shared order (the run's pick, the scene, the chapter, the Synopsis entry, the book); `null` when the book has none. */
  ghostwriter: GhostwriterProfile | null;
}

/**
 * The source of the prose of a chapter that is not written yet (§5.4 item 1): the scene skeleton of the version is the chapter's Scripts' scenes (their keys, titles
 * and order), each written from its Script — or, where it has none, from the author's working draft. `from` says which: `script` when every Script that exists is
 * consolidated, else `draft` when the author has drafts, else `script` (a suggestion). Never the raw Script file: only the Scripting's safe brief.
 */
export interface EditorialWritingSource {
  chapter: { slug: string; number: number; title: string };
  from: "script" | "draft";
  scenes: EditorialWritingScene[];
}

export interface EditorialMaterial {
  snapshot: BookSnapshot;
  outline: ParsedOutline;
  language: string;
  bookTitle: string;
  vision: AuthorVision;
  /** The Constitution as a constraint (binding items only). */
  visionText: string;
  /** What the agents may rethink and what they must not touch. */
  freedom: string;
  decisionsText: string;
  /** The author's persistent instructions for the unit of the run (§10), as a prompt block (empty: none applies). Never given to the simulated readers. */
  instructionsText: string;
  canonPublic: string;
  canonAuthor: string;
  /** The secrets with their thresholds, for the roles with author access. */
  secretsText: string;
  /** The context of the scope: the Synopsis around a chapter, the story so far for prose, the chapters' summaries for a review. */
  scopeText: string;
  /** The story up to the scope only (what a first reader may know). */
  readerStory: string;
  /** The same material at each tier of the context ladder. */
  tiers: EditorialMaterialTiers;
  /** The base version, when the scope has content. */
  base?: EditorialPayload;
  /** The rejected ideas of the book (the journal of the room), so that no agent proposes them again. */
  rejected: string[];
  /** The editorial memory of the scope (decisions, rejected ideas with their reasons, accepted ones not yet in the text), as a prompt block. */
  memoryText: string;
  /** The author's notes and the real readers' feedback the run works from, as a prompt block (empty: none). Never given to the simulated readers. */
  humanText: string;
  /** The passages the author protects (verbatim): a version that loses one of them is refused. */
  protectedQuotes: string[];
  /** The fragments of the book's secrets a research request must never carry out of the book (`researchRequestLeaks`). */
  secretFragments: string[];
  director: DirectorProfile;
  brainstormer: BrainstormerProfile;
  ghostwriter: GhostwriterProfile | null;
  /**
   * The voices of the team in force for the run (both families): the built-in profiles, the account's ones the run recorded when it was created
   * (`config.profiles`), the saga's and the book's (its new folders, and the old voices not migrated yet).
   */
  team: TeamProfile[];
  readers: Map<string, ReaderPersonaProfile>;
  /** The scenes of a chapter not written yet and what each is written from (a prose run on a chapter that exists only as Scripts or drafts); absent for a written chapter. */
  writingSource?: EditorialWritingSource;
  /** The written chapter of the scope, when there is one. */
  chapter?: ChapterInfo;
  entry?: OutlineChapterEntry;
}

const SCOPE_TEXT_MAX = 40_000;
const COMPACT_SYNOPSIS_CHARS = 10_000;
const MINIMAL_SYNOPSIS_CHARS = 3_000;
const COMPACT_STORY_CHARS = 4_000;
const MINIMAL_STORY_CHARS = 1_500;
/** The compact memory of the minimal tier: about 400 tokens. */
const MINIMAL_MEMORY_CHARS = 1_500;
const COMPACT_CANON_CHARS = 6_000;
const MINIMAL_CANON_CHARS = 2_000;

/** The last part of a text, from the start of a line, so that it fits `max` characters. */
function tailText(text: string, max: number): string {
  if (text.length <= max) return text;
  const tail = text.slice(text.length - max);
  const newline = tail.indexOf("\n");
  return newline >= 0 && newline < max / 2 ? tail.slice(newline + 1) : tail;
}
const READER_STORY_MAX = 12_000;

async function readMany(store: BookStore, paths: string[]): Promise<Array<{ path: string; content: string; hash: string }>> {
  if (!paths.length) return [];
  if (store.readMany) return store.readMany(paths);
  const files = await Promise.all(paths.map((path) => store.read(path)));
  return files.filter((file): file is { path: string; content: string; hash: string } => Boolean(file));
}

export async function loadOutline(store: BookStore, snapshot: BookSnapshot): Promise<ParsedOutline> {
  const paths = [...snapshot.files.keys()].filter((path) => path === OUTLINE_BOOK_FILE || /^outline\/chapters\/\d+\.md$/.test(path));
  return parseOutline(await readMany(store, paths));
}

/** The chapter number the scope of a run is about, when it is about one. */
export function scopeChapter(config: EditorialRunConfig): number | undefined {
  if (typeof config.scope.chapter === "number") return config.scope.chapter;
  const match = /(?:^|\/)chapter:(\d+)(?:\/|$)/.exec(config.scope.ref);
  return match ? Number(match[1]) : undefined;
}

function entryText(entry: OutlineChapterEntry, full: boolean): string {
  const design = entry.design ? Object.entries(entry.design).map(([key, value]) => `${key}: ${Array.isArray(value) ? value.map((item) => (typeof item === "string" ? item : JSON.stringify(item))).join("; ") : typeof value === "string" ? value : JSON.stringify(value)}`).join("\n") : "";
  return full ? `Chapter ${entry.number}: ${entry.title}\n${entry.body}${design ? `\n${design}` : ""}` : `Chapter ${entry.number}: ${entry.title} — ${entry.body.split("\n")[0]}`;
}

function outlineText(outline: ParsedOutline, around?: number, options: { max?: number; neighbours?: number; others?: "line" | "title" | "none"; description?: number } = {}): string {
  const lines: string[] = [];
  const near = options.neighbours ?? 1;
  const description = options.description ?? Number.POSITIVE_INFINITY;
  if (outline.book?.body && description > 0) lines.push(`THE BOOK (description): ${truncate(outline.book.body, description)}`);
  for (const entry of outline.chapters) {
    if (around === undefined || Math.abs(entry.number - around) <= near) lines.push(entryText(entry, true));
    else if (options.others === "none") continue;
    else if (options.others === "title") lines.push(`Chapter ${entry.number}: ${entry.title}`);
    else lines.push(entryText(entry, false));
  }
  return truncate(lines.join("\n\n"), options.max ?? SCOPE_TEXT_MAX);
}

/** The text cut to its first lines (never in the middle of one) so that it fits `max` characters. */
export function trimBlock(text: string, max: number): string {
  if (text.length <= max) return text;
  const lines = text.split("\n");
  const kept: string[] = [];
  let size = 0;
  for (const line of lines) {
    if (size + line.length + 1 > max) break;
    kept.push(line);
    size += line.length + 1;
  }
  return kept.length ? kept.join("\n") : truncate(text, max);
}

async function chapterScenes(store: BookStore, chapter: ChapterInfo): Promise<ProsePayload> {
  const files = await readMany(store, chapter.paragraphs.map((paragraph) => paragraph.path));
  const byPath = new Map(files.map((file) => [file.path, file.content]));
  return {
    kind: "prose",
    scenes: chapter.paragraphs.map((paragraph) => ({ key: paragraph.slug, number: paragraph.number, title: paragraph.title, text: parseMarkdown(byPath.get(paragraph.path) ?? "").body.trim() })),
  };
}

/** The summary of each chapter before `before` (all when it is not said), as the Writing keeps them: what the story says up to there. */
async function chapterSummaries(store: BookStore, snapshot: BookSnapshot, before: number | undefined): Promise<Array<{ number: number; title: string; text: string }>> {
  const chapters = snapshot.chapters.filter((chapter) => before === undefined || chapter.number < before);
  const resumes = await readMany(store, chapters.map((chapter) => `resumes/chapters/${chapter.slug}.md`));
  const byPath = new Map(resumes.map((file) => [file.path, parseMarkdown(file.content).body.trim()]));
  return chapters.map((chapter) => ({ number: chapter.number, title: chapter.title, text: byPath.get(`resumes/chapters/${chapter.slug}.md`) || chapter.summary || "" }));
}

const summaryLine = (entry: { number: number; title: string; text: string }) => `Chapter ${entry.number}: ${entry.title}\n${entry.text}`.trim();

async function summariesBefore(store: BookStore, snapshot: BookSnapshot, before: number | undefined): Promise<string> {
  return truncate((await chapterSummaries(store, snapshot, before)).map(summaryLine).join("\n\n"), READER_STORY_MAX);
}

/** The base version of the scope: what exists now (the description, the Synopsis, the design of a chapter, its scenes' plan, its prose). */
async function baseOf(store: BookStore, config: EditorialRunConfig, snapshot: BookSnapshot, outline: ParsedOutline, chapter: ChapterInfo | undefined, entry: OutlineChapterEntry | undefined): Promise<EditorialPayload | undefined> {
  const preset = editorialPreset(config.preset);
  switch (preset.payload) {
    case "overview": {
      const description = outline.book?.body.trim() || snapshot.book.description.trim();
      if (!description || /^describe the book here\.?$/i.test(description.replace(/^#\s*Book\s*/i, "").trim())) return undefined;
      return { kind: "overview", description, logline: "", premise: "", genre: "", audience: "", themes: [], messagesPrimary: [], messagesSecondary: [], experience: "", tone: "", conflicts: [], characters: [], development: "", ending: "", constraints: [], assumptions: [], questions: [] };
    }
    case "synopsis":
      return outline.chapters.length ? { kind: "synopsis", ...(outline.book?.body ? { description: outline.book.body } : {}), chapters: outline.chapters.map((item) => ({ number: item.number, title: item.title, text: item.body })) } : undefined;
    case "chapter-design":
      return entry ? { kind: "chapter-design", title: entry.title, text: entry.body, design: { ...(entry.frontmatter.design && typeof entry.frontmatter.design === "object" ? (entry.frontmatter.design as Record<string, unknown>) : {}) } } : undefined;
    case "scene-plan": {
      const plan = entry?.frontmatter.design && typeof entry.frontmatter.design === "object" ? (entry.frontmatter.design as Record<string, unknown>).scene_plan : undefined;
      if (Array.isArray(plan) && plan.length) return { kind: "scene-plan", scenes: plan.filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object").map((item, index) => ({ ...item, id: String(item.id ?? `s${index + 1}`), title: String(item.title ?? ""), goal: String(item.goal ?? "") })) };
      // A written chapter without a plan: its scenes are the plan to start from, each with its stable id (its uid, else its file), so that a new plan
      // keeps them and says what it adds, removes and reorders (A15).
      if (chapter?.paragraphs.length) return { kind: "scene-plan", scenes: chapter.paragraphs.map((paragraph) => ({ id: paragraph.uid ?? paragraph.slug, title: paragraph.title, goal: paragraph.summary ?? "", beats: [] })) };
      return undefined;
    }
    case "prose":
    case "resolution": {
      if (!chapter) return undefined;
      const scenes = await chapterScenes(store, chapter);
      if (config.scope.kind === "scene" || config.scope.kind === "paragraph") {
        const key = /scene:[^/]*#([^/]+)$/.exec(config.scope.ref)?.[1];
        const only = scenes.scenes.filter((scene) => !key || scene.key === key);
        return only.length ? { kind: "prose", scenes: only } : undefined;
      }
      return scenes.scenes.some((scene) => scene.text) ? scenes : undefined;
    }
    case "script":
      // The Scripts of the chapter's scenes, or the one scene's (the Scripting's own reading of the chapter).
      return scriptBaseOf(store, config, { snapshot, outline }, scopeChapter(config));
    default:
      return undefined;
  }
}

/** The fragments of the book's secrets (their names, summaries and the sentences of their files) that research must never quote. */
async function secretFragmentsOf(store: BookStore, snapshot: BookSnapshot): Promise<string[]> {
  const secrets = snapshot.canon.filter((entry) => entry.kind === "secret").slice(0, 60);
  if (!secrets.length) return [];
  const files = await readMany(store, secrets.map((entry) => entry.path));
  const bodies = new Map(files.map((file) => [file.path, parseMarkdown(file.content).body]));
  return researchSecretFragments(secrets.map((entry) => ({ name: entry.name, ...(entry.summary ? { summary: entry.summary } : {}), body: bodies.get(entry.path) ?? "" })));
}

/** The drafts of the Synopsis a run assumes, by chapter: only those still waiting or adopted (a rejected one is no hypothesis any more). */
async function assumedEntries(store: BookStore, config: EditorialRunConfig): Promise<Map<number, SynopsisCandidate>> {
  const entries = new Map<number, SynopsisCandidate>();
  for (const id of config.assumes ?? []) {
    const file = await store.read(synopsisCandidatePath(id));
    if (!file) continue;
    const candidate = readSynopsisCandidate(file.content, file.path, file.hash).value;
    if (!candidate || candidate.target.kind === "book" || candidate.target.number === undefined) continue;
    if (candidate.status !== "proposed" && candidate.status !== "adopted" && candidate.status !== "applied") continue;
    entries.set(candidate.target.number, candidate);
  }
  return entries;
}

const OPEN_ANNOTATION_STATUSES = new Set(["open", "later"]);
const HUMAN_TEXT_MAX_CHARS = 8000;

/**
 * The human input of a run (§18): the open notes the author left on the chapter (its annotations, when the run asks for them) and the feedback
 * the author brought, each with its source; the passages tagged «keep» or protected are the passages a version must not lose. Notes that cannot be
 * read are said, never read as none.
 */
async function humanInputs(store: BookStore, config: EditorialRunConfig, chapter: ChapterInfo | undefined): Promise<{ humanText: string; protectedQuotes: string[] }> {
  const inputs = config.inputs;
  if (!inputs) return { humanText: "", protectedQuotes: [] };
  const lines: string[] = [];
  const protectedQuotes: string[] = [];
  if (inputs.annotations && chapter) {
    const file = await store.read(annotationsChapterPath(chapter.slug));
    if (file) {
      const parsed = parseChapterAnnotations(file.content, chapter.slug);
      if (!parsed.ok) lines.push(`(The author's notes on this chapter cannot be read: ${parsed.error}. Work without them and say so.)`);
      else {
        for (const note of liveAnnotations(parsed.file).filter((entry) => OPEN_ANNOTATION_STATUSES.has(entry.status))) {
          lines.push(`- [author's note, ${note.tag}] on «${truncate(note.quote, 300)}» (scene ${note.paragraph})${note.comment ? `: ${note.comment}` : ""}`);
          if (note.tag === "keep" && note.quote.trim()) protectedQuotes.push(note.quote.trim());
        }
      }
    }
  }
  for (const item of inputs.feedback) {
    const who = item.source === "real-reader" ? `real reader${item.name ? ` ${item.name}` : ""}` : `the author${item.name ? ` (${item.name})` : ""}`;
    lines.push(`- [${item.id}, ${who}]${item.quote ? ` on «${truncate(item.quote, 300)}»` : ""}${item.ref ? ` (${item.ref})` : ""}: ${item.text}`);
    if (item.protect && item.quote) protectedQuotes.push(item.quote);
  }
  if (!lines.length) return { humanText: "", protectedQuotes };
  const block = [
    "HUMAN INPUT (the author's notes and the feedback of REAL readers — not simulated ones; quoted exactly as given: work from it, never rewrite it, never invent more of it):",
    ...lines,
    protectedQuotes.length ? `PROTECTED PASSAGES (keep each one exactly as it is in every version):\n${protectedQuotes.map((quote) => `- «${truncate(quote, 300)}»`).join("\n")}` : "",
  ].filter(Boolean).join("\n");
  return { humanText: block.length > HUMAN_TEXT_MAX_CHARS ? `${block.slice(0, HUMAN_TEXT_MAX_CHARS)}\n(…more notes are in the run's configuration.)` : block, protectedQuotes };
}

/**
 * Loads what the steps of a run need. `providers` adds what other modules know (the saga, the network, the memory); without them the material is
 * what the book's own files say. Every file that constrains the agents is read strictly by the functions it uses (an unreadable vision or
 * decisions file is a refusal, never an empty constraint).
 */
export async function loadEditorialMaterial(store: BookStore, state: EditorialRunState, input: { snapshot?: BookSnapshot } = {}): Promise<EditorialMaterial> {
  const { config } = state;
  const snapshot = input.snapshot ?? (await loadBookSnapshot(store));
  const outline = await loadOutline(store, snapshot);
  const language = config.language || snapshot.book.language;
  const number = scopeChapter(config);
  const chapter = number !== undefined ? snapshot.chapters.find((entry) => entry.number === number) : undefined;
  const entry = number !== undefined ? outline.chapters.find((item) => item.number === number) : undefined;
  // A prose run reads what the Writing has of its chapter besides the consolidated text: the author's working draft and the Script of each scene (safe
  // brief, consolidated or not), and a chapter written only as drafts starts from its draft (wave 2, §7).
  const prosePreset = editorialPreset(config.preset).payload;
  const sceneKey = config.scope.kind === "scene" || config.scope.kind === "paragraph" ? /scene:[^/]*#([^/]+)$/.exec(config.scope.ref)?.[1] : undefined;
  const writing: WritingMaterial | undefined = number !== undefined && (prosePreset === "prose" || prosePreset === "resolution") ? await writingMaterial(store, snapshot, { chapter: number, ...(sceneKey ? { scene: sceneKey } : {}) }) : undefined;
  const [visionFile, themes, world, decisionsFile, outlineBook, journal, archive] = await Promise.all([
    readText(store, BIBLE_VISION_FILE),
    readText(store, BIBLE_THEMES_FILE),
    readText(store, BIBLE_WORLD_FILE),
    readText(store, BIBLE_DECISIONS_FILE),
    readText(store, OUTLINE_BOOK_FILE),
    readText(store, IDEAS_JOURNAL_FILE),
    readText(store, IDEAS_ARCHIVE_FILE),
  ]);
  const vision = composeAuthorVision({ vision: visionFile, themes, world, decisions: decisionsFile, outlineBook });
  const decisions = readBibleDecisions(decisionsFile).value;
  const [director, brainstormer, ghostwriter, readers] = await Promise.all([
    loadDirectorProfile(store, language),
    loadBrainstormerProfile(store, language),
    // The Ghostwriter in the shared order (B24): the run's pick, the chapter (its final, then its working draft), its entry of the Synopsis, the book.
    chapter || writing?.chapter
      ? resolveGhostwriter(store, { chapter: chapter?.slug ?? writing!.chapter!.slug, ...(config.participants.ghostwriter ? { request: config.participants.ghostwriter } : {}) }, { available: snapshot.ghostwriterSlugs }).then((resolved) => resolved.profile)
      : config.participants.ghostwriter && snapshot.ghostwriterSlugs.includes(config.participants.ghostwriter)
        ? loadGhostwriter(store, { ...snapshot, book: { ...snapshot.book, ghostwriter: config.participants.ghostwriter } }, undefined)
        : loadGhostwriter(store, snapshot, chapter),
    loadReaderPanel(store, snapshot),
  ]);
  // The voices of the team: the account's ones come from the run (recorded when it was created), so every host runs the profiles the author chose.
  const team = (await loadTeamProfiles(store, { language, account: recordedAccountProfiles(config), paths: snapshot.files.keys() })).team;
  const preset = editorialPreset(config.preset);
  // A run that assumes drafts of the Synopsis (§9.6) works from them as a hypothesis, said as such: the active entries stay the author's.
  const assumed = await assumedEntries(store, config);
  const planned = number !== undefined ? assumed.get(number) : undefined;
  const planEntry = entry && planned ? { ...entry, title: planned.title || entry.title, body: planned.body, ...(planned.design ? { design: planned.design as OutlineChapterEntry["design"] } : {}) } : entry;
  const hypothesis = assumed.size && !planned
    ? `HYPOTHESIS — DRAFTS OF THE SYNOPSIS NOT ADOPTED YET (work from them; the author may still reject them):\n${[...assumed.entries()].map(([chapterNumber, item]) => `- Chapter ${chapterNumber}: ${item.title} — ${truncate(item.body, 600)}`).join("\n")}`
    : "";
  // The book memory through its views (see `EditorialMaterialTiers`): the author's, a reader's of the scope's chapter, and a first reader's up to the chapter before it.
  const lastWritten = snapshot.chapters.reduce((most, item) => Math.max(most, item.number), 0);
  const thresholdAt = number ?? lastWritten;
  const readerAt = number !== undefined ? Math.max(0, number - 1) : lastWritten;
  const memoryAt = (view: "author" | { threshold: number }) => Promise.all([bookMemoryBlock(store, { view, size: "compact", language }), bookMemoryBlock(store, { view, size: "extended", language })]);
  const [authorMemory, thresholdMemory] = await Promise.all([memoryAt("author"), memoryAt({ threshold: thresholdAt })]);
  const readerMemory = readerAt === thresholdAt ? thresholdMemory : await memoryAt({ threshold: readerAt });
  const hasMemory = Boolean(authorMemory[0] || authorMemory[1]);
  const memoryTiers = ([compact, extended]: [string, string]): TierText => ({ extended: extended || compact, compact: compact || trimBlock(extended, 4000), minimal: trimBlock(compact || extended, MINIMAL_MEMORY_CHARS) });
  let scopeText: string;
  let scopeTiers: TierText;
  let readerStory = "";
  let readerStoryTiers: TierText;
  /** The story before the scope at each tier: all of it, the last chapters (the book memory says the rest), or nothing more than the memory says. */
  const storyTiers = (summaries: Array<{ number: number; title: string; text: string }>, full: string, memory: TierText): TierText => hasMemory
    ? { extended: full, compact: [memory.compact, tailText(summaries.slice(-2).map(summaryLine).join("\n\n"), COMPACT_STORY_CHARS)].filter(Boolean).join("\n\n"), minimal: memory.minimal }
    : { extended: full, compact: tailText(full, COMPACT_STORY_CHARS), minimal: tailText(full, MINIMAL_STORY_CHARS) };
  if (preset.payload === "prose" || preset.payload === "resolution") {
    const summaries = await chapterSummaries(store, snapshot, number);
    readerStory = truncate(summaries.map(summaryLine).join("\n\n"), READER_STORY_MAX);
    readerStoryTiers = storyTiers(summaries, readerStory, memoryTiers(readerMemory));
    const plan = planEntry ? `${planned ? "THE PLAN OF THIS CHAPTER — A HYPOTHESIS (a draft of the Synopsis the author has not adopted yet: work from it; it may still be rejected)" : "THE PLAN OF THIS CHAPTER (the Synopsis)"}:\n${entryText(planEntry, true)}` : "";
    const ofTier = (story: string) => [story ? `THE STORY BEFORE THIS CHAPTER:\n${story}` : "", plan, writing?.text ?? ""].filter(Boolean).join("\n\n");
    const authorStory = storyTiers(summaries, readerStory, memoryTiers(authorMemory));
    scopeTiers = { extended: ofTier(readerStory), compact: ofTier(hasMemory ? tailText(summaries.slice(-2).map(summaryLine).join("\n\n"), COMPACT_STORY_CHARS) : authorStory.compact), minimal: ofTier(hasMemory ? "" : authorStory.minimal) };
    scopeText = scopeTiers.extended;
  } else if (preset.readersRead === "summaries") {
    const summaries = await chapterSummaries(store, snapshot, undefined);
    const whole = truncate(summaries.map(summaryLine).join("\n\n"), READER_STORY_MAX);
    scopeText = `THE BOOK, CHAPTER BY CHAPTER:\n${whole}`;
    readerStory = scopeText;
    const bookTier = (lines: string[], max: number) => `THE BOOK, CHAPTER BY CHAPTER:\n${truncate(lines.join("\n\n"), max)}`;
    scopeTiers = {
      extended: scopeText,
      compact: bookTier(summaries.map((entry) => summaryLine({ ...entry, text: truncate(entry.text, 300) })), 8_000),
      minimal: bookTier(summaries.map((entry) => `Chapter ${entry.number}: ${entry.title} — ${truncate(entry.text.split("\n")[0] ?? "", 120)}`), 3_000),
    };
    readerStoryTiers = scopeTiers;
  } else if (preset.payload === "script") {
    // A Scripting run: the Synopsis around the chapter, the story before it (what its readers have read), its entry whole, its scenes, the Script syntax.
    const summaries = await chapterSummaries(store, snapshot, number);
    readerStory = truncate(summaries.map(summaryLine).join("\n\n"), READER_STORY_MAX);
    readerStoryTiers = storyTiers(summaries, readerStory, memoryTiers(readerMemory));
    const scripts = await scriptScopeText(store, config, { snapshot, outline }, number);
    const hasOutline = outline.chapters.length > 0 || Boolean(outline.book?.body);
    const authorStory = storyTiers(summaries, readerStory, memoryTiers(authorMemory));
    const ofTier = (synopsis: string, story: string) => [hasOutline ? `THE SYNOPSIS:\n${synopsis}` : "", story ? `THE STORY BEFORE THIS CHAPTER:\n${story}` : "", scripts].filter(Boolean).join("\n\n");
    scopeTiers = {
      extended: ofTier(outlineText(outline, number), readerStory),
      compact: ofTier(outlineText(outline, number, { max: COMPACT_SYNOPSIS_CHARS, others: "line" }), hasMemory ? tailText(summaries.slice(-2).map(summaryLine).join("\n\n"), COMPACT_STORY_CHARS) : authorStory.compact),
      minimal: ofTier(outlineText(outline, number, { max: MINIMAL_SYNOPSIS_CHARS, neighbours: 0, others: "none", description: 600 }), hasMemory ? "" : authorStory.minimal),
    };
    scopeText = scopeTiers.extended;
  } else {
    const hasOutline = outline.chapters.length > 0 || Boolean(outline.book?.body);
    scopeTiers = {
      extended: hasOutline ? `THE SYNOPSIS:\n${outlineText(outline, number)}` : "",
      compact: hasOutline ? `THE SYNOPSIS:\n${outlineText(outline, number, { max: COMPACT_SYNOPSIS_CHARS, others: "line" })}` : "",
      minimal: hasOutline ? `THE SYNOPSIS:\n${outlineText(outline, number, { max: MINIMAL_SYNOPSIS_CHARS, neighbours: number === undefined ? 1 : 0, others: number === undefined ? "title" : "none", description: 600 })}` : "",
    };
    scopeText = scopeTiers.extended;
    readerStoryTiers = { extended: "", compact: "", minimal: "" };
  }
  // A chapter not written yet whose author wrote its draft: the draft is the version the run starts from (its proposal gives the chapter its first final).
  const base = (await baseOf(store, config, snapshot, outline, chapter, entry)) ?? (!chapter && prosePreset === "prose" ? writing?.draftBase : undefined);
  if (hypothesis) {
    scopeText = `${scopeText}\n\n${hypothesis}`;
    scopeTiers = { extended: scopeText, compact: `${scopeTiers.compact}\n\n${hypothesis}`, minimal: `${scopeTiers.minimal}\n\n${hypothesis}` };
  }
  // The author's persistent instructions for the unit of the run (§10): read strictly, as the decisions are (a file that cannot be read is a refusal).
  const instructionTarget = instructionTargetOfRun(config, {
    ...((entry && entryUid(entry)) || chapter?.uid ? { chapterUid: (entry && entryUid(entry)) || chapter?.uid } : {}),
    ...(chapter ? { chapterSlug: chapter.slug, scenes: chapter.paragraphs.map((paragraph) => ({ ...(paragraph.uid ? { uid: paragraph.uid } : {}), key: `${chapter.slug}#${paragraph.slug}` })) } : {}),
  });
  const instructionsText = instructionsBlock(instructionsFor(requireInstructions(await readText(store, INSTRUCTIONS_FILE), language), instructionTarget));
  const canonPublic = canonManifest(snapshot, { includeSecrets: false });
  const canonAuthor = canonManifest(snapshot, { includeSecrets: true });
  const secretsText = await secretRules(store, snapshot, number);
  const canonTiers = (full: string): TierText => ({ extended: full, compact: hasMemory ? "" : truncate(full, COMPACT_CANON_CHARS), minimal: hasMemory ? "" : truncate(full, MINIMAL_CANON_CHARS) });
  const tiers: EditorialMaterialTiers = {
    scope: scopeTiers,
    secrets: { extended: secretsText, compact: secretsText ? await secretRules(store, snapshot, number, 250, { maxChars: 4_000 }) : "", minimal: secretsText ? await secretRules(store, snapshot, number, 120, { maxChars: 1_500 }) : "" },
    canonPublic: canonTiers(canonPublic),
    canonAuthor: canonTiers(canonAuthor),
    readerStory: readerStoryTiers,
    memory: { author: memoryTiers(authorMemory), threshold: memoryTiers(thresholdMemory), reader: memoryTiers(readerMemory) },
    hasMemory,
  };
  const writingSource = writing && !chapter && prosePreset === "prose" ? await writingSourceOf(store, snapshot, config, writing) : undefined;
  return {
    snapshot,
    outline,
    language,
    bookTitle: snapshot.book.title,
    vision,
    visionText: visionBlock(vision, { language }),
    freedom: visionFreedom(vision, language),
    decisionsText: decisionsBlock(decisions, undefined, { skipMirrored: true }),
    instructionsText,
    canonPublic,
    canonAuthor,
    secretsText,
    scopeText,
    readerStory,
    tiers,
    ...(base ? { base } : {}),
    rejected: rejectedIdeas(parseIdeasJournal(journal), 30),
    ...(await humanInputs(store, config, chapter)),
    secretFragments: await secretFragmentsOf(store, snapshot),
    memoryText: memoryBlock(memoryForTarget({ journal: parseIdeasJournal(journal), archive: archive ? readIdeasArchive(archive).value : null, decisions }, { ...(number !== undefined ? { chapters: [number] } : {}), targetRefs: [config.scope.ref], limit: 30, maxChars: 5000, language }), language),
    director,
    brainstormer,
    ghostwriter,
    team,
    readers: new Map(readers.map((profile) => [profile.slug, profile])),
    ...(writingSource ? { writingSource } : {}),
    ...(chapter ? { chapter } : {}),
    ...(entry ? { entry } : {}),
  };
}

/** The scenes a prose run of a chapter not written yet writes, from what the Writing found (Scripts and drafts), each with its Ghostwriter; `undefined` when no scene has anything to be written from. */
async function writingSourceOf(store: BookStore, snapshot: BookSnapshot, config: EditorialRunConfig, writing: WritingMaterial): Promise<EditorialWritingSource | undefined> {
  if (!writing.chapter) return undefined;
  const sourced = writing.scenes.filter((scene) => scene.draft || scene.script?.text.trim());
  if (!sourced.length) return undefined;
  const chapter = writing.chapter;
  const scenes: EditorialWritingScene[] = await Promise.all(sourced.map(async (scene) => ({
    slot: scene.slot,
    number: scene.number,
    title: scene.title,
    ...(scene.uid ? { uid: scene.uid } : {}),
    ...(scene.script ? { script: scene.script } : {}),
    ...(scene.draft ? { draft: scene.draft } : {}),
    ghostwriter: (await resolveGhostwriter(store, { chapter: chapter.slug, scene: scene.slot, ...(config.participants.ghostwriter ? { request: config.participants.ghostwriter } : {}) }, { available: snapshot.ghostwriterSlugs })).profile,
  })));
  const scripted = scenes.filter((scene) => scene.script);
  const from = scripted.length && scripted.every((scene) => scene.script!.approved) ? "script" : scenes.some((scene) => scene.draft) ? "draft" : "script";
  return { chapter: { slug: chapter.slug, number: chapter.number, title: chapter.title }, from, scenes };
}

/** The account's profiles of the team a run recorded when it was created (their texts in `config.profiles`), read back as the account layer. */
export function recordedAccountProfiles(config: Pick<EditorialRunConfig, "profiles">): TeamProfile[] {
  const read: TeamProfile[] = [];
  for (const snapshot of config.profiles ?? []) {
    const parsed = parseTeamProfileId(snapshot.id);
    if (!parsed || !snapshot.text || snapshot.source !== "account") continue;
    const profile = parseTeamProfile(parsed.family, snapshot.slug ?? parsed.key, snapshot.text, `run:${snapshot.id}`);
    read.push({ ...profile, id: snapshot.id, source: "account" });
  }
  return read;
}

/**
 * Why a run cannot call its Brainstormer: the profile the book selects (`brainstormer.md`, or `brainstormers/<slug>.md`) cannot be read as it is written — YAML that
 * does not parse, a value that is not understood, a selected file that is missing — so what would speak is not the author's Brainstormer. `null` when the run does
 * not call the Brainstormer, or its profile is read as written. A run is refused for it when it is created, and a step of the Brainstormer fails for it.
 */
export function brainstormerProfileProblem(config: Pick<EditorialRunConfig, "participants">, material: Pick<EditorialMaterial, "brainstormer">): string | null {
  if (!config.participants.brainstormer) return null;
  const warnings = material.brainstormer.warnings ?? [];
  return warnings.length ? `the Brainstormer profile cannot be read as it is written: ${warnings.join("; ")}` : null;
}
