import { SCENE_SCRIPT_PATH } from "narrarium/script-ledger";
import { splitScriptFile } from "narrarium/script";
import type { OutlineChapterEntry, ParsedOutline } from "../book/outline.js";
import { chapterSlug, paragraphSlug } from "../book/paths.js";
import { loadBookSnapshot, type BookSnapshot, type ChapterInfo } from "../book/snapshot.js";
import type { BookStore } from "../book/store.js";
import { parseMarkdown } from "../markdown/frontmatter.js";
import { isUid } from "../refs/refs.js";
import { slugToTitle } from "../util/text.js";
import { loadOutline } from "../editorial/material.js";
import { entryUid } from "../editorial/consolidation/units.js";
import { sceneScriptTarget } from "./candidates.js";

/**
 * A chapter as the Scripting environment sees it (B08, B11): its entry of the Synopsis, the folder of its Scripts (`scripts/<slug>/`: the chapter's own
 * folder when it is written, else the folder its Scripts already use, else the one its number and title give), and its scenes in order — the written scenes
 * (each with its Script, by path or by the scene's uid), the Scripts of scenes not written yet, and, for a chapter with neither, the scenes its Synopsis entry
 * plans (`design.scene_plan`). Nothing here writes.
 */

/** A scene of a chapter in Scripting. */
export interface ScriptingScene {
  /** The name of its Script (`001-the-door`): `scripts/<chapter>/<slot>.md`. */
  slot: string;
  number: number;
  title: string;
  /** The stable uid of the scene, when it has one. */
  sceneUid?: string;
  /** Where its Script is (or would be). */
  scriptPath: string;
  /** Its Script, when it has one: the whole file, its hash and its body. */
  script?: { content: string; hash: string; body: string };
  /** Its prose (`chapters/<chapter>/<slot>.md`), when it is written. */
  prosePath?: string;
  /** Its working draft, when there is one. */
  draftPath?: string;
  /** Only planned by the Synopsis entry (no prose, no Script yet), with what the plan says of it. */
  planned?: { goal?: string; id?: string };
}

export interface ScriptingChapter {
  number: number;
  title: string;
  /** The folder of its Scripts (and of its prose, when it is written). */
  slug: string;
  uid?: string;
  /** Written: it has `chapters/<slug>/chapter.md`. */
  written: boolean;
  entry?: OutlineChapterEntry;
  scenes: ScriptingScene[];
}

const SLOT_OF = /^scripts\/[^/]+\/(\d{3}(?:-[^/]*)?)\.md$/;

function frontmatter(content: string): Record<string, unknown> {
  const document = parseMarkdown(content);
  return document.error ? {} : document.frontmatter;
}

const stringOf = (value: unknown): string | undefined => (typeof value === "string" && value.trim() ? value.trim() : undefined);

/** The folder of the Scripts of a chapter that is not written: the one its Scripts already use (by the entry's uid or the chapter's number), else its number and title. */
function plannedFolder(snapshot: BookSnapshot, scripts: ReadonlyMap<string, string>, number: number, entry: OutlineChapterEntry | undefined): string {
  const uid = entry ? entryUid(entry) : undefined;
  const folders = new Map<string, boolean>();
  for (const [path, content] of scripts) {
    const folder = path.split("/")[1];
    if (!folder || snapshot.chapters.some((chapter) => chapter.slug === folder)) continue;
    const owned = uid ? stringOf(frontmatter(content).chapter_uid) === uid : false;
    folders.set(folder, (folders.get(folder) ?? false) || owned);
  }
  const byUid = [...folders].find(([, owned]) => owned)?.[0];
  if (byUid) return byUid;
  const byNumber = [...folders.keys()].find((folder) => Number(/^(\d{3,})-/.exec(folder)?.[1]) === number);
  return byNumber ?? chapterSlug(number, entry?.title.trim() || `Chapter ${number}`);
}

/** The scenes the Synopsis entry plans (`design.scene_plan`), as scenes of the chapter. */
function plannedScenes(entry: OutlineChapterEntry | undefined, folder: string): ScriptingScene[] {
  const plan = entry?.frontmatter.design && typeof entry.frontmatter.design === "object" ? (entry.frontmatter.design as Record<string, unknown>).scene_plan : undefined;
  if (!Array.isArray(plan)) return [];
  return plan.filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object").map((item, index) => {
    const id = stringOf(item.id);
    const title = stringOf(item.title) ?? id ?? `Scene ${index + 1}`;
    const slot = paragraphSlug(index + 1, title);
    return { slot, number: index + 1, title, ...(id && isUid(id, "scene") ? { sceneUid: id } : {}), scriptPath: sceneScriptTarget(folder, slot), planned: { ...(stringOf(item.goal) ? { goal: stringOf(item.goal) } : {}), ...(id ? { id } : {}) } };
  });
}

