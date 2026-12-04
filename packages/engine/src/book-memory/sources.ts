import { readBibleDecisions, lockedDecisions, BIBLE_DECISIONS_FILE, type BibleDecision } from "../book/bible.js";
import { referencedChapterNumber } from "../book/context.js";
import { readOutlineBook } from "../book/outline.js";
import { OUTLINE_BOOK_FILE, CANON_DIRECTORIES, chapterNumberFromSlug } from "../book/paths.js";
import type { BookFileEntry, BookStore } from "../book/store.js";
import { parseMarkdown } from "../markdown/frontmatter.js";
import { sha256Hex } from "../util/hash.js";
import { BIBLE_VISION_FILE, readBibleVision, type VisionItem } from "../vision/constitution.js";
import { memorySecretRule, type MemorySecretRule } from "./patch.js";

/**
 * What the memory is made from, read once: the summaries of the chapters (`resumes/chapters/*.md`, kept by the resume machinery), the description of the book, the locked
 * decisions, the Constitution, the index of the canon and the secrets. Never the text of a chapter. Each source has a hash; the hashes the memory was last made from
 * (`BookMemory.sources`) and the ones read now say exactly what is stale.
 */

export interface MemoryChapterSource {
  number: number;
  slug: string;
  /** `resume:<slug>`: the key of its hash. */
  key: string;
  hash: string;
  summary: string;
}

export interface BookMemorySources {
  title: string;
  language: string;
  description: { title: string; body: string; hash: string; contentDigest: string } | null;
  chapters: MemoryChapterSource[];
  /** The highest chapter that has a summary. */
  lastChapter: number;
  decisions: BibleDecision[];
  vision: VisionItem[];
  /** The index of the canon: `character:mira`, `location:harbor`. */
  canon: string[];
  secrets: MemorySecretRule[];
  /** The hash of every source, by key (`book`, `decisions`, `vision`, `canon`, `secrets`, `resume:<slug>`). */
  hashes: Record<string, string>;
}

/** Longest summary of a chapter that goes to a prompt. */
export const MEMORY_SUMMARY_MAX_CHARS = 1800;

