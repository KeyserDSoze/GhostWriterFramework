import { analyzeScript, parseScriptDocument, printScriptDocument, scriptAttr, splitScriptFile, type ScriptDocument, type ScriptNode } from "narrarium/script";
import { textFingerprint } from "../book/freeze.js";
import { chapterNumberFromSlug, isSafeBookPath, paragraphSlug } from "../book/paths.js";
import type { BookFileChange, BookStore } from "../book/store.js";
import { parseMarkdown, renderMarkdown } from "../markdown/frontmatter.js";
import { newUid } from "../refs/refs.js";
import { slugToTitle } from "../util/text.js";
import { consolidationRecord, loadConsolidationLedger } from "../editorial/consolidation/ledger.js";
import { identicalVersions } from "../editorial/versions/director-choice.js";
import { EditorialVersionError } from "../editorial/versions/synopsis.js";
import { patchScriptFrontmatter } from "./identity.js";
import { scriptMutationChanges, type ScriptMutationPlan } from "./mutation.js";
import { scriptingSceneRef } from "./units.js";

/**
 * Proposed Scripts (B11, B18): a candidate of the Scripts of a chapter — what a Ghostwriter request («Generate scene scripts»), an editorial run of the
 * Scripting presets, a merge or a regeneration with a prompt proposes — lives in a folder of its own, `editorial/candidates/script/<id>/`, never over
 * a Script: `candidate.md` (the manifest: the chapter, the order of its scenes, where it comes from, its status and the choices made on it) and one
 * `<NNN-slug>.md` per scene (its Script body, and the hash of the Script it was made on: `base_hash`). A body is a valid Script when it is written
 * (the lossless parser reads its structure), never a broken one.
 *
 * Using a candidate (`promoteScriptCandidate`) is one set of changes for one commit, through the one save path of the Scripts (`scriptMutationChanges`:
 * the ledger in the same commit, the relative gate): each Script keeps ALL its frontmatter and takes the candidate's body; its previous text is archived
 * (`history/scripts/<chapter>/<slot>/<when>.md`); a Script the scene does not have yet is created with its stable ids; nothing under `chapters/` or
 * `drafts/` is touched. A Script that changed since the candidate was made on it refuses the use until the author compared it again (`reviewed`); a
 * consolidated Script is replaced only with the author's authorisation (its baseline stays in the consolidation record); a locked block the candidate
 * loses refuses it. Keeping the current Scripts or discarding a candidate changes only its manifest: no AI, and the proposal stays.
 */

export const SCRIPT_CANDIDATES_DIRECTORY = "editorial/candidates/script";
export const SCRIPT_HISTORY_DIRECTORY = "history/scripts";

export const SCRIPT_CANDIDATE_ORIGINS = ["ghostwriter", "editorial", "merge", "director", "author", "autopilot", "copilot", "mcp"] as const;
export type ScriptCandidateOrigin = (typeof SCRIPT_CANDIDATE_ORIGINS)[number];

/** Where a candidate stands: being made (or failed while being made), waiting for a choice, the current Scripts kept, used (all or some scenes), discarded, replaced by a newer one. */
export const SCRIPT_CANDIDATE_STATUSES = ["generating", "failed", "proposed", "kept_current", "applied", "partially_applied", "discarded", "superseded"] as const;
export type ScriptCandidateStatus = (typeof SCRIPT_CANDIDATE_STATUSES)[number];

/** What a candidate was made from (its provenance). */
export const SCRIPT_CANDIDATE_SOURCE_KINDS = ["synopsis", "script", "run", "candidate", "prose", "draft"] as const;
export type ScriptCandidateSourceKind = (typeof SCRIPT_CANDIDATE_SOURCE_KINDS)[number];

export const SCRIPT_CHOICE_ACTIONS = ["keep_current", "use_proposal", "director", "discard", "supersede"] as const;
export type ScriptChoiceAction = (typeof SCRIPT_CHOICE_ACTIONS)[number];

/** Scenes one candidate may hold. */
export const SCRIPT_CANDIDATE_MAX_SCENES = 200;

/** How the functions read the book: a `BookStore`'s `read`. */
export type ScriptCandidateReader = (path: string) => Promise<{ content: string; hash: string } | null>;

const SLOT = /^\d{3}(?:-[^/]*)?$/;
const ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;
const MANIFEST_KEYS = new Set(["type", "id", "chapter", "scenes", "origin", "run", "round", "prompt", "ghostwriter", "sources", "parents", "status", "choice", "history", "applied", "created_at", "updated_at", "error"]);
const SCENE_KEYS = new Set(["type", "candidate", "slot", "number", "title", "scene_uid", "base_hash"]);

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

const stampOf = (now: Date) => now.toISOString().replace(/[:.]/g, "-");

/** A body as a candidate keeps it: line endings normalized, one final newline. */
export function canonicalScriptBody(body: string): string {
  const normalized = (body ?? "").replace(/\r\n?/g, "\n").replace(/^\n+/, "").trimEnd();
  return normalized ? `${normalized}\n` : "";
}

function safeChapter(slug: string): void {
  if (!slug || slug.includes("/") || slug === "." || slug === ".." || !isSafeBookPath(`scripts/${slug}/001.md`)) throw new EditorialVersionError("invalid", `${slug} is not the folder of a chapter.`);
}

function safeSlot(chapter: string, slot: string): void {
  if (!SLOT.test(slot) || !isSafeBookPath(`scripts/${chapter}/${slot}.md`)) throw new EditorialVersionError("invalid", `${slot} is not the name of a scene of ${chapter}.`);
}

/** The folder of a candidate of the Scripts. */
export function scriptCandidateDirectory(id: string): string {
  return `${SCRIPT_CANDIDATES_DIRECTORY}/${id}`;
}

export function scriptCandidateManifestPath(id: string): string {
  return `${scriptCandidateDirectory(id)}/candidate.md`;
}

export function scriptCandidateScenePath(id: string, slot: string): string {
  return `${scriptCandidateDirectory(id)}/${slot}.md`;
}

/** What a path of a candidate's folder is: its manifest, or a scene (its slot). `null`: no file of a candidate of the Scripts. */
export function parseScriptCandidatePath(path: string): { id: string; file: "manifest" | "scene"; slot?: string } | null {
  const match = /^editorial\/candidates\/script\/([^/]+)\/([^/]+)\.md$/.exec(path);
  if (!match || !ID.test(match[1])) return null;
  if (match[2] === "candidate") return { id: match[1], file: "manifest" };
  return SLOT.test(match[2]) ? { id: match[1], file: "scene", slot: match[2] } : null;
}

