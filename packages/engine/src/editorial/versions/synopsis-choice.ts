import { BIBLE_DECISIONS_FILE, decisionConflicts, decisionConflictText, readBibleDecisions, type DecisionConflict } from "../../book/bible.js";
import { outlineJournalChange, type OutlineJournalAuthor } from "../../book/outline-journal.js";
import type { ParsedOutline } from "../../book/outline.js";
import { OUTLINE_CHANGES_FILE } from "../../book/paths.js";
import { loadBookSnapshot } from "../../book/snapshot.js";
import type { BookFileChange, BookStore } from "../../book/store.js";
import { recordAppliedChangeSet } from "../changes/apply.js";
import { loadOutline } from "../material.js";
import { mergedVersionInputsChanged } from "./merge.js";
import {
  EditorialVersionError,
  SYNOPSIS_CANDIDATES_DIRECTORY,
  keepCurrentChanges,
  listSynopsisCandidates,
  loadSynopsisCandidates,
  readSynopsisCandidate,
  synopsisCandidatePath,
  synopsisCandidateState,
  useDraftChanges,
  type SynopsisActiveEntry,
  type SynopsisCandidate,
  type SynopsisCandidateState,
} from "./synopsis.js";
import { readVersionProvenance, type VersionUnit } from "./version-model.js";

/**
 * The author's choice about a draft of the Synopsis, as a service every host calls (the MCP of the personal server; the app's compare panel applies the same
 * engine rules through its own source): «Keep the current one» (only the draft changes; no AI) and «Use the draft» with the checks of the app — the draft as it
 * was read (its file's hash), where it stands (applied, set aside, made on an entry that changed since: stale), the locked decisions of the Bible (readable, and
 * not contradicted by what using it writes), a merged draft whose inputs changed since (compared again first), a frozen written chapter (only with the author's
 * approval), a deletion (only approved) —; then one commit with the Synopsis and the Bible kept as a version to restore, the entry written, the draft applied,
 * the ChangeSet that undoes it and the series of the journal of the Synopsis. A refusal writes nothing and says why.
 */

/** Why a choice was not made: nothing was written. */
export type SynopsisDraftRefusal =
  | { kind: "changed"; message: string }
  | { kind: "applied" | "discarded" | "identical" | "stale" | "kept"; message: string }
  | { kind: "decisions"; message: string; problems: string[] }
  | { kind: "locked"; message: string; locks: string[] }
  | { kind: "inputs"; message: string; changed: string[] }
  | { kind: "frozen"; message: string; chapter: number }
  | { kind: "needs_approval" | "author_entry" | "invalid"; message: string };

export type SynopsisDraftChoiceResult =
  | { status: "kept_current"; candidate: string }
  | { status: "applied"; candidate: string; warnings: string[]; chapter?: { number: number; written: boolean } }
  | { status: "refused"; candidate: string; refusal: SynopsisDraftRefusal };

export interface SynopsisDraftChoiceRequest {
  candidateId: string;
  action: "keep_current" | "use";
  /** The hash of the draft's file as it was read: a draft that changed since is not chosen. */
  expectedHash?: string;
  rationale?: string;
  /** The author approves a draft that deletes an entry. */
  approveDelete?: boolean;
  /** The author approves changing the entry of a written chapter that is frozen. */
  approveFrozen?: boolean;
  /** Who relays the choice, for the journal of the Synopsis (default the author). */
  journalBy?: OutlineJournalAuthor;
  /** Who made the choice, in the book's records of it (default the author: `director` when the author delegated it to the Director). */
  decidedBy?: "author" | "director";
  /** The author delegated the choice to the Director (they asked for it): an entry the author wrote may then be replaced by the draft the Director chose. */
  authorDelegated?: boolean;
}

/** The active entry (or the description of the book) a draft is about, as the engine reads it. */
export function synopsisActiveEntryOf(candidate: Pick<SynopsisCandidate, "target">, outline: ParsedOutline): SynopsisActiveEntry | null {
  if (candidate.target.kind === "book") {
    const book = outline.book;
    if (!book) return null;
    return { title: book.title, body: book.body, contentDigest: book.contentDigest, frontmatter: book.frontmatter, ...(book.hash ? { hash: book.hash } : {}), path: book.path, intact: book.intact, origin: book.origin, ...(book.unreadable ? { unreadable: true } : {}) };
  }
  const number = candidate.target.number;
  return (number ? outline.chapters.find((entry) => entry.number === number) : undefined) ?? null;
}

/** The unit of the universal comparison a draft is a version of. */
export function synopsisDraftUnit(candidate: Pick<SynopsisCandidate, "target">): VersionUnit {
  return candidate.target.kind === "book" ? { level: "design", target: "book" } : { level: "design", target: "entry", number: candidate.target.number ?? 0 };
}

