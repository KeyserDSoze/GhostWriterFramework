import { FrontmatterError, parseMarkdown, renderMarkdown } from "../markdown/frontmatter.js";
import { BOOK_FILE, outlineChapterPath } from "../book/paths.js";
import type { BookSnapshot } from "../book/snapshot.js";
import type { ParsedOutline } from "../book/outline.js";
import type { BookFileChange, BookStore } from "../book/store.js";
import { chapterKey, isUid, newUid, readRef, refTarget, sceneKey, type NarrativeRef, type RefSegment } from "./refs.js";

/**
 * Where the stable uids of a book are, and how a reference finds what it names. The uids live in the files (`uid:` of `book.md`, of every
 * `chapter.md`, of a scene and of an entry of the Synopsis), so a rename, a renumbering or a move of an entry keeps them; this index is
 * derived from the snapshot and the outline and is never saved. An entry of the Synopsis and the written chapter of the same number share
 * the uid when both have one; when only one has it, the other is linked by number.
 */

export interface UidChapter {
  uid?: string;
  number: number;
  /** The slug of the written chapter (`007-the-wreck`), when the chapter is written. */
  slug?: string;
  title: string;
  /** `chapters/<slug>/chapter.md` of the written chapter. */
  path?: string;
  /** `outline/chapters/<NNN>.md` of its entry in the Synopsis. */
  outlinePath?: string;
  written: boolean;
}

export interface UidScene {
  uid?: string;
  chapterSlug: string;
  chapterUid?: string;
  chapterNumber: number;
  slug: string;
  number: number;
  title: string;
  path: string;
}

export interface UidIndex {
  bookUid?: string;
  chapters: UidChapter[];
  scenes: UidScene[];
  chapterByUid: Map<string, UidChapter>;
  chapterByNumber: Map<number, UidChapter>;
  chapterBySlug: Map<string, UidChapter>;
  sceneByUid: Map<string, UidScene>;
  /** `<chapter-slug>#<scene-slug>` → scene. */
  sceneBySlug: Map<string, UidScene>;
  /** Two files that claim the same uid: the second is not indexed by it, and the problem is said. */
  duplicates: Array<{ uid: string; paths: string[] }>;
}

function outlineUid(entry: { frontmatter: Record<string, unknown> }): string | undefined {
  const value = entry.frontmatter.uid;
  return typeof value === "string" && isUid(value.trim(), "chapter") ? value.trim() : undefined;
}

/** The index of the uids of a book, from its snapshot and (when given) its parsed Synopsis. */
export function buildUidIndex(snapshot: BookSnapshot, outline?: Pick<ParsedOutline, "chapters"> | null): UidIndex {
  const index: UidIndex = {
    ...(snapshot.book.uid && isUid(snapshot.book.uid, "book") ? { bookUid: snapshot.book.uid } : {}),
    chapters: [],
    scenes: [],
    chapterByUid: new Map(),
    chapterByNumber: new Map(),
    chapterBySlug: new Map(),
    sceneByUid: new Map(),
    sceneBySlug: new Map(),
    duplicates: [],
  };
  const claimed = new Map<string, string[]>();
  const claim = (uid: string | undefined, path: string): string | undefined => {
    if (!uid) return undefined;
    const paths = claimed.get(uid) ?? [];
    paths.push(path);
    claimed.set(uid, paths);
    return paths.length === 1 ? uid : undefined;
  };
  for (const chapter of snapshot.chapters) {
    const uid = chapter.uid && isUid(chapter.uid, "chapter") ? claim(chapter.uid, chapter.path) : undefined;
    const record: UidChapter = { ...(uid ? { uid } : {}), number: chapter.number, slug: chapter.slug, title: chapter.title, path: chapter.path, written: true };
    index.chapters.push(record);
    if (uid) index.chapterByUid.set(uid, record);
    if (chapter.number > 0 && !index.chapterByNumber.has(chapter.number)) index.chapterByNumber.set(chapter.number, record);
    index.chapterBySlug.set(chapter.slug, record);
    for (const paragraph of chapter.paragraphs) {
      const sceneUid = paragraph.uid && isUid(paragraph.uid, "scene") ? claim(paragraph.uid, paragraph.path) : undefined;
      const scene: UidScene = {
        ...(sceneUid ? { uid: sceneUid } : {}),
        chapterSlug: chapter.slug,
        ...(uid ? { chapterUid: uid } : {}),
        chapterNumber: chapter.number,
        slug: paragraph.slug,
        number: paragraph.number,
        title: paragraph.title,
        path: paragraph.path,
      };
      index.scenes.push(scene);
      if (sceneUid) index.sceneByUid.set(sceneUid, scene);
      index.sceneBySlug.set(`${chapter.slug}#${paragraph.slug}`, scene);
    }
  }
  for (const entry of outline?.chapters ?? []) {
    const uid = outlineUid(entry);
    const written = index.chapterByNumber.get(entry.number);
    if (written && (!uid || !written.uid || written.uid === uid)) {
      written.outlinePath = entry.path;
      if (uid && !written.uid) {
        const accepted = claim(uid, entry.path);
        if (accepted) {
          written.uid = accepted;
          index.chapterByUid.set(accepted, written);
        }
      } else if (uid && written.uid === uid) {
        // The same uid in the entry and in the chapter: one identity, claimed once.
      }
      continue;
    }
    const accepted = uid ? claim(uid, entry.path) : undefined;
    const record: UidChapter = { ...(accepted ? { uid: accepted } : {}), number: entry.number, title: entry.title, outlinePath: entry.path, written: false };
    index.chapters.push(record);
    if (accepted) index.chapterByUid.set(accepted, record);
    if (!index.chapterByNumber.has(entry.number)) index.chapterByNumber.set(entry.number, record);
  }
  for (const [uid, paths] of claimed) if (paths.length > 1) index.duplicates.push({ uid, paths });
  index.chapters.sort((left, right) => left.number - right.number);
  return index;
}

