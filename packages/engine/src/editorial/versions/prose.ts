import { isMap, parseDocument } from "yaml";
import { chapterNumberFromSlug, isSafeBookPath, paragraphSlug } from "../../book/paths.js";
import type { BookFileChange } from "../../book/store.js";
import { parseMarkdown, renderMarkdown } from "../../markdown/frontmatter.js";
import { sha256Hex } from "../../util/hash.js";
import { slugToTitle, splitFrontmatter } from "../../util/text.js";
import { identicalVersions } from "./director-choice.js";
import { EditorialVersionError } from "./synopsis.js";

/**
 * Candidates of the prose, in the core's convention of drafts: the candidate of a chapter is `drafts/<chapter>/chapter.md` (`chapter-draft`)
 * and one `drafts/<chapter>/<NNN-slug>.md` (`paragraph-draft`) per scene, each saying the candidate, the run and round, its origin and the hash
 * of the final it was made on (`base_hash`). A draft already in a slot that is not this candidate's (the author's, an earlier candidate's) is
 * archived first (`history/drafts/<chapter>/<slot>/<when>-<origin>.md`), never overwritten.
 *
 * A promotion is one set of changes for one commit: every final keeps ALL its frontmatter, exactly as it is written, and takes the body of the
 * candidate; its previous text is archived (`history/prose/<chapter>/<slot>/<when>.md`) and the draft's slot then holds it (a swap: nothing is
 * lost); a scene the chapter did not have is created. A final that changed since the candidate was made (its hash is not `base_hash`) refuses the
 * promotion: it is stale. Promoting some scenes only says that the chapter must be checked again. The frozen chapters and the locked decisions
 * are the ChangeSet's to check: wrap the changes in one (`changeSetItemsFromChanges`).
 */

export const PROSE_DRAFTS_DIRECTORY = "drafts";
export const DRAFTS_HISTORY_DIRECTORY = "history/drafts";
export const PROSE_HISTORY_DIRECTORY = "history/prose";

export const PROSE_CANDIDATE_ORIGINS = ["autopilot", "editorial", "brainstorming", "director", "author", "merge"] as const;
export type ProseCandidateOrigin = (typeof PROSE_CANDIDATE_ORIGINS)[number];

/** Scenes one candidate of a chapter may hold. */
export const PROSE_CANDIDATE_MAX_SCENES = 200;

/** How the functions read the book: a `BookStore`'s `read`. */
export type ProseReader = (path: string) => Promise<{ content: string; hash: string } | null>;

const SLOT = /^\d{3}(?:-[^/]*)?$/;

function stampOf(now: Date): string {
  return now.toISOString().replace(/[:.]/g, "-");
}

function safeChapter(slug: string): void {
  if (!slug || slug.includes("/") || !isSafeBookPath(`chapters/${slug}/chapter.md`)) throw new EditorialVersionError("invalid", `${slug} is not the folder of a chapter.`);
}

function safeSlot(chapter: string, slot: string): void {
  if (!SLOT.test(slot) || !isSafeBookPath(`drafts/${chapter}/${slot}.md`)) throw new EditorialVersionError("invalid", `${slot} is not the name of a scene of ${chapter}.`);
}

/** A file's text with its body replaced and its frontmatter kept exactly as it is written (comments, order, empty values). */
export function replaceMarkdownBody(raw: string, body: string): string {
  const text = raw.replace(/^\uFEFF/, "");
  const split = splitFrontmatter(text);
  if (!split) return `${body.trim()}\n`;
  const head = text.slice(0, text.length - split.body.length);
  return `${head}${head.endsWith("\n") ? "" : "\n"}\n${body.trim()}\n`;
}

/**
 * A file's text with some keys of its frontmatter set or removed and its body replaced: every other key stays exactly as it is written
 * (comments, order, empty values). A frontmatter that cannot be read is refused (`EditorialVersionError`): its keys would be lost.
 */
function patchMarkdown(raw: string, path: string, set: Record<string, unknown>, remove: readonly string[], body: string): string {
  const split = splitFrontmatter(raw.replace(/^\uFEFF/, ""));
  const document = parseDocument(split?.yaml ?? "");
  if (document.errors.length || (document.contents !== null && !isMap(document.contents))) throw new EditorialVersionError("invalid", `The frontmatter of ${path} cannot be read: it is never rewritten.`, [path]);
  for (const key of remove) document.delete(key);
  for (const [key, value] of Object.entries(set)) if (value !== undefined) document.set(key, value);
  const yaml = isMap(document.contents) && document.contents.items.length ? `${String(document).trimEnd()}\n` : "";
  return `---\n${yaml}---\n\n${body.trim()}\n`;
}

