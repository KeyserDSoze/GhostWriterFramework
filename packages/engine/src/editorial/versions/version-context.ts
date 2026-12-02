import { BIBLE_DECISIONS_FILE, decisionsBlock, requireBibleDecisions, type BibleDecisions } from "../../book/bible.js";
import { ghostwriterBlock, loadBrainstormerProfile, loadDirectorProfile, loadReaderPanel, secretRules } from "../../book/context.js";
import { BIBLE_THEMES_FILE, BIBLE_WORLD_FILE } from "../../book/design.js";
import { OUTLINE_BOOK_FILE } from "../../book/paths.js";
import { loadBookSnapshot, type BookSnapshot } from "../../book/snapshot.js";
import { readText, type BookStore } from "../../book/store.js";
import { chapterDesignBlock } from "../../autopilot/writing-context.js";
import { parseMarkdown } from "../../markdown/frontmatter.js";
import { brainstormerPrompt, type BrainstormerProfile } from "../../profiles/brainstormer.js";
import { directorPrompt, type DirectorProfile } from "../../profiles/director.js";
import { parseGhostwriter, type GhostwriterProfile } from "../../profiles/ghostwriter.js";
import type { ReaderPersonaProfile } from "../../profiles/readers.js";
import { truncate } from "../../util/text.js";
import { BIBLE_VISION_FILE, composeAuthorVision, visionBlock } from "../../vision/constitution.js";
import { resolveGhostwriter } from "../../writing/ghostwriter.js";
import { INSTRUCTIONS_FILE, instructionsBlock, instructionsFor, requireInstructions } from "../instructions/index.js";
import type { InstructionTarget } from "../instructions/types.js";
import { loadOutline } from "../material.js";
import { VersionOperationError, versionTextFingerprint, type VersionUnit } from "./version-model.js";

/**
 * What the agents of an operation on versions are told of the book (the same for the merge, the regeneration and the readers): the Constitution and the
 * locked decisions (binding, above everything else), the author's persistent instructions for the unit (§10), the secrets with their thresholds (only for
 * the roles that know the book: the Director, the Ghostwriter, the Brainstormer), and the context of the unit (the Synopsis around an entry, the plan and
 * the story before a chapter). The profiles of the agents come with the fingerprints the operations keep, so that a proposal made with a profile, or
 * with instructions, that changed since is said to be outdated.
 */

export interface VersionBookContext {
  snapshot: BookSnapshot;
  language: string;
  /** The stable data the roles that know the book read, in a fixed order (cache-friendly): binding rules first. */
  sections: string[];
  /** What a reader of a blind comparison may know: the story before the unit, nothing of the plan, the secrets or the ideas. */
  readerSections: string[];
  /** The locked decisions as read (strictly: an unreadable file is a refusal). */
  decisions: BibleDecisions;
  /** The author's persistent instructions of the unit, as a block (empty when none applies): what a host's own call about the unit reads too. */
  instructions: string;
  /** The Constitution (what the book wants to be) and the locked decisions, as the blocks the agents read: for a host's own call about the unit. */
  constitution: string;
  constraints: string;
  director: DirectorProfile;
  brainstormer: BrainstormerProfile;
  ghostwriter: { slug: string | null; profile: GhostwriterProfile | null };
  readers: ReaderPersonaProfile[];
  /** The fingerprints of what shaped a proposal besides its parents: the Director's and the Ghostwriter's profiles, the instructions of the unit. */
  digests: { director: string; ghostwriter: string; instructions: string };
  /** The chapter of the unit (number, slug, uid), when it has one. */
  chapter?: { number?: number; slug?: string; uid?: string; title?: string };
}

const STORY_MAX = 10_000;
const OUTLINE_AROUND_MAX = 12_000;

function chapterNumberOf(slug: string): number | undefined {
  const match = /^(\d{3,})-/.exec(slug);
  return match ? Number(match[1]) : undefined;
}

/** The instructions' target of a unit: its level, its chapter and its scenes. */
function instructionTarget(unit: VersionUnit, chapter: VersionBookContext["chapter"], candidate?: string): InstructionTarget {
  const level = unit.level === "brainstorming" ? "design" : unit.level;
  const scenes = (unit.level === "scripting" || unit.level === "writing") && unit.scenes?.length ? unit.scenes.map((scene) => ({ key: `${unit.chapter}#${scene}` })) : undefined;
  return {
    level,
    ...(chapter ? { chapter: { ...(chapter.uid ? { uid: chapter.uid } : {}), ...(chapter.number !== undefined ? { number: chapter.number } : {}), ...(chapter.slug ? { slug: chapter.slug } : {}) } } : {}),
    ...(scenes ? { scenes } : {}),
    ...(candidate ? { candidate } : {}),
  };
}

