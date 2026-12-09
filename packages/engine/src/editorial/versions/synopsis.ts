import { designFingerprint } from "../../book/design.js";
import { designSnapshotChange } from "../../book/design-history.js";
import { textFingerprint } from "../../book/freeze.js";
import { outlineJournalChange } from "../../book/outline-journal.js";
import { outlineBookDigest, outlineChanges, outlineEntryDigest, readOutlineBook, readOutlineChapter, serializeOutlineBook, serializeOutlineChapter, type OutlineBookEntry, type OutlineChapterEntry, type OutlineOrigin, type ParsedOutline } from "../../book/outline.js";
import { OUTLINE_BOOK_FILE, outlineChapterPath } from "../../book/paths.js";
import type { BookFileChange, BookStore } from "../../book/store.js";
import { parseMarkdown, renderMarkdown } from "../../markdown/frontmatter.js";
import { newUid } from "../../refs/refs.js";
import { sha256Hex } from "../../util/hash.js";
import { isItalian } from "../../util/text.js";

/**
 * Candidate entries of the Synopsis: what an agent proposes for an entry (or for the description of the book, or for a new entry) never
 * overwrites the active one. It is a file of its own outside `outline/` (`editorial/candidates/synopsis/<id>.md`), so that no reader of the
 * Synopsis takes it for an entry, made on the active file it names (`base_hash`, `base_digest`): when the active file changes, the candidate is
 * stale and is never applied. The author (or the Director, when asked) keeps the current entry (only the candidate changes: the proposal stays)
 * or uses the draft (the entry is written from the candidate, keeping every key of the active one, after the Synopsis and the Bible are kept as
 * a version to restore), and the entry it replaced is kept as a draft of its own (origin `previous`, see `useDraftChanges`), so that the author can
 * compare it with the new one, merge them, and use it again. Pure: every function returns the changes for the caller to commit.
 */

export const SYNOPSIS_CANDIDATES_DIRECTORY = "editorial/candidates/synopsis";

export const SYNOPSIS_CANDIDATE_OPS = ["update", "create", "delete", "move"] as const;
export type SynopsisCandidateOp = (typeof SYNOPSIS_CANDIDATE_OPS)[number];

/**
 * Who proposed a draft. `previous` is not a proposal: it is the entry (or the description of the book) as it was before another draft replaced it, kept as a draft
 * of the same target so that it can be compared, merged and used again. It is never counted among the proposals that wait for a choice, nor resolved by the Director
 * on its own (`isPreviousVersion`).
 */
export const SYNOPSIS_CANDIDATE_ORIGINS = ["autopilot", "editorial", "brainstorming", "director", "author", "merge", "previous"] as const;
export type SynopsisCandidateOrigin = (typeof SYNOPSIS_CANDIDATE_ORIGINS)[number];

/** Whether a draft is the version a use replaced (origin `previous`): visible and usable by hand, but not a new proposal to decide. */
export function isPreviousVersion(candidate: Pick<SynopsisCandidate, "origin">): boolean {
  return candidate.origin === "previous";
}

export const SYNOPSIS_CANDIDATE_STATUSES = ["proposed", "kept_current", "adopted", "discarded", "superseded", "stale", "applied"] as const;
export type SynopsisCandidateStatus = (typeof SYNOPSIS_CANDIDATE_STATUSES)[number];

/** What was chosen for a candidate: keep the current entry, use the draft, let the Director choose, merge the two, restore an earlier one, set the draft aside (another draft was preferred, or none is wanted). */
export const SYNOPSIS_CHOICE_ACTIONS = ["keep_current", "use_draft", "director", "merge", "restore", "set_aside"] as const;
export type SynopsisChoiceAction = (typeof SYNOPSIS_CHOICE_ACTIONS)[number];

/** Where a candidate stands against the active entry. */
export type SynopsisCandidateState = "pending" | "stale" | "identical" | "applied" | "kept_current" | "discarded";

/** A refusal of a version: stale (the active content changed since it was made), already applied, needing an approval, an author's entry the Director may not replace on its own, not found, or not valid. */
export class EditorialVersionError extends Error {
  constructor(readonly code: "stale" | "applied" | "needs_approval" | "author_entry" | "not_found" | "invalid", message: string, readonly paths: string[] = []) {
    super(message);
    this.name = "EditorialVersionError";
  }
}

/** What a candidate is for: an entry of a chapter (by number and uid), the description of the book, or an entry that does not exist yet. */
export interface SynopsisCandidateTarget {
  /** An entry of a chapter, the description of the book, or an entry that does not exist yet. */
  kind: "entry" | "book" | "new-entry";
  number?: number;
  /** The stable uid of the chapter (`ch-…`), when it has one. */
  uid?: string;
}

