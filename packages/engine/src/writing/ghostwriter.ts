import { isValidGhostwriterSlug, outlineChapterPath, chapterNumberFromSlug } from "../book/paths.js";
import type { BookStore } from "../book/store.js";
import { frontmatterNumber, frontmatterString, parseMarkdown } from "../markdown/frontmatter.js";
import { parseGhostwriter, type GhostwriterProfile } from "../profiles/ghostwriter.js";

/**
 * Which Ghostwriter writes a scene: ONE order for every host and every path (the Writing environment, the editorial engine's prose, the autopilot, the
 * web app, the personal server, the MCP tools where they apply). The author's pick for this request; else the scene (its final, then its working draft);
 * else the chapter (its final, then its working draft); else the chapter's entry of the Synopsis; else the book; else the profile named `default`; else
 * the first profile of the book. A level that names a slug that is not a file name, or a profile the book does not have, is skipped (and said): a wrong
 * line in a frontmatter never stops the writing. Core's `resolveGhostwriter` has the same order without the Synopsis level (core does not read the
 * Synopsis) and without the fallbacks (it throws instead).
 */

/** The levels of the order, first to last. */
export const GHOSTWRITER_LEVELS = ["request", "scene", "scene-draft", "chapter", "chapter-draft", "synopsis", "book", "default", "first"] as const;
export type GhostwriterLevel = (typeof GHOSTWRITER_LEVELS)[number];

/** What each level names (absent: nothing). */
export interface GhostwriterChoices {
  request?: string;
  scene?: string;
  sceneDraft?: string;
  chapter?: string;
  chapterDraft?: string;
  synopsis?: string;
  book?: string;
}

/** A level that named a Ghostwriter that cannot write: not a file name (`invalid`), or a profile the book does not have (`missing`). */
export interface GhostwriterSkip {
  level: GhostwriterLevel;
  slug: string;
  reason: "invalid" | "missing";
}

/** The Ghostwriter chosen, the level that chose it, and the levels skipped on the way. `slug` is `null` when the book has no profile at all. */
export interface GhostwriterSelection {
  slug: string | null;
  level: GhostwriterLevel | null;
  skipped: GhostwriterSkip[];
}

const CHOICE_LEVELS: ReadonlyArray<[keyof GhostwriterChoices, GhostwriterLevel]> = [
  ["request", "request"],
  ["scene", "scene"],
  ["sceneDraft", "scene-draft"],
  ["chapter", "chapter"],
  ["chapterDraft", "chapter-draft"],
  ["synopsis", "synopsis"],
  ["book", "book"],
];

/** The Ghostwriter the levels choose among the profiles the book has (`available`: the slugs of `ghostwriters/*.md`). Pure. */
export function selectGhostwriter(choices: GhostwriterChoices, available: readonly string[]): GhostwriterSelection {
  const skipped: GhostwriterSkip[] = [];
  for (const [key, level] of CHOICE_LEVELS) {
    const slug = choices[key]?.trim();
    if (!slug) continue;
    if (!isValidGhostwriterSlug(slug)) skipped.push({ level, slug, reason: "invalid" });
    else if (!available.includes(slug)) skipped.push({ level, slug, reason: "missing" });
    else return { slug, level, skipped };
  }
  if (available.includes("default")) return { slug: "default", level: "default", skipped };
  const first = [...available].filter(isValidGhostwriterSlug).sort()[0];
  return first ? { slug: first, level: "first", skipped } : { slug: null, level: null, skipped };
}

/** What a request is about: a chapter (the name of its folder) and, for a scene, the name of its file (`003-the-key`); `request`: the author's pick. */
export interface GhostwriterTarget {
  chapter: string;
  scene?: string;
  request?: string;
}

/** The Ghostwriter of a target: the selection, what each level said, and the profile (with the path and hash of its file) when the book has it. */
export interface ResolvedGhostwriter extends GhostwriterSelection {
  choices: GhostwriterChoices;
  profile: GhostwriterProfile | null;
  path?: string;
  hash?: string;
}

async function frontmatterOf(store: BookStore, path: string): Promise<Record<string, unknown> | null> {
  const file = await store.read(path);
  if (!file) return null;
  const document = parseMarkdown(file.content);
  // After an error of the YAML every value is a guess: the level says nothing.
  return document.error ? null : document.frontmatter;
}

/**
 * The Ghostwriter of a chapter or a scene, read from the book (the files of each level and the profiles it has). `available` (the profiles' slugs, as a
 * snapshot lists them) saves listing the book.
 */
export async function resolveGhostwriter(store: BookStore, target: GhostwriterTarget, options: { available?: readonly string[] } = {}): Promise<ResolvedGhostwriter> {
  const { chapter, scene } = target;
  const available = options.available ?? (await store.list()).map((entry) => entry.path).filter((path) => /^ghostwriters\/[^/]+\.md$/.test(path)).map((path) => path.slice("ghostwriters/".length, -3));
  const [sceneFinal, sceneDraft, chapterFinal, chapterDraft, book] = await Promise.all([
    scene ? frontmatterOf(store, `chapters/${chapter}/${scene}.md`) : Promise.resolve(null),
    scene ? frontmatterOf(store, `drafts/${chapter}/${scene}.md`) : Promise.resolve(null),
    frontmatterOf(store, `chapters/${chapter}/chapter.md`),
    frontmatterOf(store, `drafts/${chapter}/chapter.md`),
    frontmatterOf(store, "book.md"),
  ]);
  const number = (chapterFinal ? frontmatterNumber(chapterFinal, "number") : undefined) ?? (chapterDraft ? frontmatterNumber(chapterDraft, "number") : undefined) ?? chapterNumberFromSlug(chapter);
  const entry = number ? await frontmatterOf(store, outlineChapterPath(number)) : null;
  const value = (frontmatter: Record<string, unknown> | null) => (frontmatter ? frontmatterString(frontmatter, "ghostwriter") : undefined);
  const choices: GhostwriterChoices = Object.fromEntries(Object.entries({
    request: target.request?.trim() || undefined,
    scene: value(sceneFinal),
    sceneDraft: value(sceneDraft),
    chapter: value(chapterFinal),
    chapterDraft: value(chapterDraft),
    synopsis: value(entry),
    book: value(book),
  }).filter(([, slug]) => slug !== undefined)) as GhostwriterChoices;
  const selection = selectGhostwriter(choices, available);
  if (!selection.slug) return { ...selection, choices, profile: null };
  const path = `ghostwriters/${selection.slug}.md`;
  const file = await store.read(path);
  return { ...selection, choices, profile: file ? parseGhostwriter(selection.slug, file.content) : null, path, ...(file ? { hash: file.hash } : {}) };
}
