import { loadBookSnapshot, type BookSnapshot } from "../book/snapshot.js";
import type { BookStore } from "../book/store.js";
import { chapterNumberFromSlug } from "../book/paths.js";
import { frontmatterNumber, frontmatterString, parseMarkdown } from "../markdown/frontmatter.js";
import { slugToTitle } from "../util/text.js";
import { loadProseCandidate, parseProseCandidatePath, proseCandidateState, readProseCandidateManifest, type ProseCandidateState, type ProseCandidateStatus, type ProseCandidateTarget } from "../editorial/versions/prose.js";

/**
 * The units of the Writing environment: every chapter and every scene of the book with its three objects — the working draft (`drafts/`), the current
 * consolidated text (`chapters/`) and the proposals waiting for a choice (`editorial/candidates/prose/`) — and its Script, when it has one. A scene or a
 * chapter that exists only as a working draft is a unit too (B23): it is listed, and a proposal made from its draft gives it its first final.
 */

/** A file of a unit, with its hash. */
export interface WritingFileRef {
  path: string;
  hash: string;
}

/** A proposal of a chapter's prose, as the units list it. */
export interface WritingProposalRef {
  id: string;
  status: ProseCandidateStatus;
  state: ProseCandidateState;
  target: ProseCandidateTarget;
  origin: string;
  created_at: string;
  /** The slots of its scenes not used yet. */
  scenes: string[];
  prompt?: string;
  ghostwriter?: string;
}

/** A scene: its place, its title, and its objects. */
export interface WritingScene {
  /** The name of its file (`003-the-key`), the same in `chapters/`, `drafts/` and `scripts/`. */
  slot: string;
  number: number;
  title: string;
  uid?: string;
  final?: WritingFileRef;
  draft?: WritingFileRef;
  script?: WritingFileRef;
  /** The proposals that wait for a choice about this scene (pending or stale), oldest first. */
  proposals: string[];
}

/** A chapter: its place, its title, its objects, its scenes and its proposals. */
export interface WritingChapter {
  slug: string;
  number: number;
  title: string;
  uid?: string;
  final?: WritingFileRef;
  draft?: WritingFileRef;
  /** It has no `chapters/<slug>/` folder: it exists only as working drafts. */
  draftOnly: boolean;
  frozen: boolean;
  scenes: WritingScene[];
  /** Its proposals that are not used, kept, discarded or replaced (being made, failed, pending, stale), oldest first. */
  proposals: WritingProposalRef[];
}

const SCENE_FILE = /^(drafts|scripts)\/([^/]+)\/(\d{3}(?:-[^/]*)?)\.md$/;
const CHAPTER_DRAFT = /^drafts\/([^/]+)\/chapter\.md$/;
const OPEN: ReadonlySet<ProseCandidateStatus> = new Set(["generating", "failed", "proposed", "partially_applied"]);

async function readMany(store: BookStore, paths: string[]): Promise<Array<{ path: string; content: string; hash: string }>> {
  if (!paths.length) return [];
  if (store.readMany) return store.readMany(paths);
  return (await Promise.all(paths.map((path) => store.read(path)))).filter((file): file is NonNullable<typeof file> => Boolean(file));
}