/** One scene of a candidate. */
export interface ProseCandidateScene {
  /** The name of its file (`001-the-door`): the final it replaces; absent: made from its number and title (a new scene). */
  slug?: string;
  number: number;
  title: string;
  body: string;
  /** The stable uid of the scene it is a version of (`sc-…`). */
  uid?: string;
}

/** A candidate of a chapter to put in the drafts: the chapter, its scenes, the candidate's id, where it came from and when. */
export interface WriteProseCandidateInput {
  read: ProseReader;
  chapter: { slug: string; uid?: string; title?: string; body?: string };
  scenes: readonly ProseCandidateScene[];
  candidateId: string;
  run?: string;
  round?: number;
  origin: ProseCandidateOrigin;
  now: Date;
}

/** What writing a candidate changes, and the drafts it archived first (from their slot to the archive). */
export interface ProseCandidateWrite {
  changes: BookFileChange[];
  archived: Array<{ from: string; to: string }>;
}

function originOf(frontmatter: Record<string, unknown>): string {
  return typeof frontmatter.origin === "string" && /^[a-z][a-z-]{0,39}$/.test(frontmatter.origin) ? frontmatter.origin : "author";
}

/**
 * The changes that put a candidate of a chapter in the drafts (see the module): a draft of another hand in a slot is archived first, then the
 * candidate is written there, expecting what was read. Throws `EditorialVersionError` (`invalid`) for an unsafe folder or name, two scenes in
 * one slot, or more scenes than a candidate holds.
 */
export async function writeProseCandidate(input: WriteProseCandidateInput): Promise<ProseCandidateWrite> {
  const chapter = input.chapter.slug;
  safeChapter(chapter);
  if (input.scenes.length > PROSE_CANDIDATE_MAX_SCENES) throw new EditorialVersionError("invalid", `A candidate holds at most ${PROSE_CANDIDATE_MAX_SCENES} scenes: this one has ${input.scenes.length}.`);
  const stamp = stampOf(input.now);
  const at = input.now.toISOString();
  const changes: BookFileChange[] = [];
  const archived: Array<{ from: string; to: string }> = [];
  const meta = { candidate: input.candidateId, ...(input.run ? { run: input.run } : {}), ...(input.round ? { round: input.round } : {}), origin: input.origin };
  /** The slot as it is: archived when it holds a draft that is not this candidate's; what its write expects. */
  const claim = async (path: string, archiveFolder: string): Promise<string | null> => {
    const existing = await input.read(path);
    if (!existing) return null;
    const document = parseMarkdown(existing.content);
    if (document.frontmatter.candidate === input.candidateId) return existing.hash;
    const to = `${archiveFolder}/${stamp}-${originOf(document.frontmatter)}.md`;
    changes.push({ path: to, content: existing.content, expectedHash: null });
    archived.push({ from: path, to });
    return existing.hash;
  };
  const slots: string[] = [];
  const writes: BookFileChange[] = [];
  for (const scene of input.scenes) {
    if (!Number.isSafeInteger(scene.number) || scene.number < 1) throw new EditorialVersionError("invalid", `A scene of the candidate has no number from 1 (${String(scene.number)}).`);
    const slot = scene.slug ?? paragraphSlug(scene.number, scene.title);
    safeSlot(chapter, slot);
    if (slots.includes(slot)) throw new EditorialVersionError("invalid", `Two scenes of the candidate are written in ${slot}.`);
    slots.push(slot);
    const path = `${PROSE_DRAFTS_DIRECTORY}/${chapter}/${slot}.md`;
    const expected = await claim(path, `${DRAFTS_HISTORY_DIRECTORY}/${chapter}/${slot}`);
    const final = await input.read(`chapters/${chapter}/${slot}.md`);
    writes.push({
      path,
      content: renderMarkdown({
        type: "paragraph-draft",
        id: `draft:paragraph:${chapter}:${slot}`,
        paragraph: `paragraph:${chapter}:${slot}`,
        chapter: `chapter:${chapter}`,
        number: scene.number,
        title: scene.title.trim() || slugToTitle(slot),
        canon: "draft",
        ...meta,
        base_hash: final?.hash,
        scene_uid: scene.uid,
        created_at: at,
      }, scene.body),
      expectedHash: expected,
    });
  }
  const chapterPath = `${PROSE_DRAFTS_DIRECTORY}/${chapter}/chapter.md`;
  const expected = await claim(chapterPath, `${DRAFTS_HISTORY_DIRECTORY}/${chapter}/chapter`);
  const final = await input.read(`chapters/${chapter}/chapter.md`);
  const finalDocument = final ? parseMarkdown(final.content) : null;
  const title = input.chapter.title ?? (typeof finalDocument?.frontmatter.title === "string" ? finalDocument.frontmatter.title : slugToTitle(chapter));
  writes.push({
    path: chapterPath,
    content: renderMarkdown({
      type: "chapter-draft",
      id: `draft:chapter:${chapter}`,
      chapter: `chapter:${chapter}`,
      number: chapterNumberFromSlug(chapter) ?? finalDocument?.frontmatter.number,
      title,
      canon: "draft",
      ...meta,
      base_hash: final?.hash,
      chapter_uid: input.chapter.uid,
      scenes: slots,
      created_at: at,
    }, input.chapter.body ?? finalDocument?.body ?? `# ${title}`),
    expectedHash: expected,
  });
  return { changes: [...changes, ...writes], archived };
}