async function readAll(store: BookStore, paths: readonly string[]): Promise<Array<{ path: string; content: string; hash: string }>> {
  if (!paths.length) return [];
  if (store.readMany) return store.readMany([...paths]);
  return (await Promise.all(paths.map((path) => store.read(path)))).filter((file): file is { path: string; content: string; hash: string } => Boolean(file));
}

/** The Synopsis and the Bible as they are now: what a use keeps first as a version to restore. */
async function designFiles(store: BookStore): Promise<Array<{ path: string; content: string; hash: string }>> {
  const paths = (await store.list()).map((entry) => entry.path).filter((path) => (path.startsWith("outline/") || path.startsWith("bible/")) && !path.endsWith("/"));
  return readAll(store, paths);
}

/** The locks a draft would contradict if it were used now (none when it cannot be used), and why it cannot when it cannot. */
async function draftUse(candidate: SynopsisCandidate, active: SynopsisActiveEntry | null, input: { files: ReadonlyArray<{ path: string; content: string }>; outline: ParsedOutline; decisions: ReturnType<typeof readBibleDecisions>["value"]; language: string; now: Date; approveDelete?: boolean; rationale?: string; by?: "author" | "director"; authorDelegated?: boolean; candidates?: readonly SynopsisCandidate[] }): Promise<{ changes: BookFileChange[]; warnings: string[]; locks: DecisionConflict[] }> {
  const used = await useDraftChanges(candidate, active, { by: input.by ?? "author", ...(input.authorDelegated ? { authorDelegated: true } : {}), ...(input.candidates ? { candidates: input.candidates } : {}), now: input.now, language: input.language, files: input.files.map(({ path, content }) => ({ path, content })), outline: input.outline, ...(input.approveDelete ? { approveDelete: true } : {}), ...(input.rationale ? { rationale: input.rationale } : {}) });
  const before = new Map(input.files.map((file) => [file.path, file.content]));
  const locks = decisionConflicts(used.changes.filter((change) => change.path.startsWith("outline/")).map((change) => ({ path: change.path, before: before.get(change.path) ?? null, after: change.content })), input.decisions);
  return { ...used, locks };
}

/** A draft of the Synopsis as a host lists it: where it stands, the locks it would contradict, and the chapter it is about. */
export interface SynopsisDraftView {
  candidate: SynopsisCandidate;
  active: SynopsisActiveEntry | null;
  state: SynopsisCandidateState;
  /** The locked decisions using it would contradict, in the language given (only for a draft still to choose). */
  locks: string[];
  chapter?: { number: number; written: boolean; frozen: boolean };
}

/** The drafts of the Synopsis (oldest first), each with where it stands, its locks and its chapter; what could not be read is said. */
export async function listSynopsisDrafts(store: BookStore, options: { language: string; now?: Date }): Promise<{ drafts: SynopsisDraftView[]; problems: string[]; decisionsReadable: boolean }> {
  const snapshot = await loadBookSnapshot(store);
  const outline = await loadOutline(store, snapshot);
  const candidateFiles = await readAll(store, (await store.list()).map((entry) => entry.path).filter((path) => path.startsWith(`${SYNOPSIS_CANDIDATES_DIRECTORY}/`) && path.endsWith(".md")));
  const { candidates, problems } = listSynopsisCandidates(candidateFiles);
  const files = await designFiles(store);
  const decisions = readBibleDecisions(files.find((file) => file.path === BIBLE_DECISIONS_FILE)?.content ?? null);
  const drafts: SynopsisDraftView[] = [];
  for (const candidate of candidates) {
    const active = synopsisActiveEntryOf(candidate, outline);
    const state = synopsisCandidateState(candidate, active);
    let locks: string[] = [];
    if ((state === "pending" || state === "kept_current") && !decisions.problems.length) {
      try {
        locks = (await draftUse(candidate, active, { files, outline, decisions: decisions.value, language: options.language, now: options.now ?? new Date(), approveDelete: true })).locks.map((conflict) => decisionConflictText(conflict, options.language));
      } catch {
        locks = [];
      }
    }
    const number = candidate.target.kind === "book" ? undefined : candidate.target.number;
    const written = number !== undefined ? snapshot.chapters.find((chapter) => chapter.number === number) : undefined;
    drafts.push({ candidate, active, state, locks, ...(number !== undefined ? { chapter: { number, written: Boolean(written), frozen: Boolean(written?.frozen) } } : {}) });
  }
  return { drafts, problems, decisionsReadable: decisions.problems.length === 0 };
}

const refused = (candidate: string, refusal: SynopsisDraftRefusal): SynopsisDraftChoiceResult => ({ status: "refused", candidate, refusal });