/** What was chosen for a candidate, by whom, when and why, on which active file and which candidate. */
export interface SynopsisCandidateChoice {
  action: SynopsisChoiceAction;
  by: "author" | "director";
  at: string;
  rationale?: string;
  /** The active file and the candidate the choice was made on. */
  base_hash: string | null;
  draft_hash: string;
  applied_at?: string;
}

/** A change of status of a candidate, kept in its history. */
export interface SynopsisCandidateEvent {
  at: string;
  from: SynopsisCandidateStatus;
  to: SynopsisCandidateStatus;
  by: string;
}

/** A candidate entry of the Synopsis as its file says it (see the module). */
export interface SynopsisCandidate {
  id: string;
  /** Where it was read, and its hash then (what a change of it expects). */
  path: string;
  hash?: string;
  target: SynopsisCandidateTarget;
  op: SynopsisCandidateOp;
  /** For `move`: the chapter the entry goes to. */
  to?: number;
  /** The hash of the active file when the candidate was made (`null`: there was none, for a new entry). */
  base_hash: string | null;
  /** The fingerprint (`outlineEntryDigest`) of the active entry then; empty when there was none. */
  base_digest: string;
  run?: string;
  round?: number;
  origin: SynopsisCandidateOrigin;
  created_at: string;
  title: string;
  ghostwriter?: string;
  /** The whole design of the entry it proposes (absent: the active one stays). */
  design?: Record<string, unknown>;
  /** What changed and why. */
  note: string;
  decisions: string[];
  status: SynopsisCandidateStatus;
  /** The newer candidate that replaced this one (only for `superseded`). */
  superseded_by?: string;
  choice?: SynopsisCandidateChoice;
  history: SynopsisCandidateEvent[];
  /** The text of the entry it proposes. */
  body: string;
  /** Keys a later version added, kept. */
  extra?: Record<string, unknown>;
}

const ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;
const KNOWN_KEYS = new Set(["type", "id", "target", "op", "to", "base_hash", "base_digest", "run", "round", "origin", "created_at", "title", "ghostwriter", "design", "note", "decisions", "status", "superseded_by", "choice", "history"]);