/** A scene as the comparison sees it. */
export interface ProseSceneView {
  path: string;
  /** The name of its file, without `.md`. */
  slug: string;
  /** The name without its number (`the-door`). */
  name: string;
  number: number;
  uid?: string;
  title: string;
  body: string;
  hash?: string;
}

/** A final and the draft that is its version: matched by uid, by slug (the name of the file without its number, so that a reordered scene is found), or by number. */
export interface ProseScenePair {
  final: ProseSceneView;
  draft: ProseSceneView;
  matchedBy: "uid" | "slug" | "number";
  identical: boolean;
  /** Its place in the chapter changed. */
  moved: boolean;
}

/** A chapter and its candidate side by side: the chapter's own text, the scenes paired, the scenes added and the scenes gone. */
export interface ProseComparison {
  chapter: { final?: ProseSceneView; draft?: ProseSceneView; identical: boolean };
  pairs: ProseScenePair[];
  /** Scenes of the drafts the chapter does not have. */
  added: ProseSceneView[];
  /** Scenes of the chapter the drafts do not have. */
  removed: ProseSceneView[];
}

function viewOf(file: { path: string; content: string; hash?: string }, slug: string, draft: boolean): ProseSceneView {
  const document = parseMarkdown(file.content);
  const declared = document.frontmatter.number;
  const number = typeof declared === "number" && Number.isSafeInteger(declared) && declared > 0 ? declared : Number(slug.slice(0, 3));
  const uid = draft ? document.frontmatter.scene_uid ?? document.frontmatter.uid : document.frontmatter.uid;
  return {
    path: file.path,
    slug,
    name: slug.replace(/^\d{3}-?/, ""),
    number,
    ...(typeof uid === "string" && uid.trim() ? { uid: uid.trim() } : {}),
    title: typeof document.frontmatter.title === "string" ? document.frontmatter.title : "",
    body: document.body,
    ...(file.hash ? { hash: file.hash } : {}),
  };
}

const byNumber = (left: ProseSceneView, right: ProseSceneView) => left.number - right.number || left.slug.localeCompare(right.slug);

/**
 * The finals of a chapter and its drafts (those of a candidate, with `candidateId`) side by side: each final paired with the draft that is its
 * version, by uid first, then by slug (without its number), then by number, so that a chapter whose scenes were reordered is read right; the
 * drafts without a final (`added`) and the finals without a draft (`removed`). In the order of the finals.
 */