/** The Synopsis around an entry: the description, then every chapter in a line, the neighbours of the entry in full. */
function outlineAround(outline: Awaited<ReturnType<typeof loadOutline>>, around: number | undefined): string {
  const lines: string[] = [];
  if (outline.book?.body.trim()) lines.push(`THE BOOK (its description): ${truncate(outline.book.body.trim(), 3000)}`);
  for (const entry of outline.chapters) {
    const near = around !== undefined && Math.abs(entry.number - around) === 1;
    if (entry.number === around) continue;
    lines.push(near ? `Chapter ${entry.number}: ${entry.title}\n${truncate(entry.body, 1200)}` : `Chapter ${entry.number}: ${entry.title} — ${entry.body.split("\n")[0]}`);
  }
  return truncate(lines.join("\n\n"), OUTLINE_AROUND_MAX);
}

/** The chapters' summaries before a chapter (what happened so far), from their resumes, else their summaries. */
async function storyBefore(store: BookStore, snapshot: BookSnapshot, before: number | undefined): Promise<string> {
  if (before === undefined) return "";
  const chapters = snapshot.chapters.filter((chapter) => chapter.number < before);
  const parts = await Promise.all(chapters.map(async (chapter) => {
    const resume = parseMarkdown((await readText(store, `resumes/chapters/${chapter.slug}.md`)) ?? "").body.trim();
    return `Chapter ${chapter.number}: ${chapter.title}\n${resume || chapter.summary || ""}`.trim();
  }));
  return truncate(parts.join("\n\n"), STORY_MAX);
}

/**
 * The context of a unit for the agents (see the module). The vision, the decisions and the instructions are read strictly, as the editorial engine reads
 * them: a file that cannot be read is a refusal, never «none». `candidate`: the proposal the work is about (its own instructions apply too).
 */
