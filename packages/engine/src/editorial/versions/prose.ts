import { isMap, parseDocument } from "yaml";
import { textFingerprint } from "../../book/freeze.js";
import { chapterNumberFromSlug, isSafeBookPath, paragraphSlug } from "../../book/paths.js";
import type { BookFileChange } from "../../book/store.js";
import { parseMarkdown, renderMarkdown } from "../../markdown/frontmatter.js";
import { newUid } from "../../refs/refs.js";
import { slugToTitle, splitFrontmatter } from "../../util/text.js";
import { identicalVersions } from "./director-choice.js";
import { EditorialVersionError } from "./synopsis.js";

/**
 * Proposed prose (D11): a candidate of a chapter's prose — what an editorial run, a Ghostwriter request (from the working draft, from a Script, with a
 * prompt), a merge or a rewrite proposes — lives in a folder of its own, `editorial/candidates/prose/<id>/`, never in the drafts and never over the
 * chapter: `candidate.md` (the manifest: the chapter, the order of its scenes, where it comes from, its status and the choices made on it), one
 * `<NNN-slug>.md` per scene (its prose, and the hash of the file it was made on: `base_hash`) and, when it proposes the chapter's own text, `chapter.md`.
 * So the three objects coexist: the author's working draft (`drafts/<chapter>/`, the author's alone), the current consolidated text (`chapters/<chapter>/`)
 * and the proposed one.
 *
 * Using a candidate (a promotion) is one set of changes for one commit: each final keeps ALL its frontmatter (its uid, its summary, the author's own keys,
 * as they are written) and takes the candidate's prose (and the summary the candidate proposes for it, when it proposes one); its previous text is archived
 * (`history/prose/<chapter>/<slot>/<when>.md`); a scene or a chapter.md the book does not have yet is created (a chapter written only as drafts gets its
 * first final, B23); the working draft is never touched. A candidate whose target is the draft (`target: draft`, «Generate a draft from the Script») writes the
 * working draft instead, only when the author uses it, archiving the previous one (`history/drafts/<chapter>/<slot>/<when>.md`). A target file that changed
 * since the candidate was made on it (its hash is not `base_hash`) refuses the promotion until the author has compared it again (`reviewed`); a candidate
 * that changed since it was seen (`expectedHash`) is refused too. Keeping the current text or discarding a candidate changes only its manifest: no AI, and
 * the proposal stays. The frozen chapters and the locked decisions are the ChangeSet's to check (`changeSetItemsFromChanges`).
 */

export const PROSE_CANDIDATES_DIRECTORY = "editorial/candidates/prose";
export const DRAFTS_HISTORY_DIRECTORY = "history/drafts";
export const PROSE_HISTORY_DIRECTORY = "history/prose";

export const PROSE_CANDIDATE_ORIGINS = ["autopilot", "editorial", "brainstorming", "director", "author", "merge", "ghostwriter", "feedback"] as const;
export type ProseCandidateOrigin = (typeof PROSE_CANDIDATE_ORIGINS)[number];

/** Where a candidate stands: being made (or failed while being made), waiting for a choice, the current text kept, used (all or some scenes), discarded, replaced by a newer one. */
export const PROSE_CANDIDATE_STATUSES = ["generating", "failed", "proposed", "kept_current", "applied", "partially_applied", "discarded", "superseded"] as const;
export type ProseCandidateStatus = (typeof PROSE_CANDIDATE_STATUSES)[number];

/** What a candidate replaces when it is used: the consolidated text (`final`), or the working draft (`draft`). */
export const PROSE_CANDIDATE_TARGETS = ["final", "draft"] as const;
export type ProseCandidateTarget = (typeof PROSE_CANDIDATE_TARGETS)[number];

/** What a candidate was made from (its provenance). */
export const PROSE_CANDIDATE_SOURCE_KINDS = ["draft", "script", "final", "synopsis", "candidate", "feedback", "run"] as const;
export type ProseCandidateSourceKind = (typeof PROSE_CANDIDATE_SOURCE_KINDS)[number];

/** What was chosen for a candidate. */
export const PROSE_CHOICE_ACTIONS = ["keep_current", "use_proposal", "director", "discard", "supersede"] as const;
export type ProseChoiceAction = (typeof PROSE_CHOICE_ACTIONS)[number];

/** Scenes one candidate of a chapter may hold. */
export const PROSE_CANDIDATE_MAX_SCENES = 200;

/** How the functions read the book: a `BookStore`'s `read`. */
export type ProseReader = (path: string) => Promise<{ content: string; hash: string } | null>;

const SLOT = /^\d{3}(?:-[^/]*)?$/;
const ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;
const MANIFEST_KEYS = new Set(["type", "id", "target", "chapter", "scenes", "origin", "run", "round", "prompt", "ghostwriter", "sources", "parents", "status", "choice", "history", "applied", "created_at", "updated_at", "error"]);
const SCENE_KEYS = new Set(["type", "candidate", "slot", "number", "title", "uid", "summary", "base_hash", "ghostwriter"]);
const CHAPTER_KEYS = new Set(["type", "candidate", "title", "base_hash"]);