export function compareProseCandidate(input: { finals: ReadonlyArray<{ path: string; content: string; hash?: string }>; drafts: ReadonlyArray<{ path: string; content: string; hash?: string }>; candidateId?: string }): ProseComparison {
  const finals: ProseSceneView[] = [];
  const drafts: ProseSceneView[] = [];
  let finalChapter: ProseSceneView | undefined;
  let draftChapter: ProseSceneView | undefined;
  for (const file of input.finals) {
    const match = /^chapters\/[^/]+\/(\d{3}(?:-[^/]*)?|chapter)\.md$/.exec(file.path);
    if (!match) continue;
    if (match[1] === "chapter") finalChapter = viewOf(file, "chapter", false);
    else finals.push(viewOf(file, match[1], false));
  }
  for (const file of input.drafts) {
    const match = /^drafts\/[^/]+\/(\d{3}(?:-[^/]*)?|chapter)\.md$/.exec(file.path);
    if (!match) continue;
    if (input.candidateId && parseMarkdown(file.content).frontmatter.candidate !== input.candidateId) continue;
    if (match[1] === "chapter") draftChapter = viewOf(file, "chapter", true);
    else drafts.push(viewOf(file, match[1], true));
  }
  finals.sort(byNumber);
  drafts.sort(byNumber);
  const pairs: ProseScenePair[] = [];
  const usedFinals = new Set<ProseSceneView>();
  const usedDrafts = new Set<ProseSceneView>();
  const pass = (matchedBy: ProseScenePair["matchedBy"], key: (scene: ProseSceneView) => string | undefined) => {
    for (const final of finals) {
      if (usedFinals.has(final) || !key(final)) continue;
      const draft = drafts.find((entry) => !usedDrafts.has(entry) && key(entry) === key(final));
      if (!draft) continue;
      usedFinals.add(final);
      usedDrafts.add(draft);
      pairs.push({ final, draft, matchedBy, identical: identicalVersions(final.body, draft.body), moved: final.number !== draft.number });
    }
  };
  pass("uid", (scene) => scene.uid);
  pass("slug", (scene) => scene.name || undefined);
  pass("number", (scene) => String(scene.number));
  pairs.sort((left, right) => byNumber(left.final, right.final));
  return {
    chapter: { ...(finalChapter ? { final: finalChapter } : {}), ...(draftChapter ? { draft: draftChapter } : {}), identical: Boolean(finalChapter && draftChapter && identicalVersions(finalChapter.body, draftChapter.body)) },
    pairs,
    added: drafts.filter((draft) => !usedDrafts.has(draft)),
    removed: finals.filter((final) => !usedFinals.has(final)),
  };
}

/** What to promote: the chapter, all or some of its scenes, by whom and when. */
export interface PromoteProseInput {
  read: ProseReader;
  chapterSlug: string;
  /** Only these scenes (their numbers, the names of their files, or their uids); absent: the whole candidate, with the chapter's own text. */
  scenes?: ReadonlyArray<number | string>;
  now: Date;
  by: "author" | "director";
  /** The candidate to promote; absent: the one the chapter draft names. */
  candidateId?: string;
}

/** What a promotion changes: one set of changes for one commit. */
export interface ProsePromotion {
  candidate: string;
  changes: BookFileChange[];
  /** The finals that took the candidate's text, and those it created. */
  promoted: string[];
  created: string[];
  /** Where the previous texts were archived. */
  archived: string[];
  /** Only some scenes were promoted: the chapter must be checked again as a whole. */
  needsChapterRecheck: boolean;
}

/**
 * The changes that promote a candidate of a chapter (see the module), all for ONE commit. Throws `EditorialVersionError`: `not_found` when the
 * chapter has no candidate (or not the one asked), `stale` (with the paths) when a final changed since the candidate was made on it.
 */
