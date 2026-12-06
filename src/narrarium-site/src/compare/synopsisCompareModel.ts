import { stringify } from "yaml";
import {
  BIBLE_DECISIONS_FILE,
  OUTLINE_DESIGN_KEYS,
  SYNOPSIS_CANDIDATES_DIRECTORY,
  choiceActions,
  choiceItemState,
  decisionConflicts,
  identicalVersions,
  isPreviousVersion,
  keepCurrentChanges,
  listSynopsisCandidates,
  parseOutline,
  readBibleDecisions,
  readVersionProvenance,
  serializeSynopsisCandidate,
  synopsisCandidateState,
  synopsisCandidateTargetKey,
  useDraftChanges as adoptDraftChanges,
  writeSynopsisCandidate,
  type BibleDecisions,
  type BookFileChange,
  type DecisionConflict,
  type DirectorVersionChoice,
  type EditorialChoiceAction,
  type EditorialChoiceItemState,
  type ParsedOutline,
  type SynopsisActiveEntry,
  type SynopsisCandidate,
  type SynopsisCandidateState,
  type SynopsisCandidateTarget,
  type VersionProvenance,
  type VersionUnit,
} from "narrarium-engine";
import { constitutionOf } from "@/compare/constitution";
import { redoTargetOf } from "@/editorial/redoLoop";
import type { OutlineFile } from "@/outline/outlineModel";
import type { OutlineSource } from "@/outline/outlineSource";

/**
 * The drafts of the Synopsis next to the entries they would replace (the candidates an editorial run, the autopilot, Brainstorming or the author made in
 * `editorial/candidates/synopsis/`). The rules are the engine's — where a draft stands (`synopsisCandidateState`), what it offers (`choiceActions`), what keeping
 * or using it writes (`keepCurrentChanges`, `useDraftChanges`), what a locked decision holds back (`decisionConflicts`) —; this module reads the book through
 * the Synopsis' source, gathers what the panel shows and plans the choices made for several drafts at once.
 */

/** The three ways the Studio lists the drafts: what waits for the author, the whole book chapter by chapter, and the versions a use replaced. */
export const DRAFTS_VIEWS = ["pending", "book", "previous"] as const;
export type DraftsView = (typeof DRAFTS_VIEWS)[number];
/** What was decided of the drafts, shown on request: the drafts used, the ones the author kept the entry over, and the ones the entry changed after. */
export const DRAFTS_HISTORY = ["adopted", "kept", "stale"] as const;
export type DraftsHistory = (typeof DRAFTS_HISTORY)[number];
/** What the list of the drafts shows: one of the views, or a part of the history. */
export type DraftsMode = DraftsView | DraftsHistory;
/** Where a draft is kept: waiting for a choice, a version a use replaced, or a part of the history. */
export type DraftShelf = "pending" | "previous" | DraftsHistory;

/** Why an action of a draft is off. */
export type DisabledReason = "stale" | "applied" | "kept" | "identical" | "discarded" | "locked" | "decisions" | "combineOp" | "gone" | "inputs";

/** Why a draft of a selection is left out of a choice made for several. */
export type BulkSkip = "stale" | "applied" | "kept" | "identical" | "discarded" | "locked" | "decisions" | "confirm" | "sameChapter" | "noText" | "noEntry";

export type BulkAction = "keep" | "use" | "director" | "readers" | "redo";
/** The choices for the drafts selected that are planned here and carried out by the panel; the Director's is a resolution of the proposals (`planDirectorJob`), carried out by the autopilot. */
export type PanelBulkAction = Exclude<BulkAction, "director">;

/** The readers asked for each draft when no one is named: the first enabled readers of the panel (the engine's `VERSION_READERS_DEFAULT`). */
export const BULK_READERS_PER_DRAFT = 3;

/** The actions a draft's card offers. */
export type CardAction = "keep" | "use" | "director" | "combine";

/** How an item is shown: the engine's words, «superseded» for a draft another one replaced, and «previous_version» for the entry a use replaced that waits to be used again. */
export type ShownState = EditorialChoiceItemState | "superseded" | "previous_version";

/** A version of an entry as the panel shows it: what it says, with the ghostwriter and the design it has. */
export interface VersionView {
  title: string;
  body: string;
  ghostwriter?: string;
  design?: Record<string, unknown>;
}