/** Where a candidate of the Synopsis is kept. */
export function synopsisCandidatePath(id: string): string {
  return `${SYNOPSIS_CANDIDATES_DIRECTORY}/${id}.md`;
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

const canonical = (value: string | undefined | null) => (value ?? "").replace(/\r\n?/g, "\n").trim();

/** The fingerprint of what a candidate proposes (its title, ghostwriter, text and design): a choice says the candidate it was made on. */
export function synopsisDraftHash(candidate: Pick<SynopsisCandidate, "title" | "ghostwriter" | "body" | "design">): string {
  return textFingerprint(JSON.stringify(["synopsis-candidate", canonical(candidate.title), canonical(candidate.ghostwriter), canonical(candidate.body), designFingerprint(candidate.design)]));
}

/** A candidate as it is written: its frontmatter (the keys it does not manage kept) and its text. */
export function serializeSynopsisCandidate(candidate: Omit<SynopsisCandidate, "path" | "hash">): string {
  return renderMarkdown({
    type: "synopsis-candidate",
    id: candidate.id,
    target: { kind: candidate.target.kind, ...(candidate.target.number ? { number: candidate.target.number } : {}), ...(candidate.target.uid ? { uid: candidate.target.uid } : {}) },
    op: candidate.op,
    to: candidate.to,
    base_hash: candidate.base_hash,
    base_digest: candidate.base_digest,
    run: candidate.run,
    round: candidate.round,
    origin: candidate.origin,
    created_at: candidate.created_at,
    title: candidate.title,
    ghostwriter: candidate.ghostwriter,
    design: candidate.design,
    note: candidate.note,
    decisions: candidate.decisions,
    status: candidate.status,
    superseded_by: candidate.superseded_by,
    choice: candidate.choice ? Object.fromEntries(Object.entries(candidate.choice).filter(([, value]) => value !== undefined)) : undefined,
    history: candidate.history,
    ...(candidate.extra ?? {}),
  }, candidate.body);
}

/** What a candidate is made of: what it proposes, for which entry, and the active file it was made on. */
export interface SynopsisCandidateInput {
  /** Its id (`cand-…`); absent: a new one. */
  id?: string;
  target: SynopsisCandidateTarget;
  op: SynopsisCandidateOp;
  to?: number;
  /** The active entry (or description) it is made on, as read with its hash; absent for a new entry. */
  active?: { hash?: string; contentDigest?: string } | null;
  run?: string;
  round?: number;
  origin: SynopsisCandidateOrigin;
  now: Date;
  title?: string;
  body: string;
  ghostwriter?: string;
  design?: Record<string, unknown>;
  note?: string;
  decisions?: string[];
  /** The candidate file as it was read, when it is written again. */
  existing?: { hash: string } | null;
  /** Keys this module does not manage, kept in the candidate's frontmatter (where a merge or a regeneration came from: `version_op`). */
  extra?: Record<string, unknown>;
}

/**
 * The change that writes a candidate, outside the Synopsis: proposed, made on the active file given (its hash and its fingerprint). Throws
 * `EditorialVersionError` (`invalid`) for a candidate that changes, deletes or moves an entry without the active file it is made on.
 */
export function writeSynopsisCandidate(input: SynopsisCandidateInput): BookFileChange {
  const id = input.id ?? newUid("candidate");
  if (!ID.test(id)) throw new EditorialVersionError("invalid", `${id} is not the id of a candidate.`);
  if (input.op !== "create" && !input.active?.hash) throw new EditorialVersionError("invalid", `A candidate that ${input.op}s an entry is made on the active file, read with its hash.`);
  if (input.op === "move" && !positive(input.to)) throw new EditorialVersionError("invalid", "A candidate that moves an entry says where to (to).");
  const candidate: Omit<SynopsisCandidate, "path" | "hash"> = {
    id,
    target: input.target,
    op: input.op,
    ...(input.op === "move" ? { to: input.to } : {}),
    base_hash: input.op === "create" ? null : input.active?.hash ?? null,
    base_digest: input.op === "create" ? "" : input.active?.contentDigest ?? "",
    ...(input.run ? { run: input.run } : {}),
    ...(positive(input.round) ? { round: input.round } : {}),
    origin: input.origin,
    created_at: input.now.toISOString(),
    title: (input.title ?? "").trim(),
    ...(input.ghostwriter?.trim() ? { ghostwriter: input.ghostwriter.trim() } : {}),
    ...(input.design ? { design: { ...input.design } } : {}),
    note: (input.note ?? "").trim(),
    decisions: [...(input.decisions ?? [])],
    status: "proposed",
    history: [],
    body: canonical(input.body),
    ...(input.extra ? { extra: Object.fromEntries(Object.entries(input.extra).filter(([key]) => !KNOWN_KEYS.has(key))) } : {}),
  };
  return { path: synopsisCandidatePath(id), content: serializeSynopsisCandidate(candidate), expectedHash: input.existing?.hash ?? null };
}

function readChoice(value: unknown): SynopsisCandidateChoice | undefined {
  if (!isRecord(value)) return undefined;
  const action = SYNOPSIS_CHOICE_ACTIONS.find((entry) => entry === value.action);
  const at = moment(value.at);
  if (!action || (value.by !== "author" && value.by !== "director") || !at) return undefined;
  const applied = moment(value.applied_at);
  return {
    action,
    by: value.by,
    at,
    ...(typeof value.rationale === "string" && value.rationale.trim() ? { rationale: value.rationale.trim() } : {}),
    base_hash: typeof value.base_hash === "string" ? value.base_hash : null,
    draft_hash: typeof value.draft_hash === "string" ? value.draft_hash : "",
    ...(applied ? { applied_at: applied } : {}),
  };
}

/**
 * A candidate as its file says it, read tolerantly: what cannot be read is said in `problems` (in English), a key this version does not know is
 * kept. `value` is `null` for a file that is not a candidate (or whose frontmatter cannot be read: it is never rewritten).
 */
export function readSynopsisCandidate(content: string | null | undefined, path?: string, hash?: string): { value: SynopsisCandidate | null; problems: string[] } {
  if (!content) return { value: null, problems: ["the candidate is empty"] };
  const document = parseMarkdown(content);
  if (document.error) return { value: null, problems: [`the frontmatter cannot be read: ${document.error}`] };
  const fm = document.frontmatter;
  if (fm.type !== "synopsis-candidate") return { value: null, problems: ["the file is not a candidate of the Synopsis (type synopsis-candidate)"] };
  const id = typeof fm.id === "string" && ID.test(fm.id) ? fm.id : undefined;
  const target = isRecord(fm.target) ? fm.target : {};
  const kind = target.kind === "entry" || target.kind === "book" || target.kind === "new-entry" ? target.kind : undefined;
  const op = SYNOPSIS_CANDIDATE_OPS.find((entry) => entry === fm.op);
  const origin = SYNOPSIS_CANDIDATE_ORIGINS.find((entry) => entry === fm.origin);
  const created = moment(fm.created_at);
  if (!id || !kind || !op || !origin || !created) return { value: null, problems: [`the candidate has no ${!id ? "id" : !kind ? "target" : !op ? "op" : !origin ? "origin" : "created_at"} it can read`] };
  const problems: string[] = [];
  const status = SYNOPSIS_CANDIDATE_STATUSES.find((entry) => entry === fm.status);
  if (!status) problems.push(`status must be one of ${SYNOPSIS_CANDIDATE_STATUSES.join(", ")}: it is read as proposed`);
  const choice = readChoice(fm.choice);
  if (fm.choice !== undefined && !choice) problems.push("the choice cannot be read: it is left out");
  const history = (Array.isArray(fm.history) ? fm.history : []).flatMap((value): SynopsisCandidateEvent[] => {
    const event = isRecord(value) ? value : {};
    const at = moment(event.at);
    const from = SYNOPSIS_CANDIDATE_STATUSES.find((entry) => entry === event.from);
    const to = SYNOPSIS_CANDIDATE_STATUSES.find((entry) => entry === event.to);
    if (!at || !from || !to || typeof event.by !== "string") {
      problems.push("an event of the history cannot be read: it is left out");
      return [];
    }
    return [{ at, from, to, by: event.by }];
  });
  const extra = Object.fromEntries(Object.entries(fm).filter(([key]) => !KNOWN_KEYS.has(key)));
  const supersededBy = typeof fm.superseded_by === "string" && ID.test(fm.superseded_by) ? fm.superseded_by : undefined;
  // Older version operations kept this link in `extra`; expose both forms for compatibility with readers of existing files.
  if (supersededBy) extra.superseded_by = supersededBy;
  const number = positive(target.number);
  const to = positive(fm.to);
  const round = positive(fm.round);
  return {
    value: {
      id,
      path: path ?? synopsisCandidatePath(id),
      ...(hash ? { hash } : {}),
      target: { kind, ...(number ? { number } : {}), ...(typeof target.uid === "string" && target.uid.trim() ? { uid: target.uid.trim() } : {}) },
      op,
      ...(to ? { to } : {}),
      base_hash: typeof fm.base_hash === "string" && fm.base_hash.trim() ? fm.base_hash.trim() : null,
      base_digest: typeof fm.base_digest === "string" ? fm.base_digest.trim() : "",
      ...(typeof fm.run === "string" && fm.run.trim() ? { run: fm.run.trim() } : {}),
      ...(round ? { round } : {}),
      origin,
      created_at: created,
      title: typeof fm.title === "string" ? fm.title.trim() : typeof fm.title === "number" ? String(fm.title) : "",
      ...(typeof fm.ghostwriter === "string" && fm.ghostwriter.trim() ? { ghostwriter: fm.ghostwriter.trim() } : {}),
      ...(isRecord(fm.design) ? { design: fm.design } : {}),
      note: typeof fm.note === "string" ? fm.note.trim() : "",
      decisions: Array.isArray(fm.decisions) ? fm.decisions.filter((entry): entry is string => typeof entry === "string") : [],
      status: status ?? "proposed",
      ...(typeof fm.superseded_by === "string" && ID.test(fm.superseded_by) ? { superseded_by: fm.superseded_by } : {}),
      ...(choice ? { choice } : {}),
      history,
      body: document.body,
      ...(Object.keys(extra).length ? { extra } : {}),
    },
    problems,
  };
}

/** Every candidate of the Synopsis among the files given (those of its folder), and what could not be read (each problem names the file). */
export function listSynopsisCandidates(files: ReadonlyArray<{ path: string; content: string; hash?: string }>): { candidates: SynopsisCandidate[]; problems: string[] } {
  const candidates: SynopsisCandidate[] = [];
  const problems: string[] = [];
  for (const file of files) {
    if (!file.path.startsWith(`${SYNOPSIS_CANDIDATES_DIRECTORY}/`) || !file.path.endsWith(".md")) continue;
    const reading = readSynopsisCandidate(file.content, file.path, file.hash);
    problems.push(...reading.problems.map((problem) => `${file.path}: ${problem}`));
    if (reading.value) candidates.push(reading.value);
  }
  candidates.sort((left, right) => (left.created_at < right.created_at ? -1 : left.created_at > right.created_at ? 1 : left.id.localeCompare(right.id)));
  return { candidates, problems };
}

/** Every candidate of the Synopsis a store holds (read from its folder), for the callers that pass `UseDraftOptions.candidates`; those that cannot be read are left out. */
export async function loadSynopsisCandidates(store: Pick<BookStore, "list" | "read" | "readMany">): Promise<SynopsisCandidate[]> {
  const paths = (await store.list()).map((entry) => entry.path).filter((path) => path.startsWith(`${SYNOPSIS_CANDIDATES_DIRECTORY}/`) && path.endsWith(".md"));
  if (!paths.length) return [];
  const files = store.readMany ? await store.readMany(paths) : (await Promise.all(paths.map((path) => store.read(path)))).filter((file): file is NonNullable<typeof file> => Boolean(file));
  return listSynopsisCandidates(files).candidates;
}

/** The active entry (or description) a candidate is compared with, as `readOutlineChapter` / `readOutlineBook` give it. */
export type SynopsisActiveEntry = Pick<OutlineChapterEntry, "title" | "body" | "contentDigest" | "frontmatter"> & Partial<Pick<OutlineChapterEntry, "hash" | "ghostwriter" | "number" | "path" | "intact" | "unreadable" | "origin">>;

/** Whether the active file changed since the candidate was made on it (or a new entry's place was taken since). */
function isStale(candidate: SynopsisCandidate, active: SynopsisActiveEntry | null): boolean {
  if (candidate.status === "stale") return true;
  if (candidate.op === "create") return Boolean(active);
  if (!active) return true;
  return active.hash !== undefined ? active.hash !== candidate.base_hash : active.contentDigest !== candidate.base_digest;
}

/** Whether a candidate proposes what the active entry already says (a ghostwriter or a design it does not give stays the active one's). */
function isIdentical(candidate: SynopsisCandidate, active: SynopsisActiveEntry): boolean {
  const ghostwriter = candidate.ghostwriter ?? active.ghostwriter ?? "";
  const design = candidate.design ?? active.frontmatter.design;
  return canonical(candidate.title) === canonical(active.title)
    && canonical(candidate.body) === canonical(active.body)
    && ghostwriter === (active.ghostwriter ?? "")
    && designFingerprint(design) === designFingerprint(active.frontmatter.design);
}

/**
 * Where a candidate stands against the active entry: applied, kept current, discarded (or superseded); else stale (the active file changed since
 * it was made, or the place of a new entry was taken), identical (it proposes what the entry says), or pending (a choice to make).
 */
export function synopsisCandidateState(candidate: SynopsisCandidate, active: SynopsisActiveEntry | null): SynopsisCandidateState {
  if (candidate.status === "applied") return "applied";
  if (candidate.status === "kept_current") return "kept_current";
  if (candidate.status === "discarded" || candidate.status === "superseded") return "discarded";
  if (isStale(candidate, active)) return "stale";
  if (candidate.op === "update" && active && isIdentical(candidate, active)) return "identical";
  return "pending";
}

function chosen(candidate: SynopsisCandidate, status: SynopsisCandidateStatus, choice: SynopsisCandidateChoice, by: string, supersededBy?: string): BookFileChange {
  const { path, hash, superseded_by: _previous, ...rest } = candidate;
  const next = { ...rest, status, ...(supersededBy ? { superseded_by: supersededBy } : {}), choice, history: [...candidate.history, { at: choice.applied_at ?? choice.at, from: candidate.status, to: status, by }] };
  return { path, content: serializeSynopsisCandidate(next), expectedHash: hash };
}

/** «Keep the current one»: only the candidate changes (kept current, with the choice and its history); the Synopsis does not, and the proposal is kept. No AI. */
export function keepCurrentChanges(candidate: SynopsisCandidate, by: "author" | "director", now: Date, rationale?: string): BookFileChange[] {
  const choice: SynopsisCandidateChoice = { action: "keep_current", by, at: now.toISOString(), ...(rationale?.trim() ? { rationale: rationale.trim() } : {}), base_hash: candidate.base_hash, draft_hash: synopsisDraftHash(candidate) };
  return [chosen(candidate, "kept_current", choice, by)];
}

/**
 * «Set aside»: a draft is let go (`discarded`) or replaced by another draft the author preferred (`superseded`); only the candidate changes (its choice, its history), the Synopsis does not,
 * and the proposal stays readable. For a draft still to be chosen: one that was applied, kept or adopted is refused (`EditorialVersionError` `applied`). No AI.
 */
export function setAsideChanges(candidate: SynopsisCandidate, status: "discarded" | "superseded", by: "author" | "director", now: Date, options: { rationale?: string; preferred?: string } = {}): BookFileChange[] {
  if (candidate.status === "applied" || candidate.status === "kept_current" || candidate.status === "adopted") throw new EditorialVersionError("applied", `The draft ${candidate.id} was already chosen (${candidate.status}): it cannot be set aside.`);
  const rationale = options.rationale?.trim() || (options.preferred ? `In favour of ${options.preferred}.` : "");
  const choice: SynopsisCandidateChoice = { action: "set_aside", by, at: now.toISOString(), ...(rationale ? { rationale } : {}), base_hash: candidate.base_hash, draft_hash: synopsisDraftHash(candidate) };
  return [chosen(candidate, status, choice, by, status === "superseded" ? options.preferred : undefined)];
}

/** A stable key for the entry (or book description) a Synopsis candidate proposes to change. */
export function synopsisCandidateTargetKey(target: Pick<SynopsisCandidateTarget, "kind" | "number" | "uid">): string {
  if (target.kind === "book") return "book";
  return target.number !== undefined ? `chapter:${target.number}` : target.uid ? `uid:${target.uid}` : "chapter:?";
}

export interface SynopsisDraftConsolidation {
  changes: BookFileChange[];
  superseded: string[];
  targets: number;
}

/**
 * Consolidates noisy legacy proposals after explicit author maintenance: for each target, the newest proposed candidate remains, and only older proposed
 * candidates are marked superseded. Previous versions, applied, kept-current, adopted, discarded, stale-recorded and already superseded candidates survive untouched.
 * The returned changes are one caller-owned atomic commit; no file is written here.
 */
export async function consolidateSynopsisDrafts(store: Pick<BookStore, "list" | "read" | "readMany">, options: { now: Date; by?: "author" | "director" }): Promise<SynopsisDraftConsolidation> {
  const candidates = await loadSynopsisCandidates(store);
  const groups = new Map<string, SynopsisCandidate[]>();
  for (const candidate of candidates) {
    if (candidate.status !== "proposed" || candidate.origin === "previous") continue;
    const key = synopsisCandidateTargetKey(candidate.target);
    groups.set(key, [...(groups.get(key) ?? []), candidate]);
  }
  const changes: BookFileChange[] = [];
  const superseded: string[] = [];
  let targets = 0;
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    targets += 1;
    const ordered = [...group].sort((left, right) => right.created_at.localeCompare(left.created_at) || right.id.localeCompare(left.id));
    const newest = ordered[0];
    for (const older of ordered.slice(1)) {
      changes.push(...setAsideChanges(older, "superseded", options.by ?? "author", options.now, { preferred: newest.id, rationale: `Superseded by the newest proposal ${newest.id} for the same target.` }));
      superseded.push(older.id);
    }
  }
  return { changes, superseded, targets };
}