export async function promoteProseCandidate(input: PromoteProseInput): Promise<ProsePromotion> {
  const chapter = input.chapterSlug;
  safeChapter(chapter);
  const chapterDraftPath = `${PROSE_DRAFTS_DIRECTORY}/${chapter}/chapter.md`;
  const chapterDraft = await input.read(chapterDraftPath);
  const chapterDocument = chapterDraft ? parseMarkdown(chapterDraft.content) : null;
  const candidate = chapterDocument?.frontmatter.candidate;
  if (!chapterDraft || !chapterDocument || chapterDocument.error || typeof candidate !== "string" || (input.candidateId && candidate !== input.candidateId)) {
    throw new EditorialVersionError("not_found", `The chapter ${chapter} has no candidate ${input.candidateId ?? ""} in its drafts.`.replace(/ {2}/g, " "));
  }
  const slots = (Array.isArray(chapterDocument.frontmatter.scenes) ? chapterDocument.frontmatter.scenes : []).filter((slot): slot is string => typeof slot === "string");
  slots.forEach((slot) => safeSlot(chapter, slot));
  const stamp = stampOf(input.now);
  const at = input.now.toISOString();
  const read = await Promise.all(slots.map(async (slot) => {
    const path = `${PROSE_DRAFTS_DIRECTORY}/${chapter}/${slot}.md`;
    const draft = await input.read(path);
    const document = draft ? parseMarkdown(draft.content) : null;
    return { slot, path, draft, document };
  }));
  const wanted = input.scenes;
  const selected = read.filter(({ slot, document }) => {
    if (!wanted) return true;
    const number = document?.frontmatter.number;
    const uid = document?.frontmatter.scene_uid;
    return wanted.some((entry) => entry === slot || (typeof entry === "number" && entry === number) || (typeof entry === "string" && entry === uid));
  });
  // A slot already promoted from this candidate (it holds the final it replaced) is not promoted twice.
  const pending = selected.filter(({ document }) => document?.frontmatter.replaced_by !== candidate);
  const stale: string[] = [];
  const finals = await Promise.all(pending.map(async (entry) => ({ ...entry, final: await input.read(`chapters/${chapter}/${entry.slot}.md`) })));
  for (const entry of finals) {
    if (!entry.draft || !entry.document || entry.document.frontmatter.candidate !== candidate) {
      stale.push(entry.path);
      continue;
    }
    const base = typeof entry.document.frontmatter.base_hash === "string" ? entry.document.frontmatter.base_hash : null;
    if ((entry.final?.hash ?? null) !== base) stale.push(`chapters/${chapter}/${entry.slot}.md`);
  }
  const whole = !wanted;
  const finalChapterPath = `chapters/${chapter}/chapter.md`;
  const finalChapter = whole ? await input.read(finalChapterPath) : null;
  const chapterBase = typeof chapterDocument.frontmatter.base_hash === "string" ? chapterDocument.frontmatter.base_hash : null;
  if (whole && (finalChapter?.hash ?? null) !== chapterBase) stale.push(finalChapterPath);
  if (stale.length) throw new EditorialVersionError("stale", `The candidate ${candidate} of ${chapter} was made on texts that changed since: ${stale.join(", ")}. It is made again, never promoted over them.`, stale);

  const changes: BookFileChange[] = [];
  const promoted: string[] = [];
  const created: string[] = [];
  const archived: string[] = [];
  const swapped = async (draft: { path: string; content: string }, previous: string, finalContent: string): Promise<string> =>
    patchMarkdown(draft.content, draft.path, { origin: "previous-final", base_hash: await sha256Hex(finalContent), replaced_by: candidate, swapped_at: at, swapped_by: input.by }, ["candidate", "run", "round", "created_at"], previous);
  for (const entry of finals) {
    const body = entry.document!.body;
    const finalPath = `chapters/${chapter}/${entry.slot}.md`;
    if (!entry.final) {
      const frontmatter = entry.document!.frontmatter;
      changes.push({
        path: finalPath,
        content: renderMarkdown({ type: "paragraph", id: `paragraph:${chapter}:${entry.slot}`, chapter: `chapter:${chapter}`, number: frontmatter.number, title: frontmatter.title, uid: frontmatter.scene_uid }, body),
        expectedHash: null,
      });
      changes.push({ path: entry.path, content: null, expectedHash: entry.draft!.hash });
      created.push(finalPath);
      continue;
    }
    if (identicalVersions(parseMarkdown(entry.final.content).body, body)) continue;
    const next = replaceMarkdownBody(entry.final.content, body);
    const archive = `${PROSE_HISTORY_DIRECTORY}/${chapter}/${entry.slot}/${stamp}.md`;
    changes.push({ path: finalPath, content: next, expectedHash: entry.final.hash });
    changes.push({ path: archive, content: entry.final.content, expectedHash: null });
    changes.push({ path: entry.path, content: await swapped({ path: entry.path, content: entry.draft!.content }, parseMarkdown(entry.final.content).body, next), expectedHash: entry.draft!.hash });
    promoted.push(finalPath);
    archived.push(archive);
  }
  if (whole) {
    const body = chapterDocument.body;
    if (!finalChapter) {
      const content = renderMarkdown({ type: "chapter", id: `chapter:${chapter}`, number: chapterDocument.frontmatter.number, title: chapterDocument.frontmatter.title, uid: chapterDocument.frontmatter.chapter_uid }, body);
      changes.push({ path: finalChapterPath, content, expectedHash: null });
      changes.push({ path: chapterDraftPath, content: await swapped({ path: chapterDraftPath, content: chapterDraft.content }, body, content), expectedHash: chapterDraft.hash });
      created.push(finalChapterPath);
    } else if (identicalVersions(parseMarkdown(finalChapter.content).body, body)) {
      changes.push({ path: chapterDraftPath, content: await swapped({ path: chapterDraftPath, content: chapterDraft.content }, body, finalChapter.content), expectedHash: chapterDraft.hash });
    } else {
      const next = replaceMarkdownBody(finalChapter.content, body);
      const archive = `${PROSE_HISTORY_DIRECTORY}/${chapter}/chapter/${stamp}.md`;
      changes.push({ path: finalChapterPath, content: next, expectedHash: finalChapter.hash });
      changes.push({ path: archive, content: finalChapter.content, expectedHash: null });
      changes.push({ path: chapterDraftPath, content: await swapped({ path: chapterDraftPath, content: chapterDraft.content }, parseMarkdown(finalChapter.content).body, next), expectedHash: chapterDraft.hash });
      promoted.push(finalChapterPath);
      archived.push(archive);
    }
  }
  return { candidate, changes, promoted, created, archived, needsChapterRecheck: !whole && selected.length < read.length };
}