export async function loadVersionBookContext(store: BookStore, unit: VersionUnit, options: { language?: string; candidate?: string; snapshot?: BookSnapshot } = {}): Promise<VersionBookContext> {
  const snapshot = options.snapshot ?? (await loadBookSnapshot(store));
  const language = options.language || snapshot.book.language || "en";
  const outline = await loadOutline(store, snapshot);
  const [visionFile, themes, world, decisionsFile, outlineBook] = await Promise.all([
    readText(store, BIBLE_VISION_FILE),
    readText(store, BIBLE_THEMES_FILE),
    readText(store, BIBLE_WORLD_FILE),
    readText(store, BIBLE_DECISIONS_FILE),
    readText(store, OUTLINE_BOOK_FILE),
  ]);
  const vision = composeAuthorVision({ vision: visionFile, themes, world, decisions: decisionsFile, outlineBook });
  // The locked decisions bind every version: a file that cannot be read is a refusal before any call, never «no decision».
  let decisions: BibleDecisions;
  try {
    decisions = requireBibleDecisions(decisionsFile, language);
  } catch (error) {
    throw new VersionOperationError("invalid", `${BIBLE_DECISIONS_FILE} cannot be read (${error instanceof Error ? error.message : String(error)}): the locked decisions bind every version, so nothing is done until it is corrected.`);
  }

  // The chapter of the unit: by number for an entry, by its folder for the prose and the Script.
  let chapter: VersionBookContext["chapter"];
  if (unit.level === "design" && unit.target === "entry") {
    const written = snapshot.chapters.find((item) => item.number === unit.number);
    const entry = outline.chapters.find((item) => item.number === unit.number);
    const uid = typeof entry?.frontmatter.uid === "string" ? entry.frontmatter.uid : written?.uid;
    chapter = { number: unit.number, ...(written ? { slug: written.slug } : {}), ...(uid ? { uid } : {}), ...(entry?.title || written?.title ? { title: entry?.title || written?.title } : {}) };
  } else if (unit.level === "writing" || unit.level === "scripting") {
    const written = snapshot.chapters.find((item) => item.slug === unit.chapter);
    const number = written?.number ?? chapterNumberOf(unit.chapter);
    const entry = number !== undefined ? outline.chapters.find((item) => item.number === number) : undefined;
    const uid = written?.uid ?? (typeof entry?.frontmatter.uid === "string" ? entry.frontmatter.uid : undefined);
    chapter = { slug: unit.chapter, ...(number !== undefined ? { number } : {}), ...(uid ? { uid } : {}), ...(written?.title || entry?.title ? { title: written?.title || entry?.title } : {}) };
  }
  const entry = chapter?.number !== undefined ? outline.chapters.find((item) => item.number === chapter!.number) : undefined;

  const instructions = requireInstructions(await readText(store, INSTRUCTIONS_FILE), language);
  const instructionsText = instructionsBlock(instructionsFor(instructions, instructionTarget(unit, chapter, options.candidate)));
  const [director, brainstormer, readers, secrets, story] = await Promise.all([
    loadDirectorProfile(store, language),
    loadBrainstormerProfile(store, language),
    loadReaderPanel(store, snapshot),
    secretRules(store, snapshot, chapter?.number),
    storyBefore(store, snapshot, chapter?.number),
  ]);
  const resolved = chapter?.slug
    ? await resolveGhostwriter(store, { chapter: chapter.slug, ...((unit.level === "writing" || unit.level === "scripting") && unit.scenes?.length === 1 ? { scene: unit.scenes[0] } : {}) }, { available: snapshot.ghostwriterSlugs })
    : null;
  const ghostwriter = resolved
    ? { slug: resolved.slug, profile: resolved.profile }
    : { slug: snapshot.book.ghostwriter ?? null, profile: null as GhostwriterProfile | null };
  if (!resolved && snapshot.book.ghostwriter && snapshot.ghostwriterSlugs.includes(snapshot.book.ghostwriter)) {
    const file = await store.read(`ghostwriters/${snapshot.book.ghostwriter}.md`);
    if (file) ghostwriter.profile = parseGhostwriter(snapshot.book.ghostwriter, file.content);
  }

  const scope: string[] = [];
  if (unit.level === "design") {
    const around = outlineAround(outline, unit.target === "entry" ? unit.number : undefined);
    if (around) scope.push(`THE SYNOPSIS AROUND IT:\n${around}`);
    if (unit.target === "entry" && chapter?.slug) scope.push(`Chapter ${unit.number} is already written (chapters/${chapter.slug}/): a change of its entry may leave its prose to rewrite.`);
  } else if (unit.level === "writing" || unit.level === "scripting") {
    if (story) scope.push(`THE STORY BEFORE THIS CHAPTER:\n${story}`);
    if (entry) scope.push(`THE PLAN OF THIS CHAPTER (its entry of the Synopsis):\nChapter ${entry.number}: ${entry.title}\n${entry.body}`);
    const design = chapterDesignBlock(entry);
    if (design) scope.push(design);
  }

  const constitution = visionBlock(vision, { language });
  const constraints = decisionsBlock(decisions, undefined, { skipMirrored: true });
  const sections = [
    `THE BOOK: ${snapshot.book.title} (language: ${language}).`,
    constitution,
    constraints,
    instructionsText,
    ...scope,
    secrets ? `SECRETS AND REVEAL RULES:\n${secrets}` : "",
  ].filter(Boolean);
  const readerSections = [unit.level === "writing" && story ? `WHAT YOU HAVE READ BEFORE:\n${story}` : ""].filter(Boolean);
  return {
    snapshot,
    language,
    sections,
    readerSections,
    decisions,
    instructions: instructionsText,
    constitution,
    constraints,
    director,
    brainstormer,
    ghostwriter,
    readers,
    digests: {
      director: versionTextFingerprint(directorPrompt(director)),
      ghostwriter: versionTextFingerprint(ghostwriterBlock(ghostwriter.profile)),
      instructions: versionTextFingerprint(instructionsText),
    },
    ...(chapter ? { chapter } : {}),
  };
}

/** The Director's profile as its prompt says it. */
export function versionDirectorBlock(context: VersionBookContext): string {
  return `THE DIRECTOR'S PROFILE (you):\n${directorPrompt(context.director)}`;
}

/** The Brainstormer's profile as its prompt says it. */
export function versionBrainstormerBlock(context: VersionBookContext): string {
  return `THE BRAINSTORMER'S PROFILE (you):\n${brainstormerPrompt(context.brainstormer)}`;
}

/** The Ghostwriter's profile as its prompt says it. */
export function versionGhostwriterBlock(context: VersionBookContext): string {
  return `THE GHOSTWRITER'S PROFILE (you):\n${ghostwriterBlock(context.ghostwriter.profile)}`;
}