export type RefResolutionStatus =
  /** Found by its uid, or a reference that needs no uid (canon, thread, decision…). */
  | "resolved"
  /** Found by a legacy key (a number, a slug): it works now, and breaks with a renumbering or a rename. */
  | "legacy"
  /** Nothing of the book answers to it. */
  | "missing"
  /** It points into another repository: resolve it there, with the permissions of the caller. */
  | "external"
  | "invalid";

export interface RefResolution {
  status: RefResolutionStatus;
  chapter?: UidChapter;
  scene?: UidScene;
  /** The path of the file the reference names, when it names one. */
  path?: string;
  problem?: string;
}

/** What a reference names in this book (the chapter and the scene it points to, the file). Canon, threads and the other kinds resolve to their file. */
export function resolveRef(index: UidIndex, ref: string | NarrativeRef, files?: ReadonlyMap<string, string> | ReadonlySet<string>): RefResolution {
  const parsed = typeof ref === "string" ? readRef(ref) : { ref };
  if (!parsed.ref) return { status: "invalid", problem: parsed.problem };
  const value = parsed.ref;
  if (value.scope && !(value.scope.kind === "book" && index.bookUid && value.scope.id === index.bookUid)) return { status: "external" };
  let chapter: UidChapter | undefined;
  let legacy = false;
  for (const segment of value.segments) {
    if (segment.kind === "chapter") {
      const key = chapterKey(segment.id);
      if ("uid" in key) chapter = index.chapterByUid.get(key.uid);
      else if ("number" in key) {
        chapter = index.chapterByNumber.get(key.number);
        legacy = true;
      } else {
        chapter = index.chapterBySlug.get(key.slug);
        legacy = true;
      }
      if (!chapter) return { status: "missing", problem: `no chapter answers to ${segment.id}` };
      continue;
    }
    if (segment.kind === "scene") {
      const key = sceneKey(segment.id);
      if ("invalid" in key) return { status: "invalid", problem: `«${segment.id}» is not a scene key` };
      const scene = "uid" in key ? index.sceneByUid.get(key.uid) : index.sceneBySlug.get(`${key.chapter}#${key.scene}`);
      if (!scene) return { status: "missing", problem: `no scene answers to ${segment.id}` };
      if (!("uid" in key)) legacy = true;
      if (chapter && chapter.slug && scene.chapterSlug !== chapter.slug) return { status: "missing", problem: `the scene ${segment.id} is not in the chapter of the reference` };
      return { status: legacy ? "legacy" : "resolved", scene, chapter: chapter ?? index.chapterBySlug.get(scene.chapterSlug), path: scene.path };
    }
  }
  if (chapter) return { status: legacy ? "legacy" : "resolved", chapter, path: chapter.path ?? chapter.outlinePath };
  const target = refTarget(value) as RefSegment | undefined;
  const path = target ? canonicalPathOf(target) : undefined;
  if (path && files) {
    const exists = files instanceof Map ? files.has(path) : (files as ReadonlySet<string>).has(path);
    if (!exists) return { status: "missing", path, problem: `${path} does not exist` };
  }
  return { status: "resolved", ...(path ? { path } : {}) };
}