/**
 * The chapter of number `number` (or of the folder `slug`) as Scripting sees it, from the book's files; `null` when the book has neither an entry nor a
 * chapter of that number.
 */
/** The Scripts of the scenes of a book (`scripts/<chapter>/<NNN-…>.md`), read once: what `loadScriptingChapter` reads when it is not given them. */
export async function readSceneScripts(store: BookStore, snapshot: BookSnapshot): Promise<Map<string, { content: string; hash: string }>> {
  const paths = [...snapshot.files.keys()].filter((path) => SCENE_SCRIPT_PATH.test(path));
  const files = store.readMany ? await store.readMany(paths) : (await Promise.all(paths.map((path) => store.read(path)))).filter((file): file is NonNullable<typeof file> => Boolean(file));
  return new Map(files.map((file) => [file.path, { content: file.content, hash: file.hash }]));
}

export async function loadScriptingChapter(store: BookStore, target: { number?: number; slug?: string }, preloaded: { snapshot?: BookSnapshot; outline?: ParsedOutline; scripts?: ReadonlyMap<string, { content: string; hash: string }> } = {}): Promise<ScriptingChapter | null> {
  const snapshot = preloaded.snapshot ?? (await loadBookSnapshot(store));
  const outline = preloaded.outline ?? (await loadOutline(store, snapshot));
  const written: ChapterInfo | undefined = target.slug ? snapshot.chapters.find((chapter) => chapter.slug === target.slug) : snapshot.chapters.find((chapter) => chapter.number === target.number);
  const number = written?.number ?? target.number ?? (target.slug ? Number(/^(\d{3,})-/.exec(target.slug)?.[1]) || undefined : undefined);
  if (number === undefined) return null;
  const entry = outline.chapters.find((item) => item.number === number);
  const read = preloaded.scripts ?? (await readSceneScripts(store, snapshot));
  const scripts = new Map([...read].map(([path, file]) => [path, file.content]));
  const hashes = new Map([...read].map(([path, file]) => [path, file.hash]));
  if (!written && !entry && !target.slug) return null;
  const slug = written?.slug ?? target.slug ?? plannedFolder(snapshot, scripts, number, entry);
  const own = [...scripts.keys()].filter((path) => path.startsWith(`scripts/${slug}/`));
  const byUid = new Map(own.map((path) => [stringOf(frontmatter(scripts.get(path)!).scene_uid), path] as const).filter((pair): pair is [string, string] => Boolean(pair[0])));
  const used = new Set<string>();
  const scriptOf = (path: string | undefined) => {
    if (!path || !scripts.has(path)) return undefined;
    used.add(path);
    const content = scripts.get(path)!;
    return { content, hash: hashes.get(path) ?? "", body: splitScriptFile(content).body };
  };
  const scenes: ScriptingScene[] = [];
  for (const paragraph of written?.paragraphs ?? []) {
    const byPath = sceneScriptTarget(slug, paragraph.slug);
    const path = scripts.has(byPath) ? byPath : paragraph.uid ? byUid.get(paragraph.uid) : undefined;
    const script = scriptOf(path);
    const draftPath = `drafts/${slug}/${paragraph.slug}.md`;
    scenes.push({ slot: paragraph.slug, number: paragraph.number, title: paragraph.title, ...(paragraph.uid ? { sceneUid: paragraph.uid } : {}), scriptPath: path ?? byPath, ...(script ? { script } : {}), prosePath: paragraph.path, ...(snapshot.files.has(draftPath) ? { draftPath } : {}) });
  }
  for (const path of own) {
    if (used.has(path)) continue;
    const slot = SLOT_OF.exec(path)?.[1];
    if (!slot) continue;
    const fm = frontmatter(scripts.get(path)!);
    const declared = typeof fm.number === "number" && Number.isSafeInteger(fm.number) && fm.number > 0 ? fm.number : Number(slot.slice(0, 3));
    const draftPath = `drafts/${slug}/${slot}.md`;
    scenes.push({ slot, number: declared, title: stringOf(fm.title) ?? slugToTitle(slot), ...(stringOf(fm.scene_uid) ? { sceneUid: stringOf(fm.scene_uid) } : {}), scriptPath: path, script: scriptOf(path)!, ...(snapshot.files.has(draftPath) ? { draftPath } : {}) });
  }
  if (!scenes.length) scenes.push(...plannedScenes(entry, slug));
  scenes.sort((left, right) => left.number - right.number || left.slot.localeCompare(right.slot));
  const uid = (entry && entryUid(entry)) ?? written?.uid;
  return { number, title: entry?.title.trim() || written?.title || `Chapter ${number}`, slug, ...(uid ? { uid } : {}), written: Boolean(written), ...(entry ? { entry } : {}), scenes };
}