/** The Script of a scene: `scripts/<chapter>/<slot>.md`. */
export function sceneScriptTarget(chapter: string, slot: string): string {
  return `scripts/${chapter}/${slot}.md`;
}

/**
 * Why a body is not a Script that may be written (B12): its structure is unsure (a block that never closes), it has an error of its syntax, or it is
 * prose (no block, element or directive: the Script is the direction of the scene, not its text). Empty: it may be written.
 */
export function scriptBodyProblems(body: string): string[] {
  const document = parseScriptDocument(canonicalScriptBody(body));
  const problems: string[] = [];
  if (!document.nodes.some((node) => node.type !== "blank")) return ["the Script is empty"];
  for (const item of analyzeScript(document).diagnostics) {
    if (item.severity === "error") problems.push(`line ${item.line}: ${item.message}`);
  }
  const structured = document.nodes.some(function has(node: ScriptNode): boolean {
    return node.type === "container" || node.type === "primitive" || node.type === "directive" || node.type === "beat";
  });
  if (!structured) problems.push("it is prose, not a Script: write the direction of the scene in the Script's syntax (blocks, elements, directives)");
  return problems;
}

/** The locked blocks of a Script (`locked=true`): their ids, and their text for those without one. */
function lockedBlocks(document: ScriptDocument): Array<{ id?: string; text: string }> {
  const out: Array<{ id?: string; text: string }> = [];
  const visit = (nodes: readonly ScriptNode[]) => {
    for (const node of nodes) {
      if ((node.type === "container" || node.type === "primitive") && scriptAttr(node, "locked") === "true") out.push({ ...(scriptAttr(node, "id") ? { id: scriptAttr(node, "id") } : {}), text: nodeText(document, node) });
      if (node.type === "container") visit(node.children);
    }
  };
  visit(document.nodes);
  return out;
}

/** The locked blocks of `before` that `after` loses: a locked block is the author's, an agent keeps it (by its id, else word for word). */
export function lostLockedBlocks(before: string, after: string): string[] {
  const was = lockedBlocks(parseScriptDocument(canonicalScriptBody(before)));
  if (!was.length) return [];
  const now = parseScriptDocument(canonicalScriptBody(after));
  const nowLocked = lockedBlocks(now);
  const all = new Map<string, string>();
  const visit = (nodes: readonly ScriptNode[]) => {
    for (const node of nodes) {
      const id = scriptAttr(node, "id");
      if (id) all.set(id, nodeText(now, node));
      if (node.type === "container") visit(node.children);
    }
  };
  visit(now.nodes);
  const flat = (value: string) => value.replace(/\s+/g, " ").trim();
  return was.filter((block) => {
    if (block.id) return flat(all.get(block.id) ?? "") !== flat(block.text);
    return !nowLocked.some((other) => flat(other.text) === flat(block.text));
  }).map((block) => block.text.split("\n")[0].trim());
}

/** The text of one node of a document (its lines, children and closing line included). */
function nodeText(document: ScriptDocument, node: ScriptNode): string {
  return printScriptDocument({ ...document, nodes: [node], bom: false, finalNewline: false });
}

// ─── The model ───────────────────────────────────────────────────────────────

export interface ScriptCandidateScene {
  /** The name of the Script of the scene (`001-the-door`): `scripts/<chapter>/<slot>.md`, the one it replaces or creates. */
  slot: string;
  path: string;
  hash?: string;
  number: number;
  title: string;
  /** The stable uid of the scene (`sc-…`). */
  sceneUid?: string;
  /** The hash of the Script it was made on; `null`: there was none. */
  base_hash: string | null;
  /** The Script's body. */
  body: string;
  extra?: Record<string, unknown>;
}

export interface ScriptCandidateSource {
  kind: ScriptCandidateSourceKind;
  path?: string;
  hash?: string;
  id?: string;
  /** For the Synopsis entry: the ref of its unit (`chapter:<uid>`) and its fingerprint when the candidate was made (what makes a Script stale, B19). */
  ref?: string;
  fingerprint?: string;
  /** For the Synopsis entry: whether it was consolidated when the candidate was made from it. */
  consolidated?: boolean;
}

export interface ScriptCandidateChoice {
  action: ScriptChoiceAction;
  by: "author" | "director";
  at: string;
  rationale?: string;
  candidate_hash: string;
  scenes?: string[];
}

export interface ScriptCandidateEvent {
  at: string;
  from: ScriptCandidateStatus;
  to: ScriptCandidateStatus;
  by: string;
}

export interface ScriptCandidate {
  id: string;
  path: string;
  hash?: string;
  /** The chapter: the folder of its Scripts (`scripts/<slug>/`), its uid and number, its title. */
  chapter: { slug: string; uid?: string; number?: number; title: string };
  slots: string[];
  scenes: ScriptCandidateScene[];
  origin: ScriptCandidateOrigin;
  run?: string;
  round?: number;
  prompt?: string;
  ghostwriter?: { slug: string; level?: string };
  sources: ScriptCandidateSource[];
  parents: string[];
  status: ScriptCandidateStatus;
  choice?: ScriptCandidateChoice;
  history: ScriptCandidateEvent[];
  applied: string[];
  created_at: string;
  updated_at?: string;
  error?: string;
  /** What it proposes and why (the body of the manifest). */
  note: string;
  extra?: Record<string, unknown>;
}

function readSource(value: unknown): ScriptCandidateSource | null {
  if (!isRecord(value)) return null;
  const kind = SCRIPT_CANDIDATE_SOURCE_KINDS.find((entry) => entry === value.kind);
  if (!kind) return null;
  return {
    kind,
    ...(text(value.path) ? { path: text(value.path) } : {}),
    ...(text(value.hash) ? { hash: text(value.hash) } : {}),
    ...(text(value.id) ? { id: text(value.id) } : {}),
    ...(text(value.ref) ? { ref: text(value.ref) } : {}),
    ...(text(value.fingerprint) ? { fingerprint: text(value.fingerprint) } : {}),
    ...(typeof value.consolidated === "boolean" ? { consolidated: value.consolidated } : {}),
  };
}