/** Who uses a draft and when, the files kept as a version first, and the approvals and context some candidates need. */
export interface UseDraftOptions {
  by: "author" | "director";
  now: Date;
  /** The language of the warnings and of the journal of the Synopsis. */
  language: string;
  /** The Synopsis and the Bible as they are now: kept as a version (`restore`) before the entry changes, in the same commit. */
  files: ReadonlyArray<{ path: string; content: string }>;
  /** The author's explicit approval of a candidate that deletes an entry. */
  approveDelete?: boolean;
  /** The Synopsis as it is now, read with the hashes of its files: needed by a candidate that moves an entry, and to place a new entry without a number. */
  outline?: ParsedOutline;
  /** The author asked the Director to choose: what it adopts is the author's entry. */
  authorDelegated?: boolean;
  rationale?: string;
  /** The journal of the Synopsis (`outline/changes.yml`, `null`: none yet): when given, the series is recorded in it. */
  journal?: { content: string; hash: string } | null;
  /**
   * The drafts of the Synopsis as they are now (`listSynopsisCandidates`): the entry a use replaces is kept as a draft of its own (origin `previous`) unless one with the
   * same content for the same target already waits on the entry as the use writes it (proposed and not out of date: it is the one to use). Without the list a use always
   * keeps it. The drafts that were applied, set aside or kept never stand for it, nor does the draft being used.
   */
  candidates?: ReadonlyArray<Pick<SynopsisCandidate, "id" | "target" | "status" | "base_hash" | "title" | "ghostwriter" | "body" | "design">>;
}