function hasSummary(body: string): boolean {
  const text = body.replace(/^#+.*$/gm, "").replace(/[-*]\s*/g, "").trim();
  return text.length >= 30;
}

async function readAll(store: BookStore, paths: string[]): Promise<Map<string, string>> {
  const files = store.readMany ? await store.readMany(paths) : (await Promise.all(paths.map((path) => store.read(path)))).filter((file): file is NonNullable<typeof file> => file !== null);
  return new Map(files.map((file) => [file.path, file.content]));
}

const hashOf = (parts: readonly string[]) => sha256Hex(parts.join("\n")).then((hash) => hash.slice(0, 16));

/** The secrets of the book as the memory reads them (slug, title, the chapter from which a reader may know it, the words of its truth), and their files. */
export async function loadSecretRules(store: BookStore, entries?: BookFileEntry[]): Promise<{ secrets: MemorySecretRule[]; secretPaths: string[] }> {
  const files = entries ?? (await store.list());
  const secretPaths = files.map((entry) => entry.path).filter((path) => new RegExp(`^${CANON_DIRECTORIES.secret}/[^/]+\\.md$`).test(path)).sort();
  const secretContents = await readAll(store, secretPaths);
  const secrets = secretPaths.flatMap((path) => {
    const content = secretContents.get(path);
    if (content === undefined) return [];
    const document = parseMarkdown(content);
    const slug = path.slice(CANON_DIRECTORIES.secret.length + 1, -3);
    const name = [document.frontmatter.title, document.frontmatter.name].find((value): value is string => typeof value === "string" && value.trim().length > 0) ?? slug;
    const reveal = typeof document.frontmatter.reveal_in === "string" ? referencedChapterNumber(document.frontmatter.reveal_in) : typeof document.frontmatter.reveal_in === "number" ? document.frontmatter.reveal_in : undefined;
    const known = typeof document.frontmatter.known_from === "string" ? referencedChapterNumber(document.frontmatter.known_from) : typeof document.frontmatter.known_from === "number" ? document.frontmatter.known_from : undefined;
    return [memorySecretRule({ slug, title: name, truth: document.body, ...(reveal ? { revealIn: reveal } : {}), ...(known ? { knownFrom: known } : {}) })];
  });
  return { secrets, secretPaths };
}

export async function loadMemorySources(store: BookStore, entries?: BookFileEntry[]): Promise<BookMemorySources> {
  const files = entries ?? (await store.list());
  const byPath = new Map(files.map((entry) => [entry.path, entry]));
  const bookFile = await store.read("book.md");
  const bookDocument = bookFile ? parseMarkdown(bookFile.content) : null;
  const title = typeof bookDocument?.frontmatter.title === "string" ? bookDocument.frontmatter.title : "";
  const language = typeof bookDocument?.frontmatter.language === "string" ? bookDocument.frontmatter.language : "en";

  const resumePaths = files.map((entry) => entry.path).filter((path) => /^resumes\/chapters\/[^/]+\.md$/.test(path)).sort();
  const resumeContents = await readAll(store, resumePaths);
  const chapters: MemoryChapterSource[] = [];
  for (const path of resumePaths) {
    const slug = path.slice("resumes/chapters/".length, -".md".length);
    const number = chapterNumberFromSlug(slug);
    const content = resumeContents.get(path);
    if (!number || content === undefined || !hasSummary(parseMarkdown(content).body)) continue;
    chapters.push({ number, slug, key: `resume:${slug}`, hash: byPath.get(path)!.hash, summary: parseMarkdown(content).body.trim() });
  }
  chapters.sort((left, right) => left.number - right.number);

  const outline = byPath.get(OUTLINE_BOOK_FILE) ? await store.read(OUTLINE_BOOK_FILE) : null;
  let description: BookMemorySources["description"] = null;
  if (outline) {
    const { book } = await readOutlineBook(outline.content, outline.hash);
    if (book.body.trim()) description = { title: book.title, body: book.body.trim(), hash: outline.hash, contentDigest: book.contentDigest };
  }

  const decisionsFile = byPath.get(BIBLE_DECISIONS_FILE) ? await store.read(BIBLE_DECISIONS_FILE) : null;
  const decisions = decisionsFile ? lockedDecisions(readBibleDecisions(decisionsFile.content).value) : [];
  const visionFile = byPath.get(BIBLE_VISION_FILE) ? await store.read(BIBLE_VISION_FILE) : null;
  const vision = visionFile ? Object.values(readBibleVision(visionFile.content).value.sections).flat().filter((item) => item.status === "locked" || item.status === "author") : [];

  const canonKinds = ["character", "location", "faction", "item"] as const;
  const canon = files
    .map((entry) => entry.path)
    .flatMap((path) => canonKinds.flatMap((kind) => (new RegExp(`^${CANON_DIRECTORIES[kind]}/([^/]+)\\.md$`).exec(path) ? [`${kind}:${path.slice(CANON_DIRECTORIES[kind].length + 1, -3)}`] : [])))
    .sort();

  const { secrets, secretPaths } = await loadSecretRules(store, files);

  const hashes: Record<string, string> = {};
  for (const chapter of chapters) hashes[chapter.key] = chapter.hash;
  if (description) hashes.book = description.hash;
  if (decisionsFile) hashes.decisions = decisionsFile.hash;
  if (visionFile) hashes.vision = visionFile.hash;
  if (canon.length) hashes.canon = await hashOf(canon);
  if (secretPaths.length) hashes.secrets = await hashOf(secretPaths.map((path) => `${path}:${byPath.get(path)!.hash}`));
  return {
    title,
    language,
    description,
    chapters,
    lastChapter: chapters.reduce((top, chapter) => Math.max(top, chapter.number), 0),
    decisions,
    vision,
    canon,
    secrets,
    hashes,
  };
}

export interface MemoryStaleness {
  /** The keys of the sources that changed, appeared or disappeared since the memory was made. */
  changed: string[];
  /** The chapters whose summary changed or is new. */
  chapters: number[];
  /** Nothing changed: the memory is up to date. */
  current: boolean;
}

/** What is stale: the sources whose hash is not the one the memory was made from. Exact: a hash is the whole content. */
export function memoryStaleness(remembered: Readonly<Record<string, string>>, sources: Pick<BookMemorySources, "hashes" | "chapters">): MemoryStaleness {
  const keys = new Set([...Object.keys(remembered), ...Object.keys(sources.hashes)]);
  const changed = [...keys].filter((key) => remembered[key] !== sources.hashes[key]).sort();
  const chapters = sources.chapters.filter((chapter) => changed.includes(chapter.key)).map((chapter) => chapter.number);
  return { changed, chapters, current: changed.length === 0 };
}