/** Every chapter and scene of the book with its working draft, its final, its Script and its open proposals, in the order of the book. */
export async function listWritingUnits(store: BookStore, options: { snapshot?: BookSnapshot } = {}): Promise<WritingChapter[]> {
  const snapshot = options.snapshot ?? (await loadBookSnapshot(store));
  const entries = await store.list();
  const hashes = new Map(entries.map((entry) => [entry.path, entry.hash]));
  const chapters = new Map<string, WritingChapter>();
  for (const info of snapshot.chapters) {
    chapters.set(info.slug, {
      slug: info.slug,
      number: info.number,
      title: info.title,
      ...(info.uid ? { uid: info.uid } : {}),
      ...(info.hash ? { final: { path: info.path, hash: info.hash } } : {}),
      draftOnly: false,
      frozen: Boolean(info.frozen),
      scenes: info.paragraphs.map((paragraph) => ({ slot: paragraph.slug, number: paragraph.number, title: paragraph.title, ...(paragraph.uid ? { uid: paragraph.uid } : {}), final: { path: paragraph.path, hash: paragraph.hash }, proposals: [] })),
      proposals: [],
    });
  }
  const draftChapterFiles: string[] = [];
  const draftOnlyScenes: string[] = [];
  for (const { path, hash } of entries) {
    const chapterDraft = CHAPTER_DRAFT.exec(path);
    if (chapterDraft) {
      const slug = chapterDraft[1];
      let chapter = chapters.get(slug);
      if (!chapter) {
        chapter = { slug, number: chapterNumberFromSlug(slug) ?? 0, title: slugToTitle(slug), draftOnly: true, frozen: false, scenes: [], proposals: [] };
        chapters.set(slug, chapter);
      }
      chapter.draft = { path, hash };
      if (chapter.draftOnly) draftChapterFiles.push(path);
      continue;
    }
    const scene = SCENE_FILE.exec(path);
    if (!scene || scene[1] !== "drafts") continue;
    const [, , slug, slot] = scene;
    let chapter = chapters.get(slug);
    if (!chapter) {
      chapter = { slug, number: chapterNumberFromSlug(slug) ?? 0, title: slugToTitle(slug), draftOnly: true, frozen: false, scenes: [], proposals: [] };
      chapters.set(slug, chapter);
    }
    let unit = chapter.scenes.find((entry) => entry.slot === slot);
    if (!unit) {
      unit = { slot, number: Number(slot.slice(0, 3)), title: slugToTitle(slot), proposals: [] };
      chapter.scenes.push(unit);
      draftOnlyScenes.push(path);
    }
    unit.draft = { path, hash };
  }
  // A scene's Script is listed for the scenes the book has (a final or a draft); a Script without either is the Scripting's, not a unit of the Writing.
  for (const { path, hash } of entries) {
    const scene = SCENE_FILE.exec(path);
    if (!scene || scene[1] !== "scripts") continue;
    const unit = chapters.get(scene[2])?.scenes.find((entry) => entry.slot === scene[3]);
    if (unit) unit.script = { path, hash };
  }
  // What only the drafts say: the title and the number of a chapter or a scene that has no final.
  for (const file of await readMany(store, [...draftChapterFiles, ...draftOnlyScenes])) {
    const document = parseMarkdown(file.content);
    if (document.error) continue;
    const chapterDraft = CHAPTER_DRAFT.exec(file.path);
    const title = frontmatterString(document.frontmatter, "title");
    const number = frontmatterNumber(document.frontmatter, "number");
    if (chapterDraft) {
      const chapter = chapters.get(chapterDraft[1])!;
      if (title) chapter.title = title;
      if (number && number > 0) chapter.number = number;
      continue;
    }
    const scene = SCENE_FILE.exec(file.path)!;
    const unit = chapters.get(scene[2])?.scenes.find((entry) => entry.slot === scene[3]);
    if (!unit) continue;
    if (title) unit.title = title;
    if (number && number > 0) unit.number = number;
  }
  // The open proposals of each chapter, with where each stands against the book now.
  const manifests = await readMany(store, entries.map((entry) => entry.path).filter((path) => parseProseCandidatePath(path)?.file === "manifest"));
  const read = (path: string) => store.read(path);
  const proposals = manifests.flatMap((file) => {
    const value = readProseCandidateManifest(file.content, file.path, file.hash).value;
    return value && OPEN.has(value.status) ? [value] : [];
  }).sort((left, right) => (left.created_at < right.created_at ? -1 : left.created_at > right.created_at ? 1 : left.id.localeCompare(right.id)));
  for (const manifest of proposals) {
    const loaded = await loadProseCandidate(read, manifest.id);
    if (!loaded) continue;
    const { candidate } = loaded;
    let chapter = chapters.get(candidate.chapter.slug);
    if (!chapter) {
      chapter = { slug: candidate.chapter.slug, number: candidate.chapter.number ?? chapterNumberFromSlug(candidate.chapter.slug) ?? 0, title: candidate.chapter.title, draftOnly: true, frozen: false, scenes: [], proposals: [] };
      chapters.set(chapter.slug, chapter);
    }
    const open = candidate.slots.filter((slot) => !candidate.applied.includes(slot));
    chapter.proposals.push({
      id: candidate.id,
      status: candidate.status,
      state: proseCandidateState(candidate, hashes),
      target: candidate.target,
      origin: candidate.origin,
      created_at: candidate.created_at,
      scenes: open,
      ...(candidate.prompt ? { prompt: candidate.prompt } : {}),
      ...(candidate.ghostwriter ? { ghostwriter: candidate.ghostwriter.slug } : {}),
    });
    for (const slot of open) chapter.scenes.find((entry) => entry.slot === slot)?.proposals.push(candidate.id);
  }
  return [...chapters.values()]
    .map((chapter) => ({ ...chapter, scenes: chapter.scenes.sort((left, right) => left.number - right.number || left.slot.localeCompare(right.slot)) }))
    .sort((left, right) => left.number - right.number || left.slug.localeCompare(right.slug));
}