const CANON_FOLDERS: Partial<Record<RefSegment["kind"], string>> = {
  character: "characters",
  location: "locations",
  faction: "factions",
  item: "items",
  secret: "secrets",
  "timeline-event": "timelines/events",
};

/** The file a canon reference names (`secret:the-wreck` → `secrets/the-wreck.md`); `undefined` for the kinds that are not one file each. */
export function canonicalPathOf(segment: RefSegment): string | undefined {
  const folder = CANON_FOLDERS[segment.kind];
  return folder ? `${folder}/${segment.id}.md` : undefined;
}

// ─── Assigning uids ─────────────────────────────────────────────────────────

/** `raw` with `uid:` set to `uid` in its frontmatter, every other key and the body kept; a frontmatter that cannot be read is refused. */
export function withUid(raw: string, uid: string, path?: string): string {
  const document = parseMarkdown(raw);
  if (document.error) throw new FrontmatterError(path, document.error, document.errorLine);
  return renderMarkdown({ ...document.frontmatter, uid }, document.body);
}

export interface UidAssignment {
  /** The changes that write the uids, each expecting the file as it was read: one commit. */
  changes: BookFileChange[];
  /** The uid of the book after the commit, when it was asked or it had one. */
  bookUid?: string;
  /** The uid of each chapter (by number) and scene (by `<chapter>#<scene>`) after the commit. */
  chapters: Map<number, string>;
  scenes: Map<string, string>;
}

/**
 * The commit that gives a stable uid to the chapters and scenes asked (and to the Synopsis entries of those chapters, with the same uid as the
 * written chapter), without touching anything that already has one. `chapters`: numbers; `scenes`: `<chapter-slug>#<scene-slug>`. A file that
 * cannot be read (or whose frontmatter cannot) is left alone and said in `problems`.
 */
export async function assignUids(
  store: BookStore,
  index: UidIndex,
  input: { chapters?: readonly number[]; scenes?: readonly string[]; book?: boolean },
  makeUid: (kind: "chapter" | "scene" | "book") => string = (kind) => newUid(kind),
): Promise<UidAssignment & { problems: string[] }> {
  const changes: BookFileChange[] = [];
  const problems: string[] = [];
  const chapters = new Map<number, string>();
  const scenes = new Map<string, string>();
  const write = async (path: string, uid: string): Promise<boolean> => {
    const file = await store.read(path);
    if (!file) {
      problems.push(`${path} does not exist`);
      return false;
    }
    try {
      const current = parseMarkdown(file.content).frontmatter.uid;
      if (typeof current === "string" && current.trim() === uid) return true;
      changes.push({ path, content: withUid(file.content, uid, path), expectedHash: file.hash });
      return true;
    } catch (error) {
      problems.push(`${path}: ${error instanceof Error ? error.message : String(error)}`);
      return false;
    }
  };
  let bookUid = index.bookUid;
  if (input.book && !bookUid) {
    const uid = makeUid("book");
    if (await write(BOOK_FILE, uid)) bookUid = uid;
  }
  for (const number of new Set(input.chapters ?? [])) {
    const chapter = index.chapterByNumber.get(number);
    if (!chapter) {
      problems.push(`there is no chapter ${number}`);
      continue;
    }
    const uid = chapter.uid ?? makeUid("chapter");
    let ok = true;
    if (chapter.path) ok = (await write(chapter.path, uid)) && ok;
    const outlinePath = chapter.outlinePath ?? (chapter.written ? undefined : outlineChapterPath(number));
    if (outlinePath && (await store.read(outlinePath))) ok = (await write(outlinePath, uid)) && ok;
    if (ok) chapters.set(number, uid);
  }
  for (const key of new Set(input.scenes ?? [])) {
    const scene = index.sceneBySlug.get(key);
    if (!scene) {
      problems.push(`there is no scene ${key}`);
      continue;
    }
    const uid = scene.uid ?? makeUid("scene");
    if (await write(scene.path, uid)) scenes.set(key, uid);
  }
  return { changes, ...(bookUid ? { bookUid } : {}), chapters, scenes, problems };
}