const isEmptyRecord = (value: unknown): boolean => isRecord(value) && Object.keys(value).length === 0;

const sameTarget = (left: SynopsisCandidateTarget, right: SynopsisCandidateTarget): boolean =>
  left.kind === "book" || right.kind === "book" ? left.kind === right.kind : left.uid && right.uid ? left.uid === right.uid : left.number !== undefined && left.number === right.number;

const momentText = (at: Date): string => `${at.toISOString().slice(0, 10)} ${at.toISOString().slice(11, 16)} UTC`;

/**
 * The entry (or the description of the book) a use replaces, kept as a draft of the same target: origin `previous`, the whole version as it was (title, text,
 * ghostwriter and the full design; an entry that had no design is kept with an empty one, so that using it again takes away the design the draft added), made on the
 * file the use writes (its hash and its fingerprint), so it is not out of date and can be used at once. `null` when nothing is replaced (a new entry, a deletion, a move,
 * a draft that says what the entry says) or when the same version already waits (`UseDraftOptions.candidates`).
 */
async function previousVersionChange(candidate: SynopsisCandidate, active: SynopsisActiveEntry | null, outline: readonly BookFileChange[], options: UseDraftOptions): Promise<BookFileChange | null> {
  const written = outline[0];
  if (candidate.op !== "update" || !active || outline.length !== 1 || written.content === null) return null;
  const book = candidate.target.kind === "book";
  if (book ? canonical(candidate.title) === canonical(active.title) && canonical(candidate.body) === canonical(active.body) : isIdentical(candidate, active)) return null;
  const number = active.number ?? candidate.target.number;
  if (!book && !number) return null;
  const hash = await sha256Hex(written.content);
  const read = book ? (await readOutlineBook(written.content, hash)).book : (await readOutlineChapter(written.path, number!, written.content, hash)).entry;
  const was = !book && isRecord(active.frontmatter.design) && !isEmptyRecord(active.frontmatter.design) ? (active.frontmatter.design as Record<string, unknown>) : undefined;
  const becomes = candidate.design ?? was;
  const design = book ? undefined : was ?? (becomes !== undefined && !isEmptyRecord(becomes) ? {} : undefined);
  const ghostwriter = book ? undefined : active.ghostwriter;
  const wanted = synopsisDraftHash({ title: active.title, ghostwriter, body: active.body, design });
  const waits = options.candidates?.some((other) => other.id !== candidate.id && other.status === "proposed" && other.base_hash === hash && sameTarget(other.target, candidate.target) && synopsisDraftHash(other) === wanted);
  if (waits) return null;
  const it = isItalian(options.language);
  const uid = candidate.target.uid ?? (typeof active.frontmatter.uid === "string" && active.frontmatter.uid.trim() ? active.frontmatter.uid.trim() : undefined);
  return writeSynopsisCandidate({
    target: book ? { kind: "book" } : { kind: "entry", number: number!, ...(uid ? { uid } : {}) },
    op: "update",
    active: { hash, contentDigest: read.contentDigest },
    origin: "previous",
    now: options.now,
    title: active.title,
    body: active.body,
    ...(ghostwriter ? { ghostwriter } : {}),
    ...(design ? { design: { ...design } } : {}),
    note: it ? `La versione prima che la bozza ${candidate.id} fosse usata, il ${momentText(options.now)}.` : `The version before the draft ${candidate.id} was used, on ${momentText(options.now)}.`,
  });
}