function readChoice(value: unknown): ScriptCandidateChoice | undefined {
  if (!isRecord(value)) return undefined;
  const action = SCRIPT_CHOICE_ACTIONS.find((entry) => entry === value.action);
  const at = moment(value.at);
  if (!action || (value.by !== "author" && value.by !== "director") || !at) return undefined;
  const scenes = Array.isArray(value.scenes) ? value.scenes.filter((entry): entry is string => typeof entry === "string") : undefined;
  return { action, by: value.by, at, ...(text(value.rationale) ? { rationale: text(value.rationale) } : {}), candidate_hash: typeof value.candidate_hash === "string" ? value.candidate_hash : "", ...(scenes?.length ? { scenes } : {}) };
}

/**
 * The manifest of a candidate as its file says it, read tolerantly: what cannot be read is said in `problems`, a key this version does not know is kept.
 * `value` is `null` for a file that is not a candidate's manifest (or whose frontmatter cannot be read: it is never rewritten).
 */
export function readScriptCandidateManifest(content: string | null | undefined, path?: string, hash?: string): { value: ScriptCandidate | null; problems: string[] } {
  if (!content) return { value: null, problems: ["the candidate is empty"] };
  const document = parseMarkdown(content);
  if (document.error) return { value: null, problems: [`the frontmatter cannot be read: ${document.error}`] };
  const fm = document.frontmatter;
  if (fm.type !== "script-candidate") return { value: null, problems: ["the file is not a candidate of the Scripts (type script-candidate)"] };
  const id = typeof fm.id === "string" && ID.test(fm.id) ? fm.id : undefined;
  const chapter = isRecord(fm.chapter) ? fm.chapter : {};
  const slug = text(chapter.slug);
  const origin = SCRIPT_CANDIDATE_ORIGINS.find((entry) => entry === fm.origin);
  const created = moment(fm.created_at);
  if (!id || !slug || !origin || !created) return { value: null, problems: [`the candidate has no ${!id ? "id" : !slug ? "chapter" : !origin ? "origin" : "created_at"} it can read`] };
  const problems: string[] = [];
  const status = SCRIPT_CANDIDATE_STATUSES.find((entry) => entry === fm.status);
  if (!status) problems.push(`status must be one of ${SCRIPT_CANDIDATE_STATUSES.join(", ")}: it is read as proposed`);
  const choice = readChoice(fm.choice);
  if (fm.choice !== undefined && !choice) problems.push("the choice cannot be read: it is left out");
  const history = (Array.isArray(fm.history) ? fm.history : []).flatMap((value): ScriptCandidateEvent[] => {
    const event = isRecord(value) ? value : {};
    const at = moment(event.at);
    const from = SCRIPT_CANDIDATE_STATUSES.find((entry) => entry === event.from);
    const to = SCRIPT_CANDIDATE_STATUSES.find((entry) => entry === event.to);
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
      path: path ?? scriptCandidateManifestPath(id),
      ...(hash ? { hash } : {}),
      chapter: { slug, ...(text(chapter.uid) ? { uid: text(chapter.uid) } : {}), ...(number ? { number } : {}), title: text(chapter.title) ?? slugToTitle(slug) },
      slots: (Array.isArray(fm.scenes) ? fm.scenes : []).filter((entry): entry is string => typeof entry === "string" && SLOT.test(entry)),
      scenes: [],
      origin,
      ...(text(fm.run) ? { run: text(fm.run) } : {}),
      ...(positive(fm.round) ? { round: positive(fm.round) } : {}),
      ...(text(fm.prompt) ? { prompt: text(fm.prompt) } : {}),
      ...(ghostwriter ? { ghostwriter } : {}),
      sources: (Array.isArray(fm.sources) ? fm.sources : []).map(readSource).filter((entry): entry is ScriptCandidateSource => Boolean(entry)),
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
export function readScriptCandidateScene(content: string, path: string, hash?: string): ScriptCandidateScene | null {
  const document = parseMarkdown(content);
  const fm = document.frontmatter;
  const parsed = parseScriptCandidatePath(path);
  if (document.error || fm.type !== "script-candidate-scene" || !parsed || parsed.file !== "scene") return null;
  const slot = parsed.slot!;
  const extra = Object.fromEntries(Object.entries(fm).filter(([key]) => !SCENE_KEYS.has(key)));
  return {
    slot,
    path,
    ...(hash ? { hash } : {}),
    number: positive(fm.number) ?? Number(slot.slice(0, 3)),
    title: text(fm.title) ?? slugToTitle(slot),
    ...(text(fm.scene_uid) ? { sceneUid: text(fm.scene_uid) } : {}),
    base_hash: text(fm.base_hash) ?? null,
    body: canonicalScriptBody(document.body),
    ...(Object.keys(extra).length ? { extra } : {}),
  };
}

/** A candidate with its scenes, read through `read`; `null` when it has no readable manifest. */
export async function loadScriptCandidate(read: ScriptCandidateReader, id: string): Promise<{ candidate: ScriptCandidate; problems: string[] } | null> {
  if (!ID.test(id)) return null;
  const file = await read(scriptCandidateManifestPath(id));
  if (!file) return null;
  const reading = readScriptCandidateManifest(file.content, scriptCandidateManifestPath(id), file.hash);
  if (!reading.value) return null;
  const candidate = reading.value;
  const problems = [...reading.problems];
  const scenes = await Promise.all(candidate.slots.map(async (slot) => {
    const path = scriptCandidateScenePath(id, slot);
    const scene = await read(path);
    const value = scene ? readScriptCandidateScene(scene.content, path, scene.hash) : null;
    if (!value) problems.push(`${path}: the scene is missing or cannot be read`);
    return value;
  }));
  return { candidate: { ...candidate, scenes: scenes.filter((scene): scene is ScriptCandidateScene => Boolean(scene)) }, problems };
}

/** The manifests of the Script candidates among the files given, oldest first; `chapter`: only those of that chapter (its folder or its uid). */
export function listScriptCandidates(files: ReadonlyArray<{ path: string; content: string; hash?: string }>, chapter?: { slug?: string; uid?: string }): { candidates: ScriptCandidate[]; problems: string[] } {
  const candidates: ScriptCandidate[] = [];
  const problems: string[] = [];
  for (const file of files) {
    if (parseScriptCandidatePath(file.path)?.file !== "manifest") continue;
    const reading = readScriptCandidateManifest(file.content, file.path, file.hash);
    problems.push(...reading.problems.map((problem) => `${file.path}: ${problem}`));
    if (!reading.value) continue;
    if (chapter && !((chapter.slug && reading.value.chapter.slug === chapter.slug) || (chapter.uid && reading.value.chapter.uid === chapter.uid))) continue;
    candidates.push(reading.value);
  }
  candidates.sort((left, right) => (left.created_at < right.created_at ? -1 : left.created_at > right.created_at ? 1 : left.id.localeCompare(right.id)));
  return { candidates, problems };
}

/** The fingerprint of what a candidate proposes (its chapter and its scenes): a choice says the candidate it was made on; a promotion refuses one that changed since it was seen. */
export function scriptCandidateHash(candidate: Pick<ScriptCandidate, "chapter" | "scenes">): string {
  return textFingerprint(JSON.stringify(["script-candidate", candidate.chapter.slug, candidate.scenes.map((scene) => [scene.slot, scene.number, scene.title.trim(), scene.sceneUid ?? "", canonicalScriptBody(scene.body)])]));
}

function serializeManifest(candidate: Omit<ScriptCandidate, "path" | "hash" | "scenes">): string {
  return renderMarkdown({
    type: "script-candidate",
    id: candidate.id,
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

function serializeScene(id: string, scene: Omit<ScriptCandidateScene, "path" | "hash">): string {
  return renderMarkdown({ type: "script-candidate-scene", candidate: id, slot: scene.slot, number: scene.number, title: scene.title, scene_uid: scene.sceneUid, base_hash: scene.base_hash, ...(scene.extra ?? {}) }, scene.body);
}

// ─── Writing a candidate ─────────────────────────────────────────────────────

export interface ScriptCandidateSceneInput {
  /** The name of the Script (`001-the-door`); absent: made from its number and title (a new scene). */
  slug?: string;
  number: number;
  title: string;
  body: string;
  sceneUid?: string;
  /** The hash of the Script it was made on, when it is known; absent: the Script is read now. */
  base?: string | null;
}

export interface WriteScriptCandidateInput {
  read: ScriptCandidateReader;
  id?: string;
  chapter: { slug: string; uid?: string; number?: number; title?: string };
  scenes: readonly ScriptCandidateSceneInput[];
  origin: ScriptCandidateOrigin;
  run?: string;
  round?: number;
  prompt?: string;
  ghostwriter?: { slug: string; level?: string };
  sources?: readonly ScriptCandidateSource[];
  parents?: readonly string[];
  status?: Extract<ScriptCandidateStatus, "proposed" | "generating" | "failed">;
  error?: string;
  note?: string;
  extra?: Record<string, unknown>;
  now: Date;
  existing?: ScriptCandidate | null;
}

export interface ScriptCandidateWrite {
  id: string;
  changes: BookFileChange[];
  candidate: ScriptCandidate;
}

/**
 * The changes that write a candidate in its own folder (see the module): nothing in `scripts/`, `chapters/` or `drafts/`. Each scene says the hash of the
 * Script it is made on, read now. Throws `EditorialVersionError` (`invalid`) for an unsafe folder, name or id, two scenes in one slot, more scenes than a
 * candidate holds, or a body that is not a valid Script (`scriptBodyProblems`): a broken Script is never written.
 */
export async function writeScriptCandidate(input: WriteScriptCandidateInput): Promise<ScriptCandidateWrite> {
  const chapter = input.chapter.slug;
  safeChapter(chapter);
  const id = input.id ?? input.existing?.id ?? newUid("candidate");
  if (!ID.test(id)) throw new EditorialVersionError("invalid", `${id} is not the id of a candidate.`);
  if (input.scenes.length > SCRIPT_CANDIDATE_MAX_SCENES) throw new EditorialVersionError("invalid", `A candidate holds at most ${SCRIPT_CANDIDATE_MAX_SCENES} scenes: this one has ${input.scenes.length}.`);
  const at = input.now.toISOString();
  const existing = input.existing ?? null;
  const changes: BookFileChange[] = [];
  const slots: string[] = [];
  const scenes: ScriptCandidateScene[] = [];
  for (const scene of input.scenes) {
    if (!Number.isSafeInteger(scene.number) || scene.number < 1) throw new EditorialVersionError("invalid", `A scene of the candidate has no number from 1 (${String(scene.number)}).`);
    const slot = scene.slug ?? paragraphSlug(scene.number, scene.title);
    safeSlot(chapter, slot);
    if (slots.includes(slot)) throw new EditorialVersionError("invalid", `Two scenes of the candidate are written in ${slot}.`);
    const body = canonicalScriptBody(scene.body);
    const problems = scriptBodyProblems(body);
    if (problems.length) throw new EditorialVersionError("invalid", `The Script of ${slot} is not valid: ${problems.join("; ")}.`, [sceneScriptTarget(chapter, slot)]);
    slots.push(slot);
    const path = scriptCandidateScenePath(id, slot);
    const before = existing?.scenes.find((entry) => entry.slot === slot);
    const base = before ? before.base_hash : scene.base !== undefined ? scene.base : (await input.read(sceneScriptTarget(chapter, slot)))?.hash ?? null;
    const value: Omit<ScriptCandidateScene, "path" | "hash"> = {
      slot,
      number: scene.number,
      title: scene.title.trim() || slugToTitle(slot),
      ...(scene.sceneUid?.trim() ? { sceneUid: scene.sceneUid.trim() } : before?.sceneUid ? { sceneUid: before.sceneUid } : {}),
      base_hash: base,
      body,
      ...(before?.extra ? { extra: before.extra } : {}),
    };
    const content = serializeScene(id, value);
    scenes.push({ ...value, path });
    const file = existing ? await input.read(path) : null;
    if (file?.content === content) continue;
    changes.push({ path, content, expectedHash: file?.hash ?? (existing ? undefined : null) });
  }
  for (const scene of existing?.scenes ?? []) {
    if (!slots.includes(scene.slot)) changes.push({ path: scene.path, content: null, expectedHash: scene.hash });
  }
  const status = input.status ?? "proposed";
  const number = input.chapter.number ?? existing?.chapter.number ?? chapterNumberFromSlug(chapter);
  const manifest: Omit<ScriptCandidate, "path" | "hash" | "scenes"> = {
    id,
    chapter: { slug: chapter, ...((input.chapter.uid ?? existing?.chapter.uid) ? { uid: input.chapter.uid ?? existing?.chapter.uid } : {}), ...(number ? { number } : {}), title: input.chapter.title?.trim() || existing?.chapter.title || slugToTitle(chapter) },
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
  const manifestPath = scriptCandidateManifestPath(id);
  changes.push({ path: manifestPath, content: serializeManifest(manifest), expectedHash: existing ? existing.hash : null });
  return { id, changes, candidate: { ...manifest, path: manifestPath, scenes } };
}

// ─── Comparing ───────────────────────────────────────────────────────────────

/** A Script of a scene as the comparison sees it. */
export interface ScriptSceneView {
  path: string;
  slot: string;
  /** The name without its number (`the-door`). */
  name: string;
  number: number;
  sceneUid?: string;
  title: string;
  body: string;
  hash?: string;
}

/** One block of a scene's Script (a top-level node: a block with its children, an element, a directive, a line). */
export interface ScriptCompareBlock {
  /** Its `id` attribute, when it has one. */
  id?: string;
  kind: string;
  /** Its lines, as written. */
  text: string;
  /** Its line in the body (1-based). */
  line: number;
}

/** A block of the current Script and its version in the proposal: kept, changed, moved, added (proposed only) or removed (current only). */
export interface ScriptBlockPair {
  current?: ScriptCompareBlock;
  proposed?: ScriptCompareBlock;
  status: "same" | "changed" | "moved" | "added" | "removed";
  matchedBy?: "id" | "text" | "kind";
}

export interface ScriptScenePair {
  current: ScriptSceneView;
  proposed: ScriptSceneView;
  matchedBy: "uid" | "slot" | "name" | "number";
  identical: boolean;
  /** Its place in the chapter changed. */
  moved: boolean;
  blocks: ScriptBlockPair[];
}

export interface ScriptComparison {
  pairs: ScriptScenePair[];
  /** Scenes of the candidate the chapter's Scripts do not have. */
  added: ScriptSceneView[];
  /** Scenes with a Script the candidate does not have. */
  removed: ScriptSceneView[];
  /** The scenes kept are in another order. */
  reordered: boolean;
}

function kindOf(node: ScriptNode): string {
  switch (node.type) {
    case "container":
    case "primitive":
      return node.kind;
    case "directive":
      return `@${node.command}`;
    case "beat":
      return node.beat;
    default:
      return node.type;
  }
}

/** The top-level blocks of a body, with their text and their line. */
export function scriptBlocks(body: string): ScriptCompareBlock[] {
  const document = parseScriptDocument(canonicalScriptBody(body));
  const lines = new Map<string, number>();
  let line = 1;
  for (const node of document.nodes) {
    lines.set(node.key, line);
    line += nodeText(document, node).split("\n").length;
  }
  return document.nodes.filter((node) => node.type !== "blank").map((node) => ({ ...(scriptAttr(node, "id") ? { id: scriptAttr(node, "id") } : {}), kind: kindOf(node), text: nodeText(document, node), line: lines.get(node.key) ?? 0 }));
}

const flatText = (value: string) => value.replace(/\s+/g, " ").trim();

/**
 * The blocks of two versions of a scene's Script side by side: paired by their `id` first, then word for word (in order: the longest common sequence),
 * then by kind in order; what is left is added or removed. A pair is `same`, `changed` (its text differs) or `moved` (the same text in another place).
 */
export function compareScriptBlocks(current: string, proposed: string): ScriptBlockPair[] {
  const left = scriptBlocks(current);
  const right = scriptBlocks(proposed);
  const pairOf = new Map<number, { index: number; by: ScriptBlockPair["matchedBy"] }>();
  const usedRight = new Set<number>();
  left.forEach((block, index) => {
    if (!block.id) return;
    const match = right.findIndex((other, at) => !usedRight.has(at) && other.id === block.id);
    if (match >= 0) {
      pairOf.set(index, { index: match, by: "id" });
      usedRight.add(match);
    }
  });
  // The longest common sequence of the blocks left, word for word: what stayed in its order.
  const freeLeft = left.map((_, index) => index).filter((index) => !pairOf.has(index));
  const freeRight = right.map((_, index) => index).filter((index) => !usedRight.has(index));
  const table: number[][] = Array.from({ length: freeLeft.length + 1 }, () => new Array<number>(freeRight.length + 1).fill(0));
  for (let i = freeLeft.length - 1; i >= 0; i -= 1) {
    for (let j = freeRight.length - 1; j >= 0; j -= 1) {
      table[i][j] = flatText(left[freeLeft[i]].text) === flatText(right[freeRight[j]].text) ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1]);
    }
  }
  for (let i = 0, j = 0; i < freeLeft.length && j < freeRight.length;) {
    if (flatText(left[freeLeft[i]].text) === flatText(right[freeRight[j]].text)) {
      pairOf.set(freeLeft[i], { index: freeRight[j], by: "text" });
      usedRight.add(freeRight[j]);
      i += 1;
      j += 1;
    } else if (table[i + 1][j] >= table[i][j + 1]) i += 1;
    else j += 1;
  }
  // The same text elsewhere: a block that moved.
  left.forEach((block, index) => {
    if (pairOf.has(index)) return;
    const match = right.findIndex((other, at) => !usedRight.has(at) && flatText(other.text) === flatText(block.text));
    if (match >= 0) {
      pairOf.set(index, { index: match, by: "text" });
      usedRight.add(match);
    }
  });
  // A block of the same kind in the same stretch: the same block, changed.
  left.forEach((block, index) => {
    if (pairOf.has(index)) return;
    const before = [...pairOf.entries()].filter(([at]) => at < index).map(([, pair]) => pair.index);
    const after = [...pairOf.entries()].filter(([at]) => at > index).map(([, pair]) => pair.index);
    const from = before.length ? Math.max(...before) + 1 : 0;
    const to = after.length ? Math.min(...after) : right.length;
    for (let at = from; at < to; at += 1) {
      if (usedRight.has(at) || right[at].kind !== block.kind) continue;
      pairOf.set(index, { index: at, by: "kind" });
      usedRight.add(at);
      break;
    }
  });
  const pairs: Array<ScriptBlockPair & { order: number }> = [];
  const paired = [...pairOf.entries()].sort((a, b) => a[0] - b[0]);
  // A pair moved when its place among the pairs changed (it breaks the increasing order of the proposal's places).
  const longest = increasingRun(paired.map(([, pair]) => pair.index));
  paired.forEach(([index, pair], at) => {
    const same = flatText(left[index].text) === flatText(right[pair.index].text);
    pairs.push({ current: left[index], proposed: right[pair.index], status: !longest.has(at) ? "moved" : same ? "same" : "changed", matchedBy: pair.by, order: pair.index });
  });
  left.forEach((block, index) => {
    if (!pairOf.has(index)) pairs.push({ current: block, status: "removed", order: -1 - index });
  });
  right.forEach((block, index) => {
    if (!usedRight.has(index)) pairs.push({ proposed: block, status: "added", order: index });
  });
  // In the order of the proposal, each removed block before the first kept block that came after it.
  const placed = pairs.filter((pair) => pair.proposed).sort((a, b) => a.order - b.order);
  const removed = pairs.filter((pair) => !pair.proposed);
  const emitted = new Set<ScriptBlockPair>();
  const out: ScriptBlockPair[] = [];
  for (const pair of placed) {
    if (pair.current) {
      for (const gone of removed) {
        if (emitted.has(gone) || gone.current!.line >= pair.current.line) continue;
        emitted.add(gone);
        out.push(stripOrder(gone));
      }
    }
    out.push(stripOrder(pair));
  }
  for (const gone of removed) if (!emitted.has(gone)) out.push(stripOrder(gone));
  return out;
}

function stripOrder(pair: ScriptBlockPair & { order?: number }): ScriptBlockPair {
  const { order: _order, ...rest } = pair;
  return rest;
}

/** The positions (in `values`) of one longest strictly increasing run: the pairs that kept their order. */
function increasingRun(values: readonly number[]): Set<number> {
  const length = values.map(() => 1);
  const previous = values.map(() => -1);
  for (let i = 0; i < values.length; i += 1) {
    for (let j = 0; j < i; j += 1) {
      if (values[j] < values[i] && length[j] + 1 > length[i]) {
        length[i] = length[j] + 1;
        previous[i] = j;
      }
    }
  }
  let best = -1;
  for (let i = 0; i < values.length; i += 1) if (best < 0 || length[i] > length[best]) best = i;
  const run = new Set<number>();
  for (let at = best; at >= 0; at = previous[at]) run.add(at);
  return run;
}

function currentView(file: { path: string; content: string; hash?: string }): ScriptSceneView | null {
  const slot = /^scripts\/[^/]+\/(\d{3}(?:-[^/]*)?)\.md$/.exec(file.path)?.[1];
  if (!slot) return null;
  const document = parseMarkdown(file.content);
  const declared = document.frontmatter.number;
  return {
    path: file.path,
    slot,
    name: slot.replace(/^\d{3}-?/, ""),
    number: typeof declared === "number" && Number.isSafeInteger(declared) && declared > 0 ? declared : Number(slot.slice(0, 3)),
    ...(text(document.frontmatter.scene_uid) ? { sceneUid: text(document.frontmatter.scene_uid) } : {}),
    title: typeof document.frontmatter.title === "string" ? document.frontmatter.title : slugToTitle(slot),
    body: canonicalScriptBody(splitScriptFile(file.content).body),
    ...(file.hash ? { hash: file.hash } : {}),
  };
}

const byNumber = (left: ScriptSceneView, right: ScriptSceneView) => left.number - right.number || left.slot.localeCompare(right.slot);

/**
 * The Scripts of a chapter (the files of `scripts/<chapter>/`) and a candidate side by side (B18): each current Script paired with the proposed one that is
 * its version — by the scene's uid first, then by its slot (the same file), and only between scenes that have no uid by its name without the number, then
 * by its number — so that reordered scenes are read right and a new scene is never taken for a Script it does not replace; their blocks paired by id
 * (`compareScriptBlocks`); the proposed scenes without a Script (`added`) and the Scripts the candidate does not have (`removed`).
 */
export function compareScriptCandidate(input: { current: ReadonlyArray<{ path: string; content: string; hash?: string }>; candidate: Pick<ScriptCandidate, "scenes"> }): ScriptComparison {
  const current = input.current.map(currentView).filter((view): view is ScriptSceneView => Boolean(view)).sort(byNumber);
  const proposed = input.candidate.scenes.map((scene): ScriptSceneView => ({ path: scene.path, slot: scene.slot, name: scene.slot.replace(/^\d{3}-?/, ""), number: scene.number, ...(scene.sceneUid ? { sceneUid: scene.sceneUid } : {}), title: scene.title, body: scene.body, ...(scene.hash ? { hash: scene.hash } : {}) })).sort(byNumber);
  const pairs: ScriptScenePair[] = [];
  const usedCurrent = new Set<ScriptSceneView>();
  const usedProposed = new Set<ScriptSceneView>();
  // A uid is the identity of a scene: the name and the number pair only scenes that have none (a new scene is not the Script of another one).
  const pass = (matchedBy: ScriptScenePair["matchedBy"], key: (scene: ScriptSceneView) => string | undefined, withoutUid = false) => {
    for (const scene of current) {
      if (usedCurrent.has(scene) || !key(scene) || (withoutUid && scene.sceneUid)) continue;
      const version = proposed.find((entry) => !usedProposed.has(entry) && key(entry) === key(scene) && !(withoutUid && entry.sceneUid));
      if (!version) continue;
      usedCurrent.add(scene);
      usedProposed.add(version);
      pairs.push({ current: scene, proposed: version, matchedBy, identical: identicalVersions(scene.body, version.body), moved: scene.number !== version.number, blocks: compareScriptBlocks(scene.body, version.body) });
    }
  };
  pass("uid", (scene) => scene.sceneUid);
  pass("slot", (scene) => scene.slot);
  pass("name", (scene) => scene.name || undefined, true);
  pass("number", (scene) => String(scene.number), true);
  pairs.sort((left, right) => byNumber(left.proposed, right.proposed));
  const keptOrder = pairs.map((pair) => pair.current.number);
  return {
    pairs,
    added: proposed.filter((scene) => !usedProposed.has(scene)),
    removed: current.filter((scene) => !usedCurrent.has(scene)),
    reordered: keptOrder.some((number, index) => index > 0 && number < keptOrder[index - 1]),
  };
}

// ─── Where a candidate stands ────────────────────────────────────────────────

export type ScriptCandidateState = "generating" | "failed" | "pending" | "stale" | "applied" | "kept_current" | "discarded";

/** The Scripts a candidate's scenes were made on that changed since (path by path, from `hashes`: path → hash of the files that exist); a base the author compared again (`reviewed`) is not stale. */
export function scriptCandidateStalePaths(candidate: Pick<ScriptCandidate, "chapter" | "scenes" | "applied">, hashes: ReadonlyMap<string, string>, reviewed: Readonly<Record<string, string>> = {}): string[] {
  const stale: string[] = [];
  for (const scene of candidate.scenes) {
    if (candidate.applied.includes(scene.slot)) continue;
    const path = sceneScriptTarget(candidate.chapter.slug, scene.slot);
    const now = hashes.get(path) ?? null;
    if (now !== scene.base_hash && !(now !== null && reviewed[path] === now)) stale.push(path);
  }
  return stale;
}

export function scriptCandidateState(candidate: Pick<ScriptCandidate, "status" | "chapter" | "scenes" | "applied">, hashes: ReadonlyMap<string, string>, reviewed: Readonly<Record<string, string>> = {}): ScriptCandidateState {
  switch (candidate.status) {
    case "generating":
    case "failed":
    case "applied":
      return candidate.status;
    case "kept_current":
      return scriptCandidateStalePaths(candidate, hashes, reviewed).length ? "stale" : "kept_current";
    case "discarded":
    case "superseded":
      return "discarded";
    default:
      return scriptCandidateStalePaths(candidate, hashes, reviewed).length ? "stale" : "pending";
  }
}

// ─── Choices that change only the candidate ─────────────────────────────────

function chosen(candidate: ScriptCandidate, status: ScriptCandidateStatus, choice: ScriptCandidateChoice, by: string, patch: Partial<Pick<ScriptCandidate, "applied">> = {}): BookFileChange {
  const { path, hash, scenes: _scenes, ...rest } = candidate;
  const next = { ...rest, ...patch, status, choice, updated_at: choice.at, history: candidate.status === status ? candidate.history : [...candidate.history, { at: choice.at, from: candidate.status, to: status, by }] };
  return { path, content: serializeManifest(next), expectedHash: hash };
}

/** «Keep current»: only the candidate changes (kept current, with the choice); the Scripts do not, and the proposal stays. No AI. */
export function keepCurrentScriptChanges(candidate: ScriptCandidate, by: "author" | "director", now: Date, rationale?: string): BookFileChange[] {
  const choice: ScriptCandidateChoice = { action: by === "director" ? "director" : "keep_current", by, at: now.toISOString(), ...(rationale?.trim() ? { rationale: rationale.trim() } : {}), candidate_hash: scriptCandidateHash(candidate) };
  return [chosen(candidate, "kept_current", choice, by)];
}

/** Discarding a candidate: only its manifest changes; its files stay, to be read again. No AI. */
export function discardScriptCandidateChanges(candidate: ScriptCandidate, by: "author" | "director", now: Date, rationale?: string): BookFileChange[] {
  const choice: ScriptCandidateChoice = { action: "discard", by, at: now.toISOString(), ...(rationale?.trim() ? { rationale: rationale.trim() } : {}), candidate_hash: scriptCandidateHash(candidate) };
  return [chosen(candidate, "discarded", choice, by)];
}

/** A candidate replaced by a newer one (a regeneration, a merge): only its manifest changes, and it says which. */
export function supersedeScriptCandidateChanges(candidate: ScriptCandidate, by: "author" | "director", now: Date, next: string): BookFileChange[] {
  const choice: ScriptCandidateChoice = { action: "supersede", by, at: now.toISOString(), rationale: `Replaced by ${next}.`, candidate_hash: scriptCandidateHash(candidate) };
  return [chosen(candidate, "superseded", choice, by)];
}

// ─── Using a candidate ───────────────────────────────────────────────────────

export interface PromoteScriptInput {
  store: BookStore;
  candidateId: string;
  /** Only these scenes (their numbers, slots or uids); absent: the whole candidate. */
  scenes?: ReadonlyArray<number | string>;
  now: Date;
  by: "author" | "director";
  rationale?: string;
  /** The fingerprint of the candidate as it was seen (`scriptCandidateHash`): one that changed since is refused. */
  expectedHash?: string;
  /** Scripts the author compared again after they changed (path → the hash she saw). */
  reviewed?: Readonly<Record<string, string>>;
  /** The author confirmed replacing consolidated Scripts (their baselines stay in the consolidation record). */
  authorized?: boolean;
}

export interface ScriptPromotion {
  candidate: string;
  chapter: string;
  /** One commit: the Scripts, the ledger, the archives and the candidate's manifest. */
  changes: BookFileChange[];
  promoted: string[];
  created: string[];
  archived: string[];
  status: "applied" | "partially_applied";
  /** The plan of the Scripts' save path (the ledger after, its checks). */
  plan: ScriptMutationPlan;
}

const USABLE: ReadonlySet<ScriptCandidateStatus> = new Set(["proposed", "kept_current", "partially_applied"]);

function selects(keys: ReadonlyArray<number | string>, scene: ScriptCandidateScene): boolean {
  return keys.some((key) => key === scene.slot || (typeof key === "number" && key === scene.number) || (typeof key === "string" && Boolean(scene.sceneUid) && key === scene.sceneUid));
}

/** The frontmatter of a new Script of a scene, as the Scripting writes it: its stable ids, its place, what it was made from. */
function newScriptFile(chapter: ScriptCandidate["chapter"], scene: ScriptCandidateScene, sceneUid: string, upstream: Array<Record<string, string>> | undefined): string {
  return renderMarkdown({
    type: "script",
    id: `script:${chapter.slug}:${scene.slot}`,
    chapter: `chapter:${chapter.slug}`,
    paragraph: `paragraph:${chapter.slug}:${scene.slot}`,
    number: scene.number,
    title: scene.title,
    scene_uid: sceneUid,
    ...(chapter.uid ? { chapter_uid: chapter.uid } : {}),
    ...(upstream?.length ? { upstream } : {}),
  }, scene.body);
}

/** What the Synopsis entry a candidate was made from is, as the Script records it (`upstream`), when the candidate says it. */
function upstreamOf(candidate: ScriptCandidate): Array<Record<string, string>> | undefined {
  const synopsis = candidate.sources.find((source) => source.kind === "synopsis" && source.ref && source.fingerprint);
  return synopsis ? [{ level: "design", ref: synopsis.ref!, fingerprint: synopsis.fingerprint! }] : undefined;
}

/**
 * The changes that use a candidate (see the module), for ONE commit. Throws `EditorialVersionError`: `not_found`, `applied` (used already), `invalid` (a
 * candidate being made, failed, discarded or replaced; a Script whose frontmatter cannot be read; a locked block lost), `stale` (with the paths) when a
 * Script changed since the candidate was made on it and was not compared again, `needs_approval` for a consolidated Script without `authorized`; a
 * `ProseCandidateChangedError`-like `invalid` when the candidate changed since it was seen; and the save path's `ScriptLedgerValidationError` when the
 * candidate brings new errors into the Scripts.
 */
export async function promoteScriptCandidate(input: PromoteScriptInput): Promise<ScriptPromotion> {
  const read = async (path: string) => {
    const file = await input.store.read(path);
    return file ? { content: file.content, hash: file.hash } : null;
  };
  const loaded = await loadScriptCandidate(read, input.candidateId);
  if (!loaded) throw new EditorialVersionError("not_found", `There is no candidate ${input.candidateId} of the Scripts.`);
  const { candidate } = loaded;
  const chapter = candidate.chapter.slug;
  safeChapter(chapter);
  if (candidate.status === "applied") throw new EditorialVersionError("applied", `The candidate ${candidate.id} is used already.`, [candidate.path]);
  if (!USABLE.has(candidate.status)) throw new EditorialVersionError("invalid", `The candidate ${candidate.id} is ${candidate.status.replace(/_/g, " ")}: it cannot be used.`, [candidate.path]);
  if (candidate.scenes.length !== candidate.slots.length) throw new EditorialVersionError("invalid", `The candidate ${candidate.id} misses some of its scenes: ${loaded.problems.join("; ")}`, [candidate.path]);
  if (input.expectedHash !== undefined && input.expectedHash !== scriptCandidateHash(candidate)) throw new EditorialVersionError("invalid", `The candidate ${candidate.id} changed since it was shown: compare it again before using it.`, [candidate.path]);
  const pending = candidate.scenes.filter((scene) => !candidate.applied.includes(scene.slot));
  const selected = input.scenes ? pending.filter((scene) => selects(input.scenes!, scene)) : pending;
  if (!selected.length) throw new EditorialVersionError("invalid", `Nothing of the candidate ${candidate.id} is left to use.`, [candidate.path]);
  const reviewed = input.reviewed ?? {};
  const targets = await Promise.all(selected.map(async (scene) => ({ scene, path: sceneScriptTarget(chapter, scene.slot), file: await read(sceneScriptTarget(chapter, scene.slot)) })));
  const stale = targets.filter((entry) => (entry.file?.hash ?? null) !== entry.scene.base_hash && !(entry.file && reviewed[entry.path] === entry.file.hash)).map((entry) => entry.path);
  if (stale.length) throw new EditorialVersionError("stale", `The candidate ${candidate.id} was made on Scripts that changed since: ${stale.join(", ")}. Compare it again before using it.`, stale);
  const ledger = await loadConsolidationLedger(input.store, "scripting");
  // A ledger that cannot be read cannot say which Scripts are consolidated: only the author's confirmation replaces them.
  if (ledger.unreadable && !input.authorized && targets.some((entry) => entry.file)) throw new EditorialVersionError("needs_approval", `${ledger.path} cannot be read: it is not known which Scripts are consolidated. Confirm the replacement first.`, [ledger.path]);
  const upstream = upstreamOf(candidate);
  const mutations: Array<{ path: string; content: string; expectedHash: string | null }> = [];
  const archives: BookFileChange[] = [];
  const promoted: string[] = [];
  const created: string[] = [];
  const archived: string[] = [];
  const stamp = stampOf(input.now);
  for (const { scene, path, file } of targets) {
    if (!file) {
      mutations.push({ path, content: newScriptFile(candidate.chapter, scene, scene.sceneUid ?? newUid("scene"), upstream), expectedHash: null });
      created.push(path);
      continue;
    }
    const split = splitScriptFile(file.content);
    const document = parseMarkdown(file.content);
    if (document.error) throw new EditorialVersionError("invalid", `The frontmatter of ${path} cannot be read: correct it before using the candidate.`, [path]);
    const frontmatter = document.frontmatter;
    const sceneUid = text(frontmatter.scene_uid) ?? scene.sceneUid;
    const record = consolidationRecord(ledger.ledger, scriptingSceneRef({ ...(sceneUid ? { sceneUid } : {}), chapter, slot: scene.slot }));
    if (record?.status === "consolidated" && !input.authorized) throw new EditorialVersionError("needs_approval", `The Script of ${scene.slot} is consolidated: using the proposal replaces the approved version (its baseline stays). Confirm it first.`, [path]);
    const lost = lostLockedBlocks(split.body, scene.body);
    if (lost.length) throw new EditorialVersionError("invalid", `The proposal loses blocks the author locked in ${path}: ${lost.join("; ")}.`, [path]);
    if (identicalVersions(split.body, scene.body) && (!upstream || JSON.stringify(frontmatter.upstream) === JSON.stringify(upstream))) continue;
    const head = patchScriptFrontmatter(`${split.prefix}`, { set: { ...(sceneUid && !text(frontmatter.scene_uid) ? { scene_uid: sceneUid } : {}), ...(candidate.chapter.uid && !text(frontmatter.chapter_uid) ? { chapter_uid: candidate.chapter.uid } : {}), ...(upstream ? { upstream } : {}) } }) ?? split.prefix;
    mutations.push({ path, content: `${head}${head && !/\n\s*$/.test(head) ? "\n" : ""}${scene.body}`, expectedHash: file.hash });
    archives.push({ path: `${SCRIPT_HISTORY_DIRECTORY}/${chapter}/${scene.slot}/${stamp}.md`, content: file.content, expectedHash: null });
    archived.push(`${SCRIPT_HISTORY_DIRECTORY}/${chapter}/${scene.slot}/${stamp}.md`);
    promoted.push(path);
  }
  const plan = await scriptMutationChanges(input.store, mutations);
  const applied = [...candidate.applied, ...selected.map((scene) => scene.slot)];
  const status: ScriptPromotion["status"] = candidate.slots.every((slot) => applied.includes(slot)) ? "applied" : "partially_applied";
  const choice: ScriptCandidateChoice = { action: input.by === "director" ? "director" : "use_proposal", by: input.by, at: input.now.toISOString(), ...(input.rationale?.trim() ? { rationale: input.rationale.trim() } : {}), candidate_hash: scriptCandidateHash(candidate), ...(input.scenes ? { scenes: selected.map((scene) => scene.slot) } : {}) };
  const changes: BookFileChange[] = [...(plan.changes as BookFileChange[]), ...archives, chosen(candidate, status, choice, input.by, { applied })];
  return { candidate: candidate.id, chapter, changes, promoted, created, archived, status, plan };
}