export interface SynopsisDraftItem {
  candidate: SynopsisCandidate;
  /** The active entry (or description) the draft is compared with; `null`: there is none. */
  active: SynopsisActiveEntry | null;
  state: SynopsisCandidateState;
  shown: ShownState;
  actions: EditorialChoiceAction[];
  /** The locked decisions the draft would contradict if it were used. */
  locks: DecisionConflict[];
  /** The chapter (its number) or `book`. */
  group: string;
  /** The two versions as the Director reads them. */
  texts: { current: string; draft: string };
  /** Where the draft comes from when a merge or a regeneration made it (its `version_op`). */
  provenance: VersionProvenance | null;
  /** What a merged draft was made from that changed since (its parents, the profiles, the instructions): it is used only after it is compared again. */
  inputsChanged: string[];
}

export interface SynopsisDraftGroup {
  key: string;
  kind: "book" | "chapter";
  number?: number;
  title: string;
  /** The newest first. */
  items: SynopsisDraftItem[];
}

export interface SynopsisDraftsView {
  items: SynopsisDraftItem[];
  groups: SynopsisDraftGroup[];
  /** What could not be read of the candidates (each names its file). */
  problems: string[];
  outline: ParsedOutline;
  /** The Synopsis and the Bible as they are now, with their hashes: what a use keeps first as a version. */
  files: OutlineFile[];
  decisions: { readable: boolean; value: BibleDecisions };
  constitution: string;
  constraints: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

/** The active entry a candidate is about, as the engine reads it: the description of the book, or the entry of its chapter (by number). */
export function activeEntryOf(candidate: SynopsisCandidate, outline: ParsedOutline): SynopsisActiveEntry | null {
  if (candidate.target.kind === "book") {
    const book = outline.book;
    if (!book) return null;
    return { title: book.title, body: book.body, contentDigest: book.contentDigest, frontmatter: book.frontmatter, ...(book.hash ? { hash: book.hash } : {}), path: book.path, intact: book.intact, origin: book.origin, ...(book.unreadable ? { unreadable: true } : {}) };
  }
  const number = candidate.target.number;
  return (number ? outline.chapters.find((entry) => entry.number === number) : undefined) ?? null;
}

/** The unit of the universal comparison a candidate is a version of: the description of the book, or the entry of its chapter. */
export function versionUnitOf(candidate: Pick<SynopsisCandidate, "target">): VersionUnit {
  return candidate.target.kind === "book" ? { level: "design", target: "book" } : { level: "design", target: "entry", number: candidate.target.number ?? 0 };
}

/** Whether a draft is a merge the Director did not validate (its use asks a confirmation first). */
export function unvalidatedMerge(item: Pick<SynopsisDraftItem, "provenance">): boolean {
  const validation = item.provenance?.origin === "merge" ? item.provenance.details?.validation : undefined;
  return Boolean(validation && typeof validation === "object" && (validation as { valid?: unknown }).valid !== true);
}

export function groupKeyOf(candidate: Pick<SynopsisCandidate, "target">): string {
  return candidate.target.kind === "book" ? "book" : String(candidate.target.number ?? 0);
}

// ─── The versions ───────────────────────────────────────────────────────────

export function activeVersion(item: Pick<SynopsisDraftItem, "active">): VersionView | null {
  const active = item.active;
  if (!active) return null;
  const design = isRecord(active.frontmatter.design) ? active.frontmatter.design : undefined;
  return { title: active.title, body: active.body, ...(active.ghostwriter ? { ghostwriter: active.ghostwriter } : {}), ...(design ? { design } : {}) };
}

/** The entry as it would be with the draft: a ghostwriter or a design the draft does not give stays the active one's. `null` for a draft that deletes the entry. */
export function draftVersion(item: Pick<SynopsisDraftItem, "active" | "candidate">): VersionView | null {
  if (item.candidate.op === "delete") return null;
  const active = activeVersion(item);
  const ghostwriter = item.candidate.ghostwriter ?? active?.ghostwriter;
  const design = item.candidate.design ?? active?.design;
  return { title: item.candidate.title, body: item.candidate.body, ...(ghostwriter ? { ghostwriter } : {}), ...(design ? { design } : {}) };
}

export type DesignValue =
  | { kind: "text"; text: string }
  | { kind: "list"; items: string[] }
  | { kind: "flag"; value: boolean }
  | { kind: "other"; text: string };

export interface DesignField {
  key: string;
  /** A field of the engine's design (`compare.design.<key>` names it); otherwise a key of the author's, shown as it is. */
  known: boolean;
  value: DesignValue;
}

const KNOWN_DESIGN = new Set<string>(OUTLINE_DESIGN_KEYS);

function designValue(value: unknown): DesignValue {
  if (typeof value === "string") return { kind: "text", text: value };
  if (typeof value === "number") return { kind: "text", text: String(value) };
  if (typeof value === "boolean") return { kind: "flag", value };
  if (Array.isArray(value) && value.every((item) => typeof item === "string" || typeof item === "number")) return { kind: "list", items: value.map(String) };
  return { kind: "other", text: stringify(value).trim() };
}

function emptyValue(value: unknown): boolean {
  return value === undefined || value === null || (typeof value === "string" && !value.trim()) || (Array.isArray(value) && value.length === 0);
}

/** The fields of a design in the engine's order, then the author's own keys. */
export function designFields(design: Record<string, unknown> | undefined): DesignField[] {
  if (!design) return [];
  const known = OUTLINE_DESIGN_KEYS.filter((key) => key in design);
  const others = Object.keys(design).filter((key) => !KNOWN_DESIGN.has(key)).sort();
  return [...known, ...others].flatMap((key) => (emptyValue(design[key]) ? [] : [{ key, known: KNOWN_DESIGN.has(key), value: designValue(design[key]) }]));
}

/** A value of a design as one text (a list one item per line, a flag in the words given). */
export function designValueText(value: DesignValue | null, words: { yes: string; no: string }): string {
  if (!value) return "";
  switch (value.kind) {
    case "list":
      return value.items.join("\n");
    case "flag":
      return value.value ? words.yes : words.no;
    default:
      return value.text;
  }
}

/** A version as the Director reads it: its title, its text and its design, a field a line. */
export function versionText(version: VersionView | null): string {
  if (!version) return "";
  const design = designFields(version.design).map((field) => `${field.key}: ${field.value.kind === "list" ? field.value.items.join("; ") : field.value.kind === "flag" ? String(field.value.value) : field.value.text}`);
  return [version.title.trim(), version.body.trim(), design.join("\n")].filter(Boolean).join("\n\n");
}

/** A field that differs between two versions (or not), for «Show differences». */
export interface FieldDifference {
  key: string;
  kind: "title" | "body" | "ghostwriter" | "design";
  known: boolean;
  before: DesignValue | null;
  after: DesignValue | null;
  same: boolean;
}

const canonical = (value: DesignValue | null) => (value ? JSON.stringify(value.kind === "list" ? value.items.map((item) => item.trim()) : value.kind === "flag" ? value.value : value.text.replace(/\r\n?/g, "\n").trim()) : "");

/** The title, the text, the ghostwriter and each field of the design of two versions, each said to differ or not. */
export function versionDifferences(before: VersionView | null, after: VersionView | null): FieldDifference[] {
  const text = (value: string | undefined): DesignValue | null => (value?.trim() ? { kind: "text", text: value } : null);
  const rows: Array<Omit<FieldDifference, "same">> = [
    { key: "title", kind: "title", known: true, before: text(before?.title), after: text(after?.title) },
    { key: "body", kind: "body", known: true, before: text(before?.body), after: text(after?.body) },
    { key: "ghostwriter", kind: "ghostwriter", known: true, before: text(before?.ghostwriter), after: text(after?.ghostwriter) },
  ];
  const was = designFields(before?.design);
  const now = designFields(after?.design);
  const keys = [...new Set([...was, ...now].map((field) => field.key))];
  const order = (key: string) => (KNOWN_DESIGN.has(key) ? OUTLINE_DESIGN_KEYS.indexOf(key as (typeof OUTLINE_DESIGN_KEYS)[number]) : OUTLINE_DESIGN_KEYS.length);
  keys.sort((left, right) => order(left) - order(right) || left.localeCompare(right));
  for (const key of keys) rows.push({ key, kind: "design", known: KNOWN_DESIGN.has(key), before: was.find((field) => field.key === key)?.value ?? null, after: now.find((field) => field.key === key)?.value ?? null });
  return rows.filter((row) => row.before || row.after).map((row) => ({ ...row, same: canonical(row.before) === canonical(row.after) }));
}

// ─── Where a draft stands ───────────────────────────────────────────────────

/**
 * Where a draft is kept. A draft that waits for a choice is `pending`. The version a use replaced (`previous`) is not a proposal: while it waits (or is out of date) it is kept apart,
 * never among the drafts to choose or the history, so it is counted as neither; once it was used or kept it is history like any other draft. A draft replaced by a newer one, or
 * let go, is kept nowhere: the history of its chapter says it.
 */
export function shelfOf(item: Pick<SynopsisDraftItem, "state" | "candidate">): DraftShelf | null {
  if (item.candidate.status === "superseded") return null;
  if (isPreviousVersion(item.candidate) && (item.state === "pending" || item.state === "stale")) return "previous";
  switch (item.state) {
    case "pending":
      return "pending";
    case "applied":
      return "adopted";
    case "kept_current":
    case "identical":
      return "kept";
    case "stale":
      return "stale";
    default:
      return null;
  }
}

/** The newer draft first (the id breaks a tie, the same way every time). */
export function newestFirst(left: Pick<SynopsisDraftItem, "candidate">, right: Pick<SynopsisDraftItem, "candidate">): number {
  return right.candidate.created_at.localeCompare(left.candidate.created_at) || right.candidate.id.localeCompare(left.candidate.id);
}

/** The drafts of a chapter a mode lists, the newest first: the ones that wait (in «To decide» and «The whole book»), the versions a use replaced, or a part of the history. */
export function draftsInMode(items: readonly SynopsisDraftItem[], mode: DraftsMode): SynopsisDraftItem[] {
  const shelf: DraftShelf = mode === "book" ? "pending" : mode;
  return items.filter((item) => shelfOf(item) === shelf).sort(newestFirst);
}

/** The draft a chapter shows: the one the author picked among those listed, otherwise the newest. */
export function pickDraft(choices: readonly SynopsisDraftItem[], picked?: string): SynopsisDraftItem | null {
  return choices.find((item) => item.candidate.id === picked) ?? choices[0] ?? null;
}

/** How many chapters have a version a use replaced waiting, and how many drafts each part of the history holds. */
export function shelfCounts(items: readonly SynopsisDraftItem[]): Record<"previous" | DraftsHistory, number> {
  const previous = new Set<string>();
  const counts: Record<DraftsHistory, number> = { adopted: 0, kept: 0, stale: 0 };
  for (const item of items) {
    const shelf = shelfOf(item);
    if (shelf === "previous") previous.add(item.group);
    else if (shelf && shelf !== "pending") counts[shelf] += 1;
  }
  return { previous: previous.size, ...counts };
}

/** The proposals that are older than another proposal of their chapter still waiting: «Keep only the newest draft of each chapter» sets them aside. */
export function olderPendingCount(groups: readonly SynopsisDraftGroup[]): number {
  return groups.reduce((total, group) => total + Math.max(0, group.items.filter((item) => item.candidate.status === "proposed" && !isPreviousVersion(item.candidate)).length - 1), 0);
}

/** A real proposal made by a new review, not the archived entry kept as the previous version. */
export function isReviewDraft(item: Pick<SynopsisDraftItem, "candidate">): boolean {
  return item.candidate.origin !== "previous" && item.candidate.status !== "superseded";
}

function stateReason(item: SynopsisDraftItem): DisabledReason {
  switch (item.state) {
    case "stale":
      return "stale";
    case "applied":
      return "applied";
    case "kept_current":
      return "kept";
    case "identical":
      return "identical";
    default:
      return "discarded";
  }
}

const ENGINE_ACTION: Record<CardAction, EditorialChoiceAction> = { keep: "keep_current", use: "use_draft", director: "director", combine: "merge" };

/** Why an action of a draft is off (`null`: it is on): the engine's actions for where the draft stands, then the locks, the decisions and what the draft is. */
export function disabledReason(item: SynopsisDraftItem, action: CardAction, decisionsReadable: boolean): DisabledReason | null {
  if (!item.actions.includes(ENGINE_ACTION[action])) return stateReason(item);
  if (action === "combine" && (item.candidate.op === "delete" || item.candidate.op === "move")) return "combineOp";
  if (action === "use" || action === "director") {
    if (!decisionsReadable) return "decisions";
    if (item.locks.length) return "locked";
    if (item.inputsChanged.length) return "inputs";
  }
  if (action === "director" && identicalVersions(item.texts.current, item.texts.draft)) return "identical";
  return null;
}

/** Whether «Compare again» is offered: a stale draft, or a merged one whose inputs changed since. */
export function offersAgain(item: Pick<SynopsisDraftItem, "state" | "inputsChanged">): boolean {
  return item.state === "stale" || (item.inputsChanged.length > 0 && (item.state === "pending" || item.state === "kept_current"));
}

/** Why «Compare again» cannot make a new draft (`null`: it can): a draft that deletes or moves an entry that is no longer there. */
export function againReason(item: SynopsisDraftItem): DisabledReason | null {
  if ((item.candidate.op === "delete" || item.candidate.op === "move") && !item.active) return "gone";
  return null;
}

// ─── Several at once ────────────────────────────────────────────────────────

export interface BulkPlan {
  action: PanelBulkAction;
  /** The drafts the action is carried out on. */
  run: SynopsisDraftItem[];
  skipped: Array<{ item: SynopsisDraftItem; reason: BulkSkip }>;
  /** The AI calls it makes (the readers': up to `BULK_READERS_PER_DRAFT` a draft). */
  calls: number;
}

function skipOf(action: PanelBulkAction, item: SynopsisDraftItem, decisionsReadable: boolean, chapters: ReadonlySet<string>): BulkSkip | null {
  // «Redo the loop» makes another draft of the entry (or of the description of the book): a deletion or a move has no text to make again, and a draft for an entry that does not exist yet has
  // none to redo it on. Any other draft can be redone, whatever it came to (out of date, kept, already used): the new draft is made on the entry as it is now.
  if (action === "redo") {
    if (item.candidate.op === "delete" || item.candidate.op === "move") return "noText";
    return redoTargetOf(item.candidate) ? (chapters.has(item.group) ? "sameChapter" : null) : "noEntry";
  }
  switch (item.state) {
    case "applied":
      return "applied";
    case "stale":
      return "stale";
    case "identical":
      return "identical";
    case "discarded":
      return "discarded";
    default:
      break;
  }
  // The readers judge what each version says: a deletion or a move has no text, and a draft with no entry beside it has nothing to be read against. Nothing is applied, so no lock matters.
  if (action === "readers") {
    if (item.candidate.op === "delete" || item.candidate.op === "move") return "noText";
    return item.active ? null : "noEntry";
  }
  if (action === "keep") return item.state === "kept_current" ? "kept" : null;
  // Deleting or moving an entry is confirmed for that draft alone.
  if (item.candidate.op === "delete" || item.candidate.op === "move") return "confirm";
  if (!decisionsReadable) return "decisions";
  if (item.locks.length) return "locked";
  if (action === "use" && chapters.has(item.group)) return "sameChapter";
  return null;
}

/** What a choice made for several drafts does: the drafts it is carried out on, those it leaves out and why, and the AI calls it makes. Never a stale draft or a locked chapter. */
export function planBulk(action: PanelBulkAction, selected: readonly SynopsisDraftItem[], decisionsReadable: boolean): BulkPlan {
  const run: SynopsisDraftItem[] = [];
  const skipped: BulkPlan["skipped"] = [];
  const chapters = new Set<string>();
  // One loop for a chapter whatever the number of its drafts selected: the newest draft is the one that counts (its loop gives the settings).
  const ordered = action === "redo" ? [...selected].sort((left, right) => right.candidate.created_at.localeCompare(left.candidate.created_at)) : selected;
  for (const item of ordered) {
    const reason = skipOf(action, item, decisionsReadable, chapters);
    if (reason) skipped.push({ item, reason });
    else {
      run.push(item);
      chapters.add(item.group);
    }
  }
  return { action, run, skipped, calls: action === "readers" ? run.length * BULK_READERS_PER_DRAFT : 0 };
}

// ─── The Director decides the drafts selected ───────────────────────────────

/** A draft selected that the Director does not judge: it waits for no choice any more. */
export type DirectorJobSkip = Extract<BulkSkip, "stale" | "applied" | "kept" | "identical" | "discarded">;
/** A draft the Director leaves to the author without comparing it, as the author's own choice would refuse it: a locked decision, a deletion. */
export type DirectorJobLeft = "locked" | "deletion";

/**
 * What «Let the Director decide» does with the drafts selected, said before it starts: the request names every draft selected (`ids`), and the resolution of the
 * proposals (`resolveSynopsisDrafts`) judges, of the ones that still wait, only the newest of each entry, in the order of the Synopsis; the older ones of that entry are set
 * aside in its favour before anything is asked.
 */
export interface DirectorJobPlan {
  action: "director";
  /** Every draft selected, in the order of the list: what the request names (`candidateIds`). */
  ids: string[];
  /** The draft of each entry the Director judges, in the order of the Synopsis. */
  judged: SynopsisDraftItem[];
  /** The older drafts selected of an entry whose newest one is judged. */
  setAside: SynopsisDraftItem[];
  /** How many entries have more than one draft selected that waits. */
  severalEntries: number;
  skipped: Array<{ item: SynopsisDraftItem; reason: DirectorJobSkip }>;
  left: Array<{ item: SynopsisDraftItem; reason: DirectorJobLeft }>;
  /** The Director's comparisons: one AI call for each draft it compares (the Brainstormer adds the calls of a new version, when they make one). */
  calls: number;
}

const DIRECTOR_JOB_SKIP: Partial<Record<SynopsisCandidateState, DirectorJobSkip>> = { applied: "applied", stale: "stale", identical: "identical", discarded: "discarded", kept_current: "kept" };

/** The newer of two drafts first, as the resolution orders them: the later `created_at`, then the greater id. */
const newerFirst = (left: SynopsisDraftItem, right: SynopsisDraftItem): number => right.candidate.created_at.localeCompare(left.candidate.created_at) || right.candidate.id.localeCompare(left.candidate.id);
/** Where an entry comes in the Synopsis: the description of the book first, then the chapters in order. */
const placeOf = (item: SynopsisDraftItem): number => (item.candidate.target.kind === "book" ? 0 : item.candidate.target.number ?? Number.MAX_SAFE_INTEGER);
/** The entry a draft is about, as the resolution tells them apart (a new entry with neither a number nor a uid is an entry of its own). */
const entryOf = (item: SynopsisDraftItem): string => {
  const key = synopsisCandidateTargetKey(item.candidate.target);
  return key === "chapter:?" ? `draft:${item.candidate.id}` : key;
};

export function planDirectorJob(selected: readonly SynopsisDraftItem[]): DirectorJobPlan {
  const skipped: DirectorJobPlan["skipped"] = [];
  const entries = new Map<string, SynopsisDraftItem[]>();
  for (const item of selected) {
    const reason = DIRECTOR_JOB_SKIP[item.state];
    if (reason) skipped.push({ item, reason });
    else entries.set(entryOf(item), [...(entries.get(entryOf(item)) ?? []), item]);
  }
  const judged: SynopsisDraftItem[] = [];
  const setAside: SynopsisDraftItem[] = [];
  let severalEntries = 0;
  for (const drafts of entries.values()) {
    const [newest, ...older] = [...drafts].sort(newerFirst);
    judged.push(newest);
    setAside.push(...older);
    if (older.length) severalEntries += 1;
  }
  judged.sort((left, right) => placeOf(left) - placeOf(right) || -newerFirst(left, right));
  const left = judged.flatMap((item): DirectorJobPlan["left"] => (item.locks.length ? [{ item, reason: "locked" }] : item.candidate.op === "delete" ? [{ item, reason: "deletion" }] : []));
  return { action: "director", ids: selected.map((item) => item.candidate.id), judged, setAside, severalEntries, skipped, left, calls: judged.length - left.length };
}

/**
 * Whether the Director's choice for a draft can be applied with the others, in one change: never a draft that waits no more (out of date, decided), a locked entry, a deletion
 * or a move (those are confirmed one by one), a choice the Director left to the author, or a draft it says needs work first.
 */
export function directorChoiceApplicable(item: SynopsisDraftItem, choice: Pick<DirectorVersionChoice, "choice" | "applicable">): boolean {
  if (choice.choice === "needs_author" || item.state !== "pending" || item.locks.length) return false;
  if (choice.choice === "current") return true;
  return choice.applicable && item.candidate.op !== "delete" && item.candidate.op !== "move";
}

// ─── What the choices write ─────────────────────────────────────────────────

/** «Keep current»: only the candidate changes. */
export function keepChanges(item: SynopsisDraftItem, by: "author" | "director", now: Date, rationale?: string): BookFileChange[] {
  return keepCurrentChanges(item.candidate, by, now, rationale);
}

/** The locked decisions the changes of the Synopsis would contradict, against the files as they are now. */
export function locksOf(changes: readonly BookFileChange[], files: readonly OutlineFile[], decisions: BibleDecisions): DecisionConflict[] {
  const before = new Map(files.map((file) => [file.path, file.content]));
  return decisionConflicts(changes.filter((change) => change.path.startsWith("outline/")).map((change) => ({ path: change.path, before: before.get(change.path) ?? null, after: change.content })), decisions);
}

/** What a use reads of the book: the files, the Synopsis and the decisions; with the drafts it also knows which previous version already waits (and is not written twice). */
export type AdoptionView = Pick<SynopsisDraftsView, "files" | "outline" | "decisions"> & Partial<Pick<SynopsisDraftsView, "items">>;

export interface DraftAdoption {
  changes: BookFileChange[];
  warnings: string[];
  locks: DecisionConflict[];
}

/**
 * «Use draft» (the author's, or the Director's when the author asked it to choose): the engine's changes — the Synopsis and the Bible kept first as a version
 * to restore (`keepVersion`, once a commit), the entry written keeping every key of its frontmatter, the entry it replaced kept as a draft of its own (origin
 * `previous`, from the engine: one place for every way of using a draft, `view.items` says which one already waits), the candidate applied — and the locked decisions they would
 * contradict. Throws the engine's `EditorialVersionError` for a stale or applied draft, a deletion not approved, a move without the Synopsis.
 */
export async function draftAdoption(item: SynopsisDraftItem, view: AdoptionView, options: { by: "author" | "director"; now: Date; language: string; approveDelete?: boolean; rationale?: string; keepVersion?: boolean }): Promise<DraftAdoption> {
  const keepVersion = options.keepVersion !== false;
  const used = await adoptDraftChanges(item.candidate, item.active, {
    by: options.by,
    now: options.now,
    language: options.language,
    files: keepVersion ? view.files.map(({ path, content }) => ({ path, content })) : [],
    outline: view.outline,
    ...(view.items ? { candidates: view.items.map((entry) => entry.candidate) } : {}),
    ...(options.approveDelete ? { approveDelete: true } : {}),
    ...(options.by === "director" ? { authorDelegated: true } : {}),
    ...(options.rationale ? { rationale: options.rationale } : {}),
  });
  return { changes: used.changes, warnings: keepVersion ? used.warnings : [], locks: locksOf(used.changes, view.files, view.decisions.value) };
}

/** What the locks of a draft are, computed from the changes using it would make (none when it cannot be used). */
async function draftLocks(item: SynopsisDraftItem, view: Pick<SynopsisDraftsView, "files" | "outline" | "decisions">, language: string): Promise<DecisionConflict[]> {
  try {
    return (await draftAdoption(item, view, { by: "author", now: new Date(), language, approveDelete: true, keepVersion: false })).locks;
  } catch {
    return [];
  }
}

/** A version the author writes from the two (or from either): what it says and why. */
export interface CombinedVersion extends VersionView {
  note: string;
}

function targetFor(target: SynopsisCandidateTarget, exists: boolean): SynopsisCandidateTarget {
  if (target.kind === "book") return { kind: "book" };
  return { kind: exists ? "entry" : "new-entry", ...(target.number ? { number: target.number } : {}), ...(target.uid ? { uid: target.uid } : {}) };
}

/** «Edit / combine»: a third candidate on the active entry as it is now, proposed — never applied before it is chosen. */
export function combinedChange(item: SynopsisDraftItem, version: CombinedVersion, now: Date): BookFileChange {
  const exists = Boolean(item.active);
  return writeSynopsisCandidate({
    target: targetFor(item.candidate.target, exists),
    op: exists ? "update" : "create",
    active: item.active ? { ...(item.active.hash ? { hash: item.active.hash } : {}), contentDigest: item.active.contentDigest } : null,
    origin: exists ? "merge" : "author",
    now,
    title: version.title,
    body: version.body,
    ...(version.ghostwriter?.trim() ? { ghostwriter: version.ghostwriter.trim() } : {}),
    ...(version.design && Object.keys(version.design).length ? { design: version.design } : {}),
    note: version.note,
  });
}

/** A candidate replaced by a newer one: its status says so, with the event in its history. */
export function supersededChange(candidate: SynopsisCandidate, now: Date): BookFileChange {
  const { path, hash, ...rest } = candidate;
  return { path, content: serializeSynopsisCandidate({ ...rest, status: "superseded", history: [...rest.history, { at: now.toISOString(), from: candidate.status, to: "superseded", by: "author" }] }), expectedHash: hash };
}

/**
 * «Compare again» for a stale draft (or a merged one whose inputs changed): the same proposal made on the active entry as it is now (a new candidate to
 * choose), the stale one superseded. Its keys are kept; a merge's provenance is the one given (`provenance`: compared again with its inputs as they are now).
 */
export function compareAgainChanges(item: SynopsisDraftItem, now: Date, provenance?: VersionProvenance): BookFileChange[] {
  const candidate = item.candidate;
  const exists = Boolean(item.active);
  const op = candidate.op === "delete" || candidate.op === "move" ? candidate.op : exists ? "update" : "create";
  const fresh = writeSynopsisCandidate({
    target: targetFor(candidate.target, exists),
    op,
    ...(candidate.to ? { to: candidate.to } : {}),
    active: item.active ? { ...(item.active.hash ? { hash: item.active.hash } : {}), contentDigest: item.active.contentDigest } : null,
    ...(candidate.run ? { run: candidate.run } : {}),
    ...(candidate.round ? { round: candidate.round } : {}),
    origin: candidate.origin,
    now,
    title: candidate.title,
    body: candidate.body,
    ...(candidate.ghostwriter ? { ghostwriter: candidate.ghostwriter } : {}),
    ...(candidate.design ? { design: candidate.design } : {}),
    note: candidate.note,
    decisions: candidate.decisions,
    ...(candidate.extra || provenance ? { extra: { ...(candidate.extra ?? {}), ...(provenance ? { version_op: JSON.parse(JSON.stringify(provenance)) as Record<string, unknown> } : {}) } } : {}),
  });
  return [fresh, supersededChange(candidate, now)];
}

// ─── Reading ────────────────────────────────────────────────────────────────

/** The drafts by chapter (the description of the book first), the newest first in each. */
export function groupDrafts(items: readonly SynopsisDraftItem[]): SynopsisDraftGroup[] {
  const byGroup = new Map<string, SynopsisDraftItem[]>();
  for (const item of items) byGroup.set(item.group, [...(byGroup.get(item.group) ?? []), item]);
  return [...byGroup].map(([key, list]): SynopsisDraftGroup => {
    const sorted = [...list].sort((left, right) => right.candidate.created_at.localeCompare(left.candidate.created_at) || right.candidate.id.localeCompare(left.candidate.id));
    const named = sorted.find((item) => item.active?.title) ?? sorted[0];
    const title = named.active?.title || named.candidate.title;
    return key === "book" ? { key, kind: "book", title, items: sorted } : { key, kind: "chapter", number: Number(key), title, items: sorted };
  }).sort((left, right) => (left.kind === "book" ? -1 : right.kind === "book" ? 1 : (left.number ?? 0) - (right.number ?? 0)));
}

/** What changed since a merged draft was made (its parents, the profiles, the instructions), as the host computes it from the book. */
export type InputsChanged = (candidate: SynopsisCandidate, provenance: VersionProvenance) => Promise<string[]>;

/** Where a draft stands and what it offers, from the candidate and the Synopsis as it is. */
export async function draftItem(candidate: SynopsisCandidate, view: Pick<SynopsisDraftsView, "files" | "outline" | "decisions">, language: string, inputsChanged?: InputsChanged): Promise<SynopsisDraftItem> {
  const active = activeEntryOf(candidate, view.outline);
  const state = synopsisCandidateState(candidate, active);
  const input = { state, choice: candidate.choice ?? null, origin: candidate.origin };
  const base = { candidate, active };
  const item: SynopsisDraftItem = {
    ...base,
    state,
    shown: candidate.status === "superseded" ? "superseded" : isPreviousVersion(candidate) && state === "pending" ? "previous_version" : choiceItemState(input),
    actions: choiceActions(input),
    locks: [],
    group: groupKeyOf(candidate),
    texts: { current: versionText(activeVersion(base)), draft: versionText(draftVersion(base)) },
    provenance: readVersionProvenance(candidate.extra?.version_op),
    inputsChanged: [],
  };
  if ((state === "pending" || state === "kept_current") && view.decisions.readable) item.locks = await draftLocks(item, view, language);
  // A merged draft still to choose is used only while what it was made from says what it said.
  if (inputsChanged && item.provenance?.origin === "merge" && (state === "pending" || state === "kept_current")) item.inputsChanged = await inputsChanged(candidate, item.provenance);
  return item;
}

/** The drafts of the Synopsis, the Synopsis and the Bible as they are now, and what the Director is told of the book. */
export async function loadSynopsisDrafts(source: OutlineSource, language: string, options: { inputsChanged?: InputsChanged } = {}): Promise<SynopsisDraftsView> {
  if (!source.readFolder) throw new Error("This copy of the book cannot list its folders: the drafts of the Synopsis cannot be read here.");
  const [candidateFiles, outlineFiles, bibleFiles] = await Promise.all([source.readFolder(`${SYNOPSIS_CANDIDATES_DIRECTORY}/`), source.files(), source.readFolder("bible/")]);
  const { candidates, problems } = listSynopsisCandidates(candidateFiles);
  const outline = await parseOutline(outlineFiles);
  const files = [...outlineFiles, ...bibleFiles];
  const text = (path: string) => files.find((file) => file.path === path)?.content ?? null;
  const reading = readBibleDecisions(text(BIBLE_DECISIONS_FILE));
  const decisions = { readable: reading.problems.length === 0, value: reading.value };
  const context = { files, outline, decisions };
  const items: SynopsisDraftItem[] = [];
  for (const candidate of candidates) items.push(await draftItem(candidate, context, language, options.inputsChanged));
  return { items, groups: groupDrafts(items), problems, outline, files, decisions, ...constitutionOf(text, language) };
}