/** Makes the author's choice about a draft of the Synopsis (see the module). Throws `EditorialVersionError` (`not_found`) for a draft that is not there or cannot be read. */
export async function chooseSynopsisDraft(ports: { store: BookStore; now: () => Date; language: string }, request: SynopsisDraftChoiceRequest): Promise<SynopsisDraftChoiceResult> {
  const { store } = ports;
  const id = request.candidateId.trim();
  const file = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(id) ? await store.read(synopsisCandidatePath(id)) : null;
  const candidate = file ? readSynopsisCandidate(file.content, file.path, file.hash).value : null;
  if (!file || !candidate) throw new EditorialVersionError("not_found", `There is no readable draft ${id} of the Synopsis.`);
  if (request.expectedHash && request.expectedHash !== file.hash) return refused(id, { kind: "changed", message: `The draft ${id} changed since it was read: read it again. Nothing was written.` });
  const snapshot = await loadBookSnapshot(store);
  const outline = await loadOutline(store, snapshot);
  const active = synopsisActiveEntryOf(candidate, outline);
  const state = synopsisCandidateState(candidate, active);
  const now = ports.now();
  if (state === "applied") return refused(id, { kind: "applied", message: `The draft ${id} is already used in the Synopsis.` });
  if (state === "discarded") return refused(id, { kind: "discarded", message: `The draft ${id} was set aside (or replaced by a newer one): nothing was written.` });
  if (state === "identical") return refused(id, { kind: "identical", message: `The draft ${id} says what the entry already says: there is nothing to choose.` });
  if (state === "stale") return refused(id, { kind: "stale", message: `The entry changed since the draft ${id} was made: it must be made again on the entry as it is now, never used.` });

  if (request.action === "keep_current") {
    if (state === "kept_current") return refused(id, { kind: "kept", message: `The current entry was already kept over the draft ${id}.` });
    await store.commit(keepCurrentChanges(candidate, request.decidedBy ?? "author", now, request.rationale), `Synopsis: keep the current entry over the draft ${id}`);
    return { status: "kept_current", candidate: id };
  }

  const files = await designFiles(store);
  const decisions = readBibleDecisions(files.find((entry) => entry.path === BIBLE_DECISIONS_FILE)?.content ?? null);
  if (decisions.problems.length) return refused(id, { kind: "decisions", message: "The locked decisions of the Bible cannot be read: no draft is used until they are corrected.", problems: decisions.problems });
  const number = candidate.target.kind === "book" ? undefined : candidate.target.number;
  const written = number !== undefined ? snapshot.chapters.find((chapter) => chapter.number === number) : undefined;
  if (written?.frozen && !request.approveFrozen) return refused(id, { kind: "frozen", message: `Chapter ${number} is written and frozen: its entry changes only with the author's approval.`, chapter: number! });
  // A merged draft is used only while what it was made from says what it said (else it is compared again first).
  const provenance = readVersionProvenance(candidate.extra?.version_op);
  if (provenance?.origin === "merge") {
    const changed = await mergedVersionInputsChanged({ store, unit: synopsisDraftUnit(candidate), provenance, language: ports.language });
    if (changed.length) return refused(id, { kind: "inputs", message: `What the merged draft ${id} was made from changed since: compare it again before using it.`, changed });
  }
  let use: Awaited<ReturnType<typeof draftUse>>;
  try {
    use = await draftUse(candidate, active, { files, outline, decisions: decisions.value, language: ports.language, now, candidates: await loadSynopsisCandidates(store), ...(request.decidedBy ? { by: request.decidedBy } : {}), ...(request.authorDelegated ? { authorDelegated: true } : {}), ...(request.approveDelete ? { approveDelete: true } : {}), ...(request.rationale ? { rationale: request.rationale } : {}) });
  } catch (error) {
    if (!(error instanceof EditorialVersionError)) throw error;
    const kind = error.code === "stale" || error.code === "applied" || error.code === "needs_approval" || error.code === "author_entry" ? error.code : "invalid";
    return refused(id, { kind, message: error.message });
  }
  if (use.locks.length) return refused(id, { kind: "locked", message: `Using the draft ${id} would contradict a locked decision: it is not used (change the decision, or the draft, first).`, locks: use.locks.map((conflict) => decisionConflictText(conflict, ports.language)) });
  const where = number === undefined ? "the description of the book" : `chapter ${number}`;
  const title = `Synopsis: ${where} takes the draft ${id}`;
  // The ChangeSet that undoes it, and the series of the journal of the Synopsis, in the same commit (as the app's choice writes them).
  const recorded = await recordAppliedChangeSet({ read: (path) => store.read(path) }, use.changes, { title, reason: request.rationale?.trim() || title, by: request.decidedBy ?? "author", now, draftRefs: [id] });
  const before = new Map(files.map((entry) => [entry.path, entry.content]));
  const journalFile = await store.read(OUTLINE_CHANGES_FILE);
  const journal = await outlineJournalChange({ journal: journalFile ? { content: journalFile.content, hash: journalFile.hash } : null, before, changes: recorded, by: request.journalBy ?? "author", language: ports.language, ...(candidate.note ? { note: candidate.note } : {}), now });
  await store.commit(journal ? [...recorded, journal] : recorded, title);
  return { status: "applied", candidate: id, warnings: use.warnings, ...(number !== undefined ? { chapter: { number, written: Boolean(written) } } : {}) };
}