function stampOf(now: Date): string {
  return now.toISOString().replace(/[:.]/g, "-");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function moment(value: unknown): string | undefined {
  const raw = value instanceof Date ? value.toISOString() : typeof value === "string" ? value.trim() : "";
  const time = raw ? Date.parse(raw) : Number.NaN;
  return Number.isFinite(time) ? new Date(time).toISOString() : undefined;
}

function positive(value: unknown): number | undefined {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : undefined;
}

function text(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : typeof value === "number" ? String(value) : undefined;
}

function safeChapter(slug: string): void {
  if (!slug || slug.includes("/") || slug === "." || slug === ".." || !isSafeBookPath(`chapters/${slug}/chapter.md`)) throw new EditorialVersionError("invalid", `${slug} is not the folder of a chapter.`);
}

function safeSlot(chapter: string, slot: string): void {
  if (!SLOT.test(slot) || !isSafeBookPath(`chapters/${chapter}/${slot}.md`)) throw new EditorialVersionError("invalid", `${slot} is not the name of a scene of ${chapter}.`);
}

function safeId(id: string): void {
  if (!ID.test(id)) throw new EditorialVersionError("invalid", `${id} is not the id of a candidate.`);
}

/** The folder of a candidate of the prose. */
export function proseCandidateDirectory(id: string): string {
  return `${PROSE_CANDIDATES_DIRECTORY}/${id}`;
}

/** The manifest of a candidate of the prose. */
export function proseCandidateManifestPath(id: string): string {
  return `${proseCandidateDirectory(id)}/candidate.md`;
}

/** The prose of one scene of a candidate. */
export function proseCandidateScenePath(id: string, slot: string): string {
  return `${proseCandidateDirectory(id)}/${slot}.md`;
}

/** The chapter's own text a candidate proposes. */
export function proseCandidateChapterPath(id: string): string {
  return `${proseCandidateDirectory(id)}/chapter.md`;
}

/** What a path of a candidate's folder is: its manifest, its chapter text, or a scene (its slot). `null`: no file of a candidate. */
export function parseProseCandidatePath(path: string): { id: string; file: "manifest" | "chapter" | "scene"; slot?: string } | null {
  const match = /^editorial\/candidates\/prose\/([^/]+)\/([^/]+)\.md$/.exec(path);
  if (!match || !ID.test(match[1])) return null;
  if (match[2] === "candidate") return { id: match[1], file: "manifest" };
  if (match[2] === "chapter") return { id: match[1], file: "chapter" };
  return SLOT.test(match[2]) ? { id: match[1], file: "scene", slot: match[2] } : null;
}

/** Where the target of a scene is: its final (`chapters/…`) or its working draft (`drafts/…`). */
export function proseTargetPath(target: ProseCandidateTarget, chapter: string, slot: string): string {
  return `${target === "draft" ? "drafts" : "chapters"}/${chapter}/${slot}.md`;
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
 * A file's text with some keys of its frontmatter set and its body replaced: every other key stays exactly as it is written (comments, order, empty
 * values). A frontmatter that cannot be read is refused (`EditorialVersionError`): its keys would be lost.
 */
export function patchMarkdownKeys(raw: string, path: string, set: Record<string, unknown>, body: string): string {
  const split = splitFrontmatter(raw.replace(/^\uFEFF/, ""));
  const document = parseDocument(split?.yaml ?? "");
  if (document.errors.length || (document.contents !== null && !isMap(document.contents))) throw new EditorialVersionError("invalid", `The frontmatter of ${path} cannot be read: it is never rewritten.`, [path]);
  for (const [key, value] of Object.entries(set)) if (value !== undefined) document.set(key, value);
  const yaml = isMap(document.contents) && document.contents.items.length ? `${String(document).trimEnd()}\n` : "";
  return `---\n${yaml}---\n\n${body.trim()}\n`;
}

/** Whether a file's frontmatter can be read (a file without one can). */
function readableFrontmatter(raw: string): boolean {
  const split = splitFrontmatter(raw.replace(/^\uFEFF/, ""));
  if (!split) return true;
  const document = parseDocument(split.yaml);
  return !document.errors.length && (document.contents === null || isMap(document.contents));
}

// ─── The model ───────────────────────────────────────────────────────────────

/** One scene of a candidate, as its file says it. */
export interface ProseCandidateScene {
  /** The name of the file of the scene in the chapter (`001-the-door`): the final (or the working draft) it replaces or creates. */
  slot: string;
  /** Where the candidate keeps it, and its hash as it was read. */
  path: string;
  hash?: string;
  number: number;
  title: string;
  /** The stable uid of the scene it is a version of (`sc-…`). */
  uid?: string;
  /** The summary it proposes for the scene (one or two sentences on what happens): the final takes it when the candidate is used. */
  summary?: string;
  /** The hash of the target file (the final, or the working draft) it was made on; `null`: there was none (a new scene). */
  base_hash: string | null;
  /** The Ghostwriter that wrote it, when it is not the candidate's. */
  ghostwriter?: string;
  body: string;
  extra?: Record<string, unknown>;
}

/** The chapter's own text (`chapter.md`) a candidate proposes. */
export interface ProseCandidateChapterText {
  path: string;
  hash?: string;
  /** The hash of the chapter.md it was made on; `null`: there was none. */
  base_hash: string | null;
  title?: string;
  body: string;
  extra?: Record<string, unknown>;
}

/** Where a candidate comes from: the files (or the run, the candidate) it was made from, with their hashes then. */
export interface ProseCandidateSource {
  kind: ProseCandidateSourceKind;
  path?: string;
  hash?: string;
  id?: string;
}

/** What was chosen for a candidate, by whom, when and why, on which version of the candidate. */
export interface ProseCandidateChoice {
  action: ProseChoiceAction;
  by: "author" | "director";
  at: string;
  rationale?: string;
  /** The fingerprint of the candidate the choice was made on (`proseCandidateHash`). */
  candidate_hash: string;
  /** The scenes it was about (absent: the whole candidate). */
  scenes?: string[];
}

/** A change of status of a candidate, kept in its history. */
export interface ProseCandidateEvent {
  at: string;
  from: ProseCandidateStatus;
  to: ProseCandidateStatus;
  by: string;
}

/** A candidate of a chapter's prose (see the module). */
export interface ProseCandidate {
  id: string;
  /** Its manifest, and its hash as it was read. */
  path: string;
  hash?: string;
  target: ProseCandidateTarget;
  chapter: { slug: string; uid?: string; number?: number; title: string };
  /** The slots of its scenes, in their order. */
  slots: string[];
  /** Its scenes as their files say them (in the order of `slots`; a slot whose file is missing is left out and said in `problems`). */
  scenes: ProseCandidateScene[];
  chapterText?: ProseCandidateChapterText;
  origin: ProseCandidateOrigin;
  run?: string;
  round?: number;
  /** The author's prompt it was made with. */
  prompt?: string;
  ghostwriter?: { slug: string; level?: string };
  sources: ProseCandidateSource[];
  /** The candidates it was made from (a merge, a regeneration). */
  parents: string[];
  status: ProseCandidateStatus;
  choice?: ProseCandidateChoice;
  history: ProseCandidateEvent[];
  /** The slots already used (a candidate used scene by scene). */
  applied: string[];
  created_at: string;
  updated_at?: string;
  /** Why it failed while it was being made. */
  error?: string;
  /** What it changes and why (the body of the manifest). */
  note: string;
  extra?: Record<string, unknown>;
}

function readSource(value: unknown): ProseCandidateSource | null {
  if (!isRecord(value)) return null;
  const kind = PROSE_CANDIDATE_SOURCE_KINDS.find((entry) => entry === value.kind);
  if (!kind) return null;
  return { kind, ...(text(value.path) ? { path: text(value.path) } : {}), ...(text(value.hash) ? { hash: text(value.hash) } : {}), ...(text(value.id) ? { id: text(value.id) } : {}) };
}

function readChoice(value: unknown): ProseCandidateChoice | undefined {
  if (!isRecord(value)) return undefined;
  const action = PROSE_CHOICE_ACTIONS.find((entry) => entry === value.action);
  const at = moment(value.at);
  if (!action || (value.by !== "author" && value.by !== "director") || !at) return undefined;
  const scenes = Array.isArray(value.scenes) ? value.scenes.filter((entry): entry is string => typeof entry === "string") : undefined;
  return {
    action,
    by: value.by,
    at,
    ...(text(value.rationale) ? { rationale: text(value.rationale) } : {}),
    candidate_hash: typeof value.candidate_hash === "string" ? value.candidate_hash : "",
    ...(scenes?.length ? { scenes } : {}),
  };
}

/**
 * The manifest of a candidate as its file says it, read tolerantly: what cannot be read is said in `problems`, a key this version does not know is kept.
 * `value` is `null` for a file that is not a candidate's manifest (or whose frontmatter cannot be read: it is never rewritten). Its scenes are not read
 * here (`loadProseCandidate` reads them).
 */
export function readProseCandidateManifest(content: string | null | undefined, path?: string, hash?: string): { value: ProseCandidate | null; problems: string[] } {
  if (!content) return { value: null, problems: ["the candidate is empty"] };
  const document = parseMarkdown(content);
  if (document.error) return { value: null, problems: [`the frontmatter cannot be read: ${document.error}`] };
  const fm = document.frontmatter;
  if (fm.type !== "prose-candidate") return { value: null, problems: ["the file is not a candidate of the prose (type prose-candidate)"] };
  const id = typeof fm.id === "string" && ID.test(fm.id) ? fm.id : undefined;
  const chapter = isRecord(fm.chapter) ? fm.chapter : {};
  const slug = text(chapter.slug);
  const origin = PROSE_CANDIDATE_ORIGINS.find((entry) => entry === fm.origin);
  const created = moment(fm.created_at);
  if (!id || !slug || !origin || !created) return { value: null, problems: [`the candidate has no ${!id ? "id" : !slug ? "chapter" : !origin ? "origin" : "created_at"} it can read`] };
  const problems: string[] = [];
  const target = PROSE_CANDIDATE_TARGETS.find((entry) => entry === fm.target) ?? "final";
  const status = PROSE_CANDIDATE_STATUSES.find((entry) => entry === fm.status);
  if (!status) problems.push(`status must be one of ${PROSE_CANDIDATE_STATUSES.join(", ")}: it is read as proposed`);
  const slots = (Array.isArray(fm.scenes) ? fm.scenes : []).filter((entry): entry is string => typeof entry === "string" && SLOT.test(entry));
  const choice = readChoice(fm.choice);
  if (fm.choice !== undefined && !choice) problems.push("the choice cannot be read: it is left out");
  const history = (Array.isArray(fm.history) ? fm.history : []).flatMap((value): ProseCandidateEvent[] => {
    const event = isRecord(value) ? value : {};
    const at = moment(event.at);
    const from = PROSE_CANDIDATE_STATUSES.find((entry) => entry === event.from);
    const to = PROSE_CANDIDATE_STATUSES.find((entry) => entry === event.to);
    if (!at || !from || !to || typeof event.by !== "string") {
      problems.push("an event of the history cannot be read: it is left out");
      return [];
    }
    return [{ at, from, to, by: event.by }];
  });
  const ghostwriter = isRecord(fm.ghostwriter) && text(fm.ghostwriter.slug) ? { slug: text(fm.ghostwriter.slug)!, ...(text(fm.ghostwriter.level) ? { level: text(fm.ghostwriter.level) } : {}) } : typeof fm.ghostwriter === "string" && fm.ghostwriter.trim() ? { slug: fm.ghostwriter.trim() } : undefined;
  const extra = Object.fromEntries(Object.entries(fm).filter(([key]) => !MANIFEST_KEYS.has(key)));
  const number = positive(chapter.number) ?? chapterNumberFromSlug(slug);
  return {
    value: {
      id,
      path: path ?? proseCandidateManifestPath(id),
      ...(hash ? { hash } : {}),
      target,
      chapter: { slug, ...(text(chapter.uid) ? { uid: text(chapter.uid) } : {}), ...(number ? { number } : {}), title: text(chapter.title) ?? slugToTitle(slug) },
      slots,
      scenes: [],
      origin,
      ...(text(fm.run) ? { run: text(fm.run) } : {}),
      ...(positive(fm.round) ? { round: positive(fm.round) } : {}),
      ...(text(fm.prompt) ? { prompt: text(fm.prompt) } : {}),
      ...(ghostwriter ? { ghostwriter } : {}),
      sources: (Array.isArray(fm.sources) ? fm.sources : []).map(readSource).filter((entry): entry is ProseCandidateSource => Boolean(entry)),
      parents: (Array.isArray(fm.parents) ? fm.parents : []).filter((entry): entry is string => typeof entry === "string" && ID.test(entry)),
      status: status ?? "proposed",
      ...(choice ? { choice } : {}),
      history,
      applied: (Array.isArray(fm.applied) ? fm.applied : []).filter((entry): entry is string => typeof entry === "string" && SLOT.test(entry)),
      created_at: created,
      ...(moment(fm.updated_at) ? { updated_at: moment(fm.updated_at) } : {}),
      ...(text(fm.error) ? { error: text(fm.error) } : {}),
      note: document.body,
      ...(Object.keys(extra).length ? { extra } : {}),
    },
    problems,
  };
}

/** One scene file of a candidate as it says it; `null` when it is not one (or its frontmatter cannot be read). */
export function readProseCandidateScene(content: string, path: string, hash?: string): ProseCandidateScene | null {
  const document = parseMarkdown(content);
  const fm = document.frontmatter;
  const parsed = parseProseCandidatePath(path);
  if (document.error || fm.type !== "prose-candidate-scene" || !parsed || parsed.file !== "scene") return null;
  const slot = parsed.slot!;
  const number = positive(fm.number) ?? Number(slot.slice(0, 3));
  const extra = Object.fromEntries(Object.entries(fm).filter(([key]) => !SCENE_KEYS.has(key)));
  return {
    slot,
    path,
    ...(hash ? { hash } : {}),
    number,
    title: text(fm.title) ?? slugToTitle(slot),
    ...(text(fm.uid) ? { uid: text(fm.uid) } : {}),
    ...(text(fm.summary) ? { summary: text(fm.summary) } : {}),
    base_hash: text(fm.base_hash) ?? null,
    ...(text(fm.ghostwriter) ? { ghostwriter: text(fm.ghostwriter) } : {}),
    body: document.body,
    ...(Object.keys(extra).length ? { extra } : {}),
  };
}

function readChapterText(content: string, path: string, hash?: string): ProseCandidateChapterText | null {
  const document = parseMarkdown(content);
  const fm = document.frontmatter;
  if (document.error || fm.type !== "prose-candidate-chapter") return null;
  const extra = Object.fromEntries(Object.entries(fm).filter(([key]) => !CHAPTER_KEYS.has(key)));
  return { path, ...(hash ? { hash } : {}), base_hash: text(fm.base_hash) ?? null, ...(text(fm.title) ? { title: text(fm.title) } : {}), body: document.body, ...(Object.keys(extra).length ? { extra } : {}) };
}

/** A candidate with its scenes and its chapter text, read through `read`; `null` when it has no readable manifest. */
export async function loadProseCandidate(read: ProseReader, id: string): Promise<{ candidate: ProseCandidate; problems: string[] } | null> {
  if (!ID.test(id)) return null;
  const file = await read(proseCandidateManifestPath(id));
  if (!file) return null;
  const reading = readProseCandidateManifest(file.content, proseCandidateManifestPath(id), file.hash);
  if (!reading.value) return null;
  const candidate = reading.value;
  const problems = [...reading.problems];
  const scenes = await Promise.all(candidate.slots.map(async (slot) => {
    const path = proseCandidateScenePath(id, slot);
    const scene = await read(path);
    const value = scene ? readProseCandidateScene(scene.content, path, scene.hash) : null;
    if (!value) problems.push(`${path}: the scene is missing or cannot be read`);
    return value;
  }));
  const chapterFile = await read(proseCandidateChapterPath(id));
  const chapterText = chapterFile ? readChapterText(chapterFile.content, proseCandidateChapterPath(id), chapterFile.hash) : null;
  if (chapterFile && !chapterText) problems.push(`${proseCandidateChapterPath(id)}: the chapter's text cannot be read`);
  return { candidate: { ...candidate, scenes: scenes.filter((scene): scene is ProseCandidateScene => Boolean(scene)), ...(chapterText ? { chapterText } : {}) }, problems };
}

/** The manifests of the prose candidates among the files given (each problem names its file), oldest first; `chapter`: only those of that chapter. */
export function listProseCandidates(files: ReadonlyArray<{ path: string; content: string; hash?: string }>, chapter?: string): { candidates: ProseCandidate[]; problems: string[] } {
  const candidates: ProseCandidate[] = [];
  const problems: string[] = [];
  for (const file of files) {
    if (parseProseCandidatePath(file.path)?.file !== "manifest") continue;
    const reading = readProseCandidateManifest(file.content, file.path, file.hash);
    problems.push(...reading.problems.map((problem) => `${file.path}: ${problem}`));
    if (reading.value && (!chapter || reading.value.chapter.slug === chapter)) candidates.push(reading.value);
  }
  candidates.sort((left, right) => (left.created_at < right.created_at ? -1 : left.created_at > right.created_at ? 1 : left.id.localeCompare(right.id)));
  return { candidates, problems };
}

const canonical = (value: string | undefined | null) => (value ?? "").replace(/\r\n?/g, "\n").trim();

/**
 * The fingerprint of what a candidate proposes — its target, its chapter, its scenes (their places, titles, summaries and prose) and its chapter text —:
 * a choice says the candidate it was made on, and a promotion with `expectedHash` refuses a candidate that changed since it was seen.
 */
export function proseCandidateHash(candidate: Pick<ProseCandidate, "target" | "chapter" | "scenes" | "chapterText">): string {
  return textFingerprint(JSON.stringify([
    "prose-candidate",
    candidate.target,
    candidate.chapter.slug,
    candidate.scenes.map((scene) => [scene.slot, scene.number, canonical(scene.title), canonical(scene.summary), canonical(scene.body)]),
    candidate.chapterText ? canonical(candidate.chapterText.body) : null,
  ]));
}

/** A manifest as it is written: its frontmatter (the keys it does not manage kept) and its note. */
export function serializeProseCandidate(candidate: Omit<ProseCandidate, "path" | "hash" | "scenes" | "chapterText">): string {
  return renderMarkdown({
    type: "prose-candidate",
    id: candidate.id,
    target: candidate.target,
    chapter: { slug: candidate.chapter.slug, ...(candidate.chapter.uid ? { uid: candidate.chapter.uid } : {}), ...(candidate.chapter.number ? { number: candidate.chapter.number } : {}), title: candidate.chapter.title },
    scenes: candidate.slots,
    origin: candidate.origin,
    run: candidate.run,
    round: candidate.round,
    prompt: candidate.prompt,
    ghostwriter: candidate.ghostwriter ? { slug: candidate.ghostwriter.slug, ...(candidate.ghostwriter.level ? { level: candidate.ghostwriter.level } : {}) } : undefined,
    sources: candidate.sources.length ? candidate.sources : undefined,
    parents: candidate.parents.length ? candidate.parents : undefined,
    status: candidate.status,
    choice: candidate.choice ? Object.fromEntries(Object.entries(candidate.choice).filter(([, value]) => value !== undefined)) : undefined,
    history: candidate.history.length ? candidate.history : undefined,
    applied: candidate.applied.length ? candidate.applied : undefined,
    created_at: candidate.created_at,
    updated_at: candidate.updated_at,
    error: candidate.error,
    ...(candidate.extra ?? {}),
  }, candidate.note);
}

function serializeScene(id: string, scene: Omit<ProseCandidateScene, "path" | "hash">): string {
  return renderMarkdown({
    type: "prose-candidate-scene",
    candidate: id,
    slot: scene.slot,
    number: scene.number,
    title: scene.title,
    uid: scene.uid,
    summary: scene.summary,
    base_hash: scene.base_hash,
    ghostwriter: scene.ghostwriter,
    ...(scene.extra ?? {}),
  }, scene.body);
}

function serializeChapterText(id: string, chapter: Omit<ProseCandidateChapterText, "path" | "hash">): string {
  return renderMarkdown({ type: "prose-candidate-chapter", candidate: id, title: chapter.title, base_hash: chapter.base_hash, ...(chapter.extra ?? {}) }, chapter.body);
}

// ─── Writing a candidate ─────────────────────────────────────────────────────

/** One scene a candidate proposes. */
export interface ProseCandidateSceneInput {
  /** The name of its file in the chapter (`001-the-door`); absent: made from its number and title (a new scene). */
  slug?: string;
  number: number;
  title: string;
  body: string;
  uid?: string;
  summary?: string;
  ghostwriter?: string;
  /** The hash of the target it was made on, when it is known (a candidate moved from the drafts); absent: the target is read now. */
  base?: string | null;
}

/** A candidate of a chapter to write: the chapter, its scenes, where it comes from and when. */
export interface WriteProseCandidateInput {
  read: ProseReader;
  /** Its id (`cand-…`); absent: a new one. */
  id?: string;
  /** What it replaces when it is used (default: the consolidated text). */
  target?: ProseCandidateTarget;
  /** The chapter; `body`: the chapter's own text it proposes (absent: none), `base`: the hash of the chapter.md it was made on, when it is known. */
  chapter: { slug: string; uid?: string; number?: number; title?: string; body?: string; base?: string | null };
  scenes: readonly ProseCandidateSceneInput[];
  origin: ProseCandidateOrigin;
  run?: string;
  round?: number;
  prompt?: string;
  ghostwriter?: { slug: string; level?: string };
  sources?: readonly ProseCandidateSource[];
  parents?: readonly string[];
  /** Default `proposed`; `generating` while a request writes it scene by scene, `failed` when it stopped. */
  status?: Extract<ProseCandidateStatus, "proposed" | "generating" | "failed">;
  error?: string;
  note?: string;
  /** Keys of the manifest this module does not manage (kept, with those the candidate had). */
  extra?: Record<string, unknown>;
  now: Date;
  /** The candidate as it was read, when it is written again (a request that goes on scene by scene): its files are expected as they were read. */
  existing?: ProseCandidate | null;
}

/** What writing a candidate changes, and the candidate as it will be. */
export interface ProseCandidateWrite {
  id: string;
  changes: BookFileChange[];
  candidate: ProseCandidate;
}

/**
 * The changes that write a candidate in its own folder (see the module): nothing in the drafts, nothing in the chapter. Each scene says the hash of the
 * target file it is made on (its final, or its working draft for a draft target), read now; one written again keeps the base it had. Throws
 * `EditorialVersionError` (`invalid`) for an unsafe folder, name or id, two scenes in one slot, or more scenes than a candidate holds.
 */
export async function writeProseCandidate(input: WriteProseCandidateInput): Promise<ProseCandidateWrite> {
  const chapter = input.chapter.slug;
  safeChapter(chapter);
  const id = input.id ?? input.existing?.id ?? newUid("candidate");
  safeId(id);
  if (input.scenes.length > PROSE_CANDIDATE_MAX_SCENES) throw new EditorialVersionError("invalid", `A candidate holds at most ${PROSE_CANDIDATE_MAX_SCENES} scenes: this one has ${input.scenes.length}.`);
  const target = input.target ?? input.existing?.target ?? "final";
  const at = input.now.toISOString();
  const existing = input.existing ?? null;
  const changes: BookFileChange[] = [];
  const slots: string[] = [];
  const scenes: ProseCandidateScene[] = [];
  for (const scene of input.scenes) {
    if (!Number.isSafeInteger(scene.number) || scene.number < 1) throw new EditorialVersionError("invalid", `A scene of the candidate has no number from 1 (${String(scene.number)}).`);
    const slot = scene.slug ?? paragraphSlug(scene.number, scene.title);
    safeSlot(chapter, slot);
    if (slots.includes(slot)) throw new EditorialVersionError("invalid", `Two scenes of the candidate are written in ${slot}.`);
    slots.push(slot);
    const path = proseCandidateScenePath(id, slot);
    const before = existing?.scenes.find((entry) => entry.slot === slot);
    const base = before ? before.base_hash : scene.base !== undefined ? scene.base : (await input.read(proseTargetPath(target, chapter, slot)))?.hash ?? null;
    const value: Omit<ProseCandidateScene, "path" | "hash"> = {
      slot,
      number: scene.number,
      title: scene.title.trim() || slugToTitle(slot),
      ...(scene.uid?.trim() ? { uid: scene.uid.trim() } : {}),
      ...(scene.summary?.trim() ? { summary: scene.summary.trim() } : {}),
      base_hash: base,
      ...(scene.ghostwriter?.trim() ? { ghostwriter: scene.ghostwriter.trim() } : {}),
      body: canonical(scene.body),
      ...(before?.extra ? { extra: before.extra } : {}),
    };
    const content = serializeScene(id, value);
    scenes.push({ ...value, path });
    const file = existing ? await input.read(path) : null;
    if (file?.content === content) continue;
    changes.push({ path, content, expectedHash: file?.hash ?? (existing ? undefined : null) });
  }
  // A scene a candidate written again no longer holds is removed with it: the candidate is what its manifest lists.
  for (const scene of existing?.scenes ?? []) {
    if (!slots.includes(scene.slot)) changes.push({ path: scene.path, content: null, expectedHash: scene.hash });
  }
  let chapterText: ProseCandidateChapterText | undefined;
  if (input.chapter.body !== undefined) {
    const path = proseCandidateChapterPath(id);
    const base = existing?.chapterText ? existing.chapterText.base_hash : input.chapter.base !== undefined ? input.chapter.base : (await input.read(target === "draft" ? `drafts/${chapter}/chapter.md` : `chapters/${chapter}/chapter.md`))?.hash ?? null;
    const value = { base_hash: base, ...(input.chapter.title?.trim() ? { title: input.chapter.title.trim() } : {}), body: canonical(input.chapter.body) };
    const content = serializeChapterText(id, value);
    chapterText = { ...value, path };
    const file = existing ? await input.read(path) : null;
    if (file?.content !== content) changes.push({ path, content, expectedHash: file?.hash ?? (existing ? undefined : null) });
  } else if (existing?.chapterText) {
    changes.push({ path: existing.chapterText.path, content: null, expectedHash: existing.chapterText.hash });
  }
  const status = input.status ?? "proposed";
  const manifest: Omit<ProseCandidate, "path" | "hash" | "scenes" | "chapterText"> = {
    id,
    target,
    chapter: {
      slug: chapter,
      ...((input.chapter.uid ?? existing?.chapter.uid) ? { uid: input.chapter.uid ?? existing?.chapter.uid } : {}),
      ...((input.chapter.number ?? existing?.chapter.number ?? chapterNumberFromSlug(chapter)) ? { number: input.chapter.number ?? existing?.chapter.number ?? chapterNumberFromSlug(chapter) } : {}),
      title: input.chapter.title?.trim() || existing?.chapter.title || slugToTitle(chapter),
    },
    slots,
    origin: input.origin,
    ...((input.run ?? existing?.run) ? { run: input.run ?? existing?.run } : {}),
    ...(positive(input.round ?? existing?.round) ? { round: input.round ?? existing?.round } : {}),
    ...((input.prompt ?? existing?.prompt)?.trim() ? { prompt: (input.prompt ?? existing?.prompt)!.trim() } : {}),
    ...((input.ghostwriter ?? existing?.ghostwriter) ? { ghostwriter: input.ghostwriter ?? existing?.ghostwriter } : {}),
    sources: [...(input.sources ?? existing?.sources ?? [])],
    parents: [...(input.parents ?? existing?.parents ?? [])],
    status,
    history: existing && existing.status !== status ? [...existing.history, { at, from: existing.status, to: status, by: input.origin }] : [...(existing?.history ?? [])],
    applied: [],
    created_at: existing?.created_at ?? at,
    ...(existing ? { updated_at: at } : {}),
    ...(status === "failed" && input.error?.trim() ? { error: input.error.trim() } : {}),
    note: (input.note ?? existing?.note ?? "").trim(),
    ...(existing?.extra || input.extra ? { extra: { ...(existing?.extra ?? {}), ...(input.extra ?? {}) } } : {}),
  };
  const manifestPath = proseCandidateManifestPath(id);
  changes.push({ path: manifestPath, content: serializeProseCandidate(manifest), expectedHash: existing ? existing.hash : null });
  return { id, changes, candidate: { ...manifest, path: manifestPath, scenes, ...(chapterText ? { chapterText } : {}) } };
}

// ─── Comparing ───────────────────────────────────────────────────────────────

/** A scene as the comparison sees it. */
export interface ProseSceneView {
  path: string;
  /** The name of its file, without `.md` (for a proposed scene: its slot in the chapter). */
  slug: string;
  /** The name without its number (`the-door`). */
  name: string;
  number: number;
  uid?: string;
  title: string;
  /** The summary the file says (a final's), or the one the candidate proposes. */
  summary?: string;
  body: string;
  hash?: string;
}

/** A current scene and the proposed one that is its version: matched by uid, by slug (the name of the file without its number), or by number. */
export interface ProseScenePair {
  current: ProseSceneView;
  proposed: ProseSceneView;
  matchedBy: "uid" | "slug" | "number";
  identical: boolean;
  /** Its place in the chapter changed. */
  moved: boolean;
}

/** A chapter and its candidate side by side: the chapter's own text, the scenes paired, the scenes the candidate adds and those it leaves out. */
export interface ProseComparison {
  chapter: { current?: ProseSceneView; proposed?: ProseSceneView; identical: boolean };
  pairs: ProseScenePair[];
  /** Scenes of the candidate the chapter does not have. */
  added: ProseSceneView[];
  /** Scenes of the chapter the candidate does not have. */
  removed: ProseSceneView[];
}

function currentView(file: { path: string; content: string; hash?: string }, slug: string): ProseSceneView {
  const document = parseMarkdown(file.content);
  const declared = document.frontmatter.number;
  const number = typeof declared === "number" && Number.isSafeInteger(declared) && declared > 0 ? declared : Number(slug.slice(0, 3));
  return {
    path: file.path,
    slug,
    name: slug.replace(/^\d{3}-?/, ""),
    number,
    ...(text(document.frontmatter.uid) ? { uid: text(document.frontmatter.uid) } : {}),
    title: typeof document.frontmatter.title === "string" ? document.frontmatter.title : "",
    ...(text(document.frontmatter.summary) ? { summary: text(document.frontmatter.summary) } : {}),
    body: document.body,
    ...(file.hash ? { hash: file.hash } : {}),
  };
}

function proposedView(scene: ProseCandidateScene): ProseSceneView {
  return { path: scene.path, slug: scene.slot, name: scene.slot.replace(/^\d{3}-?/, ""), number: scene.number, ...(scene.uid ? { uid: scene.uid } : {}), title: scene.title, ...(scene.summary ? { summary: scene.summary } : {}), body: scene.body, ...(scene.hash ? { hash: scene.hash } : {}) };
}

const byNumber = (left: ProseSceneView, right: ProseSceneView) => left.number - right.number || left.slug.localeCompare(right.slug);

/**
 * The current text of a chapter (its finals, or its working drafts for a draft target: the files of `current`) and a candidate side by side: each current
 * scene paired with the proposed one that is its version, by uid first, then by slug (without its number), then by number, so that a chapter whose scenes
 * were reordered is read right; the proposed scenes without a current one (`added`) and the current ones the candidate does not have (`removed`). In the
 * order of the current scenes.
 */
export function compareProseCandidate(input: { current: ReadonlyArray<{ path: string; content: string; hash?: string }>; candidate: Pick<ProseCandidate, "scenes" | "chapterText"> }): ProseComparison {
  const current: ProseSceneView[] = [];
  let currentChapter: ProseSceneView | undefined;
  for (const file of input.current) {
    const match = /^(?:chapters|drafts)\/[^/]+\/(\d{3}(?:-[^/]*)?|chapter)\.md$/.exec(file.path);
    if (!match) continue;
    if (match[1] === "chapter") currentChapter = currentView(file, "chapter");
    else current.push(currentView(file, match[1]));
  }
  const proposed = input.candidate.scenes.map(proposedView);
  const proposedChapter = input.candidate.chapterText ? { path: input.candidate.chapterText.path, slug: "chapter", name: "chapter", number: 0, title: input.candidate.chapterText.title ?? "", body: input.candidate.chapterText.body, ...(input.candidate.chapterText.hash ? { hash: input.candidate.chapterText.hash } : {}) } : undefined;
  current.sort(byNumber);
  proposed.sort(byNumber);
  const pairs: ProseScenePair[] = [];
  const usedCurrent = new Set<ProseSceneView>();
  const usedProposed = new Set<ProseSceneView>();
  const pass = (matchedBy: ProseScenePair["matchedBy"], key: (scene: ProseSceneView) => string | undefined) => {
    for (const scene of current) {
      if (usedCurrent.has(scene) || !key(scene)) continue;
      const version = proposed.find((entry) => !usedProposed.has(entry) && key(entry) === key(scene));
      if (!version) continue;
      usedCurrent.add(scene);
      usedProposed.add(version);
      pairs.push({ current: scene, proposed: version, matchedBy, identical: identicalVersions(scene.body, version.body), moved: scene.number !== version.number });
    }
  };
  pass("uid", (scene) => scene.uid);
  pass("slug", (scene) => scene.slug);
  pass("slug", (scene) => scene.name || undefined);
  pass("number", (scene) => String(scene.number));
  pairs.sort((left, right) => byNumber(left.current, right.current));
  return {
    chapter: { ...(currentChapter ? { current: currentChapter } : {}), ...(proposedChapter ? { proposed: proposedChapter } : {}), identical: Boolean(currentChapter && proposedChapter && identicalVersions(currentChapter.body, proposedChapter.body)) },
    pairs,
    added: proposed.filter((scene) => !usedProposed.has(scene)),
    removed: current.filter((scene) => !usedCurrent.has(scene)),
  };
}

/** Where a candidate stands against the book now. */
export type ProseCandidateState = "generating" | "failed" | "pending" | "stale" | "applied" | "kept_current" | "discarded";

/**
 * The target files of a candidate that changed since it was made on them (the scenes not used yet, and the chapter's text): path by path, from the hashes of
 * the files as they are now (`hashes`: path → hash of the files that exist, as `BookStore.list` gives them). A base the author compared again (`reviewed`:
 * path → the hash she saw) is not stale any more.
 */
export function proseCandidateStalePaths(candidate: Pick<ProseCandidate, "target" | "chapter" | "scenes" | "chapterText" | "applied">, hashes: ReadonlyMap<string, string>, reviewed: Readonly<Record<string, string>> = {}): string[] {
  const stale: string[] = [];
  const check = (path: string, base: string | null) => {
    const now = hashes.get(path) ?? null;
    if (now !== base && !(now !== null && reviewed[path] === now)) stale.push(path);
  };
  for (const scene of candidate.scenes) {
    if (candidate.applied.includes(scene.slot)) continue;
    check(proseTargetPath(candidate.target, candidate.chapter.slug, scene.slot), scene.base_hash);
  }
  if (candidate.chapterText) check(`${candidate.target === "draft" ? "drafts" : "chapters"}/${candidate.chapter.slug}/chapter.md`, candidate.chapterText.base_hash);
  return stale;
}

/** Where a candidate stands: being made, failed, used, kept, discarded (or replaced); else stale (a target changed since it was made) or pending. */
export function proseCandidateState(candidate: Pick<ProseCandidate, "status" | "target" | "chapter" | "scenes" | "chapterText" | "applied">, hashes: ReadonlyMap<string, string>, reviewed: Readonly<Record<string, string>> = {}): ProseCandidateState {
  switch (candidate.status) {
    case "generating":
      return "generating";
    case "failed":
      return "failed";
    case "applied":
      return "applied";
    case "kept_current":
      return proseCandidateStalePaths(candidate, hashes, reviewed).length ? "stale" : "kept_current";
    case "discarded":
    case "superseded":
      return "discarded";
    default:
      return proseCandidateStalePaths(candidate, hashes, reviewed).length ? "stale" : "pending";
  }
}

// ─── Choices that change only the candidate ─────────────────────────────────

function chosen(candidate: ProseCandidate, status: ProseCandidateStatus, choice: ProseCandidateChoice, by: string, patch: Partial<Pick<ProseCandidate, "applied">> = {}): BookFileChange {
  const { path, hash, scenes: _scenes, chapterText: _chapterText, ...rest } = candidate;
  const next = { ...rest, ...patch, status, choice, updated_at: choice.at, history: candidate.status === status ? candidate.history : [...candidate.history, { at: choice.at, from: candidate.status, to: status, by }] };
  return { path, content: serializeProseCandidate(next), expectedHash: hash };
}

/** «Keep the current text»: only the candidate changes (kept current, with the choice and its history); the chapter and the drafts do not, and the proposal stays. No AI. */
export function keepCurrentProseChanges(candidate: ProseCandidate, by: "author" | "director", now: Date, rationale?: string): BookFileChange[] {
  const choice: ProseCandidateChoice = { action: by === "director" ? "director" : "keep_current", by, at: now.toISOString(), ...(rationale?.trim() ? { rationale: rationale.trim() } : {}), candidate_hash: proseCandidateHash(candidate) };
  return [chosen(candidate, "kept_current", choice, by)];
}

/** Discarding a candidate: only its manifest changes; its files stay, to be read again. No AI. */
export function discardProseChanges(candidate: ProseCandidate, by: "author" | "director", now: Date, rationale?: string): BookFileChange[] {
  const choice: ProseCandidateChoice = { action: "discard", by, at: now.toISOString(), ...(rationale?.trim() ? { rationale: rationale.trim() } : {}), candidate_hash: proseCandidateHash(candidate) };
  return [chosen(candidate, "discarded", choice, by)];
}

/** A candidate replaced by a newer one (a regeneration): only its manifest changes, and it says which. */
export function supersedeProseChanges(candidate: ProseCandidate, by: "author" | "director", now: Date, next: string): BookFileChange[] {
  const choice: ProseCandidateChoice = { action: "supersede", by, at: now.toISOString(), rationale: `Replaced by ${next}.`, candidate_hash: proseCandidateHash(candidate) };
  return [chosen(candidate, "superseded", choice, by)];
}

// ─── Using a candidate ───────────────────────────────────────────────────────

/** The candidate changed since it was seen: it is shown again before it can be used. */
export class ProseCandidateChangedError extends Error {
  constructor(message: string, readonly paths: string[] = []) {
    super(message);
    this.name = "ProseCandidateChangedError";
  }
}

/** What to promote: the candidate, all or some of its scenes, by whom and when, and what the author saw. */
export interface PromoteProseInput {
  read: ProseReader;
  candidateId: string;
  /** Only these scenes (their numbers, slots or uids); absent: the whole candidate, with the chapter's own text. */
  scenes?: ReadonlyArray<number | string>;
  now: Date;
  by: "author" | "director";
  rationale?: string;
  /** The fingerprint of the candidate as it was seen (`proseCandidateHash`): one that changed since is refused (`ProseCandidateChangedError`). */
  expectedHash?: string;
  /** Target files the author compared again with the candidate after they changed (path → the hash she saw): no longer stale for this promotion. */
  reviewed?: Readonly<Record<string, string>>;
}

/** What a promotion changes: one set of changes for one commit. */
export interface ProsePromotion {
  candidate: string;
  target: ProseCandidateTarget;
  chapter: string;
  changes: BookFileChange[];
  /** The files that took the candidate's text, and those it created. */
  promoted: string[];
  created: string[];
  /** Where the previous texts were archived. */
  archived: string[];
  /** The scenes whose final now has the summary the candidate proposes (`fresh`), and those whose summary still describes the previous text (`stale`). */
  summaries: { fresh: string[]; stale: string[] };
  /** Only some scenes were used: the chapter must be checked again as a whole. */
  needsChapterRecheck: boolean;
  status: "applied" | "partially_applied";
}

const USABLE: ReadonlySet<ProseCandidateStatus> = new Set(["proposed", "kept_current", "partially_applied"]);

function selects(entry: ReadonlyArray<number | string>, scene: ProseCandidateScene): boolean {
  return entry.some((key) => key === scene.slot || (typeof key === "number" && key === scene.number) || (typeof key === "string" && Boolean(scene.uid) && key === scene.uid));
}

/**
 * The changes that use a candidate (see the module), all for ONE commit: the targets take its prose (a final keeps every key it has, and takes the summary
 * the candidate proposes), the previous texts are archived, the missing scenes and chapter.md are created, the candidate is marked used. Throws
 * `EditorialVersionError`: `not_found` (no such candidate), `applied` (used already), `invalid` (a candidate being made, failed, discarded or replaced; a
 * target whose frontmatter cannot be read), `stale` (with the paths) when a target changed since the candidate was made on it and was not compared
 * again; and `ProseCandidateChangedError` when the candidate changed since it was seen.
 */
export async function promoteProseCandidate(input: PromoteProseInput): Promise<ProsePromotion> {
  const loaded = await loadProseCandidate(input.read, input.candidateId);
  if (!loaded) throw new EditorialVersionError("not_found", `There is no candidate ${input.candidateId} of the prose.`);
  const { candidate } = loaded;
  const chapter = candidate.chapter.slug;
  safeChapter(chapter);
  if (candidate.status === "applied") throw new EditorialVersionError("applied", `The candidate ${candidate.id} is used already.`, [candidate.path]);
  if (!USABLE.has(candidate.status)) throw new EditorialVersionError("invalid", `The candidate ${candidate.id} is ${candidate.status.replace(/_/g, " ")}: it cannot be used.`, [candidate.path]);
  if (candidate.scenes.length !== candidate.slots.length) throw new EditorialVersionError("invalid", `The candidate ${candidate.id} misses some of its scenes: ${loaded.problems.join("; ")}`, [candidate.path]);
  if (input.expectedHash !== undefined && input.expectedHash !== proseCandidateHash(candidate)) throw new ProseCandidateChangedError(`The candidate ${candidate.id} changed since it was shown: compare it again before using it.`, [candidate.path]);
  const wanted = input.scenes;
  const pending = candidate.scenes.filter((scene) => !candidate.applied.includes(scene.slot));
  const selected = wanted ? pending.filter((scene) => selects(wanted, scene)) : pending;
  const whole = !wanted;
  const reviewed = input.reviewed ?? {};
  const targets = await Promise.all(selected.map(async (scene) => ({ scene, path: proseTargetPath(candidate.target, chapter, scene.slot), file: await input.read(proseTargetPath(candidate.target, chapter, scene.slot)) })));
  const folder = candidate.target === "draft" ? "drafts" : "chapters";
  const chapterPath = `${folder}/${chapter}/chapter.md`;
  const chapterFile = await input.read(chapterPath);
  const stale: string[] = [];
  const isStale = (path: string, base: string | null, now: string | null) => now !== base && !(now !== null && reviewed[path] === now);
  for (const entry of targets) if (isStale(entry.path, entry.scene.base_hash, entry.file?.hash ?? null)) stale.push(entry.path);
  if (whole && candidate.chapterText && isStale(chapterPath, candidate.chapterText.base_hash, chapterFile?.hash ?? null)) stale.push(chapterPath);
  if (stale.length) throw new EditorialVersionError("stale", `The candidate ${candidate.id} of ${chapter} was made on texts that changed since: ${stale.join(", ")}. Compare it again before using it.`, stale);
  for (const entry of targets) {
    if (entry.file && !readableFrontmatter(entry.file.content)) throw new EditorialVersionError("invalid", `The frontmatter of ${entry.path} cannot be read: correct it before using the candidate.`, [entry.path]);
  }
  if (chapterFile && whole && candidate.chapterText && !readableFrontmatter(chapterFile.content)) throw new EditorialVersionError("invalid", `The frontmatter of ${chapterPath} cannot be read: correct it before using the candidate.`, [chapterPath]);

  const stamp = stampOf(input.now);
  const archiveFolder = candidate.target === "draft" ? DRAFTS_HISTORY_DIRECTORY : PROSE_HISTORY_DIRECTORY;
  const changes: BookFileChange[] = [];
  const promoted: string[] = [];
  const created: string[] = [];
  const archived: string[] = [];
  const fresh: string[] = [];
  const staleSummaries: string[] = [];
  for (const { scene, path, file } of targets) {
    if (!file) {
      const frontmatter = candidate.target === "draft"
        ? { type: "paragraph-draft", id: `draft:paragraph:${chapter}:${scene.slot}`, paragraph: `paragraph:${chapter}:${scene.slot}`, chapter: `chapter:${chapter}`, number: scene.number, title: scene.title, canon: "draft" }
        : { type: "paragraph", id: `paragraph:${chapter}:${scene.slot}`, chapter: `chapter:${chapter}`, number: scene.number, title: scene.title, uid: scene.uid ?? newUid("scene"), summary: scene.summary };
      changes.push({ path, content: renderMarkdown(frontmatter, scene.body), expectedHash: null });
      created.push(path);
      if (candidate.target === "final") (scene.summary ? fresh : staleSummaries).push(path);
      continue;
    }
    const document = parseMarkdown(file.content);
    const summaryChanges = candidate.target === "final" && scene.summary !== undefined && scene.summary !== text(document.frontmatter.summary);
    const sameBody = identicalVersions(document.body, scene.body);
    if (sameBody && !summaryChanges) continue;
    const next = summaryChanges ? patchMarkdownKeys(file.content, path, { summary: scene.summary }, scene.body) : replaceMarkdownBody(file.content, scene.body);
    const archive = `${archiveFolder}/${chapter}/${scene.slot}/${stamp}.md`;
    changes.push({ path, content: next, expectedHash: file.hash });
    if (!sameBody) {
      changes.push({ path: archive, content: file.content, expectedHash: null });
      archived.push(archive);
    }
    promoted.push(path);
    if (candidate.target === "final") (scene.summary ? fresh : sameBody ? fresh : staleSummaries).push(path);
  }
  // The chapter has its chapter.md: one written only as drafts gets it now (its first final), with its stable uid.
  if (!chapterFile && (selected.length || (whole && candidate.chapterText))) {
    const title = candidate.chapterText?.title ?? candidate.chapter.title;
    const body = whole && candidate.chapterText ? candidate.chapterText.body : `# ${title}`;
    const frontmatter = candidate.target === "draft"
      ? { type: "chapter-draft", id: `draft:chapter:${chapter}`, chapter: `chapter:${chapter}`, number: candidate.chapter.number, title, canon: "draft" }
      : { type: "chapter", id: `chapter:${chapter}`, number: candidate.chapter.number, title, uid: candidate.chapter.uid ?? newUid("chapter") };
    changes.push({ path: chapterPath, content: renderMarkdown(frontmatter, body), expectedHash: null });
    created.push(chapterPath);
  } else if (chapterFile && whole && candidate.chapterText && !identicalVersions(parseMarkdown(chapterFile.content).body, candidate.chapterText.body)) {
    const archive = `${archiveFolder}/${chapter}/chapter/${stamp}.md`;
    changes.push({ path: chapterPath, content: replaceMarkdownBody(chapterFile.content, candidate.chapterText.body), expectedHash: chapterFile.hash });
    changes.push({ path: archive, content: chapterFile.content, expectedHash: null });
    promoted.push(chapterPath);
    archived.push(archive);
  }
  const applied = [...candidate.applied, ...selected.map((scene) => scene.slot)];
  const status: ProsePromotion["status"] = candidate.slots.every((slot) => applied.includes(slot)) ? "applied" : "partially_applied";
  const choice: ProseCandidateChoice = { action: input.by === "director" ? "director" : "use_proposal", by: input.by, at: input.now.toISOString(), ...(input.rationale?.trim() ? { rationale: input.rationale.trim() } : {}), candidate_hash: proseCandidateHash(candidate), ...(wanted ? { scenes: selected.map((scene) => scene.slot) } : {}) };
  changes.push(chosen(candidate, status, choice, input.by, { applied }));
  return {
    candidate: candidate.id,
    target: candidate.target,
    chapter,
    changes,
    promoted,
    created,
    archived,
    summaries: { fresh, stale: staleSummaries },
    needsChapterRecheck: !whole && status === "partially_applied",
    status,
  };
}