/**
 * «Use the draft»: the entry written from the candidate in the active file, keeping every key of its frontmatter the format does not manage (its
 * uid among them) and expecting the file as it was read; the Synopsis and the Bible kept first as a version (`restore`); the candidate marked
 * applied. The entry is the author's when the author adopts it (or asked the Director to choose); the Director on its own never replaces an
 * entry of the author's. A candidate that creates, deletes (with `approveDelete` only) or moves an entry does that. Refused
 * (`EditorialVersionError`) when the candidate is stale or already applied.
 *
 * What an update replaces is kept, in the same changes, as a draft of the same entry (`previousVersionChange`, origin `previous`): the entry as it was, made on the
 * file this use writes, so the author can compare it with the new one, merge them or use it again. Every host that uses a draft (the app's cards and popup, the engine's
 * `chooseSynopsisDraft`, the Director's choice at the end of a run, an adopted merge) gets it from here; pass `options.candidates` so that one that already waits is not
 * written twice. A refused use writes nothing.
 */
export async function useDraftChanges(candidate: SynopsisCandidate, active: SynopsisActiveEntry | null, options: UseDraftOptions): Promise<{ changes: BookFileChange[]; warnings: string[] }> {
  const it = isItalian(options.language);
  if (candidate.status === "applied") throw new EditorialVersionError("applied", it ? `La proposta ${candidate.id} è già applicata.` : `The candidate ${candidate.id} is applied already.`);
  if (isStale(candidate, active)) throw new EditorialVersionError("stale", it ? `La voce è cambiata da quando la proposta ${candidate.id} è stata fatta: va rifatta, non applicata.` : `The entry changed since the candidate ${candidate.id} was made: it is made again, never applied.`, [candidate.path]);
  if (active?.unreadable) throw new EditorialVersionError("invalid", it ? `Il frontmatter di ${active.path} non si legge: correggilo prima.` : `The frontmatter of ${active.path} cannot be read: correct it first.`);
  const at = options.now.toISOString();
  const warnings: string[] = [];
  const asAuthor = options.by === "author" || options.authorDelegated === true;
  // An entry with nothing in it is nobody's: the pilot's fill (the first version of an empty entry) is the Director's to make.
  const nothingWritten = Boolean(active && !active.title.trim() && !active.body.trim() && !active.ghostwriter && (active.frontmatter.design === undefined || isEmptyRecord(active.frontmatter.design as Record<string, unknown>)));
  if (!asAuthor && active && active.intact === false && candidate.op !== "create" && !nothingWritten) {
    throw new EditorialVersionError("author_entry", it ? "La voce attiva è dell'autore: il Director non la sostituisce da solo." : "The active entry is the author's: the Director never replaces it on its own.");
  }
  const origin: OutlineOrigin = asAuthor ? "author" : "autopilot";
  const before = new Map<string, string>(options.files.map((file) => [file.path, file.content]));
  const entryContent = async (number: number, frontmatter: Record<string, unknown>): Promise<string> => {
    const { design: activeDesign, digest: _digest, ...keys } = frontmatter;
    const design = candidate.design ?? activeDesign;
    const ghostwriter = candidate.ghostwriter ?? active?.ghostwriter;
    const digest = origin === "autopilot" ? await outlineEntryDigest({ title: candidate.title, body: candidate.body, ghostwriter, design }) : undefined;
    // An empty design is no design (the previous version of an entry that had none, used again, takes the one a draft added away).
    return serializeOutlineChapter({ number, title: candidate.title, body: candidate.body, ...(ghostwriter ? { ghostwriter } : {}), origin, ...(digest ? { digest } : {}), frontmatter: { ...keys, ...(design !== undefined && !isEmptyRecord(design) ? { design } : {}) } });
  };
  const outline: BookFileChange[] = [];
  if (candidate.target.kind === "book") {
    const book = active as (SynopsisActiveEntry & Partial<Pick<OutlineBookEntry, "hash">>) | null;
    const digest = origin === "autopilot" ? await outlineBookDigest({ title: candidate.title, body: candidate.body }) : undefined;
    outline.push({ path: OUTLINE_BOOK_FILE, content: serializeOutlineBook({ title: candidate.title, body: candidate.body, origin, ...(digest ? { digest } : {}), frontmatter: book?.frontmatter }), expectedHash: book?.hash ?? null });
  } else if (candidate.op === "delete") {
    if (!options.approveDelete) throw new EditorialVersionError("needs_approval", it ? "Eliminare una voce della Sinossi richiede l'approvazione esplicita dell'autore." : "Deleting an entry of the Synopsis needs the author's explicit approval.");
    outline.push({ path: active!.path ?? outlineChapterPath(active!.number ?? candidate.target.number ?? 0), content: null, expectedHash: active!.hash ?? null });
  } else if (candidate.op === "move") {
    if (!asAuthor) throw new EditorialVersionError("needs_approval", it ? "Spostare una voce della Sinossi lo decide l'autore." : "Moving an entry of the Synopsis is the author's to decide.");
    if (!options.outline || !candidate.to || !active?.number) throw new EditorialVersionError("invalid", "A move needs the Synopsis as it is now, the entry and where it goes.");
    const moved = outlineChanges({ outline: options.outline, edit: { kind: "move", from: active.number, to: candidate.to } });
    const destination = outlineChapterPath(candidate.to);
    for (const change of moved.changes) outline.push(change.path === destination ? { ...change, content: await entryContent(candidate.to, active.frontmatter) } : change);
  } else if (candidate.op === "create") {
    const last = options.outline?.chapters.reduce((highest, entry) => Math.max(highest, entry.number), 0);
    const number = candidate.target.number ?? (last !== undefined ? last + 1 : undefined);
    if (!number) throw new EditorialVersionError("invalid", "A new entry needs its chapter, or the Synopsis to be placed after.");
    outline.push({ path: outlineChapterPath(number), content: await entryContent(number, { uid: candidate.target.uid ?? newUid("chapter") }), expectedHash: null });
  } else if (!isIdentical(candidate, active!)) {
    const number = active!.number ?? candidate.target.number;
    if (!number) throw new EditorialVersionError("invalid", "The entry to change has no chapter.");
    outline.push({ path: active!.path ?? outlineChapterPath(number), content: await entryContent(number, active!.frontmatter), expectedHash: active!.hash ?? null });
  }
  const changes: BookFileChange[] = [];
  if (outline.length) {
    const version = designSnapshotChange(options.files, { at, reason: "restore" });
    if (version) changes.push(version);
    else warnings.push(it ? "La Sinossi e la Bibbia non sono state salvate come versione (troppo grandi, o nessun file): il ripristino da questa scelta non sarà possibile." : "The Synopsis and the Bible were not kept as a version (too large, or no files): this choice cannot be restored from a version.");
    changes.push(...outline);
    const previous = await previousVersionChange(candidate, active, outline, options);
    if (previous) changes.push(previous);
  }
  const choice: SynopsisCandidateChoice = { action: options.by === "director" ? "director" : "use_draft", by: options.by, at, ...(options.rationale?.trim() ? { rationale: options.rationale.trim() } : {}), base_hash: candidate.base_hash, draft_hash: synopsisDraftHash(candidate), applied_at: at };
  changes.push(chosen(candidate, "applied", choice, options.by));
  if (options.journal !== undefined && outline.length) {
    const series = await outlineJournalChange({ journal: options.journal, before, changes: outline, by: asAuthor ? "author" : "autopilot", note: candidate.note, language: options.language, now: options.now });
    if (series) changes.push(series);
  }
  return { changes, warnings };
}
