import { readOutlineBook, readOutlineChapter } from "../../book/outline.js";
import { OUTLINE_BOOK_FILE, parseOutlineChapterPath } from "../../book/paths.js";
import type { BookFileChange, BookStore } from "../../book/store.js";
import { consolidationBaselinePath, consolidationLedgerPath, loadConsolidationLedger, serializeConsolidationLedger, withConsolidationEvent } from "./ledger.js";
import { DESIGN_BOOK_REF, designUnitRef, isEmptyEntry } from "./units.js";
import {
  CONSOLIDATION_LABEL_MAX_CHARS,
  CONSOLIDATION_NOTE_MAX_CHARS,
  ConsolidationError,
  isConsolidationLevel,
  type ConsolidationActor,
  type ConsolidationDependency,
  type ConsolidationLedger,
  type ConsolidationLevel,
  type ConsolidationOutcome,
  type ConsolidationRecord,
  type ConsolidationResult,
  type ConsolidationSkipReason,
  type ConsolidationUnit,
} from "./types.js";

/**
 * The transitions of consolidation, each ONE commit of the store: the ledger of the environment (and, for a consolidation, the baselines of the units
 * that changed), every file expected as it was read, so that a change made meanwhile is never overwritten (`BookConflictError`). Nothing else of
 * the book is written: not the units (a pending proposal of them stays valid), not the freeze of a chapter, not the locks, not the Scripts, the
 * drafts or the prose. A batch says what happened to each unit, and why a unit was left as it was.
 */

const VIA = /^[\p{L}\p{N}][\p{L}\p{N}._:#-]{0,119}$/u;

interface TransitionInput {
  level: ConsolidationLevel;
  /** Who does it (the author by default). */
  by?: ConsolidationActor;
  /** How (`manual` for one unit, `batch` for a selection by default; `run:<id>`, `copilot`, `mcp`, `planning-gate`…). */
  via?: string;
  note?: string;
  now: Date | string;
  /** The message of the commit (default: one that says what was done). */
  message?: string;
}

export interface ConsolidateUnitsInput extends TransitionInput {
  /** The units to consolidate, as they were read now (`designUnits` and the units of the other environments). */
  units: readonly ConsolidationUnit[];
  /** The units the host holds (a run works on it, a proposal of it waits), with the reason said to the author: they are skipped (`held`). */
  held?: ReadonlyMap<string, string>;
  /** Consolidate only the units whose upstream units are consolidated, in the ledgers given here (`upstream`): the others are skipped. */
  requireUpstream?: Partial<Record<ConsolidationLevel, ConsolidationLedger>>;
  /** How each unit was consolidated, when it is not `via` (by ref): the run of the Director that applied it (`run:<id>`). */
  vias?: ReadonlyMap<string, string>;
}

export interface ReopenUnitsInput extends TransitionInput {
  refs: readonly string[];
}

function moment(now: Date | string): string {
  const time = now instanceof Date ? now.getTime() : Date.parse(now);
  if (!Number.isFinite(time)) throw new ConsolidationError("invalid_input", "The time of the transition is not a time.");
  return new Date(time).toISOString();
}

function clipped(value: string | undefined, max: number): string | undefined {
  const text = value?.replace(/\s+/g, " ").trim();
  if (!text) return undefined;
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

function checkInput(input: TransitionInput & { vias?: ReadonlyMap<string, string> }): void {
  if (!isConsolidationLevel(input.level)) throw new ConsolidationError("invalid_input", `${String(input.level)} is not an environment: design, scripting or writing.`);
  for (const via of [input.via, ...(input.vias?.values() ?? [])]) {
    if (via !== undefined && !VIA.test(via)) throw new ConsolidationError("invalid_input", `${via.slice(0, 60)} is not a way of consolidating (manual, batch, run:<id>, copilot, mcp…).`);
  }
}

async function readable(store: Pick<BookStore, "read">, level: ConsolidationLevel) {
  const loaded = await loadConsolidationLedger(store, level);
  if (loaded.unreadable) {
    throw new ConsolidationError("unreadable_ledger", `${loaded.path} cannot be read (${loaded.problems.join("; ")}): nothing was changed, so that the file is never written over. Correct it, or move it aside, first.`);
  }
  return loaded;
}

const sameDependencies = (left: readonly ConsolidationDependency[], right: readonly ConsolidationDependency[]): boolean =>
  left.length === right.length && left.every((dependency) => right.some((other) => other.level === dependency.level && other.ref === dependency.ref && other.fingerprint === dependency.fingerprint));

/**
 * The fingerprint a Design unit has in the text that will be its baseline: the entry may have changed since the units were listed (in another tab,
 * by the autopilot), and a consolidation records only what the author saw.
 */
async function designFingerprintOf(unit: ConsolidationUnit, content: string): Promise<{ fingerprint: string | null; empty: boolean; ref: string } | null> {
  if (unit.ref === DESIGN_BOOK_REF || unit.path === OUTLINE_BOOK_FILE) {
    const { book } = await readOutlineBook(content);
    const empty = !book.title.trim() && !book.body.trim();
    return { fingerprint: book.unreadable || empty ? null : book.contentDigest, empty, ref: DESIGN_BOOK_REF };
  }
  const number = unit.path ? parseOutlineChapterPath(unit.path)?.number : undefined;
  if (number === undefined || !unit.path) return null;
  const { entry } = await readOutlineChapter(unit.path, number, content);
  const empty = isEmptyEntry(entry);
  return { fingerprint: entry.unreadable || empty ? null : entry.contentDigest, empty, ref: designUnitRef(entry) };
}

function upstreamMissing(unit: ConsolidationUnit, upstream: Partial<Record<ConsolidationLevel, ConsolidationLedger>>): ConsolidationDependency[] {
  return unit.dependencies.filter((dependency) => {
    const ledger = upstream[dependency.level];
    const record = ledger?.records.find((entry) => entry.ref === dependency.ref);
    return !record || record.status !== "consolidated" || record.fingerprint !== dependency.fingerprint;
  });
}

async function commitLedger(store: Pick<BookStore, "commit">, level: ConsolidationLevel, ledger: ConsolidationLedger, hash: string | null, extra: BookFileChange[], message: string): Promise<void> {
  await store.commit([...extra, { path: consolidationLedgerPath(level), content: serializeConsolidationLedger(ledger), expectedHash: hash }], message);
}

/**
 * Consolidates the units given (§5.2 «consolidate», «reconsolidate»): for each, the record (`consolidated`, the fingerprint it has now, its
 * dependencies with their fingerprints) and its baseline (the text of its file, or `baselineContent`), all in one commit. A unit with nothing in it,
 * one that cannot be read, one the host holds, one consolidated already as it is, one that changed since it was listed (Design) and, when the caller
 * asks for it, one whose upstream units are not consolidated, are left as they are, each with its reason. An unreadable ledger is a refusal
 * (`ConsolidationError` `unreadable_ledger`): nothing is written.
 */
export async function consolidateUnits(store: Pick<BookStore, "read" | "commit">, input: ConsolidateUnitsInput): Promise<ConsolidationResult> {
  checkInput(input);
  const { level } = input;
  const loaded = await readable(store, level);
  const at = moment(input.now);
  const by = input.by ?? "author";
  const via = input.via ?? (input.units.length > 1 ? "batch" : "manual");
  const note = clipped(input.note, CONSOLIDATION_NOTE_MAX_CHARS);
  const records = new Map(loaded.ledger.records.map((record) => [record.ref, record]));
  const outcomes: ConsolidationOutcome[] = [];
  const baselines: BookFileChange[] = [];
  const seen = new Set<string>();
  const skip = (unit: ConsolidationUnit, reason: ConsolidationSkipReason, detail?: string) => outcomes.push({ ref: unit.ref, label: unit.label, outcome: "skipped", reason, ...(detail ? { detail } : {}) });
  for (const unit of input.units) {
    if (unit.level !== level) throw new ConsolidationError("invalid_input", `${unit.ref} is a unit of ${unit.level}, not of ${level}.`);
    if (seen.has(unit.ref)) continue;
    seen.add(unit.ref);
    const held = input.held?.get(unit.ref);
    if (held !== undefined) {
      skip(unit, "held", held || undefined);
      continue;
    }
    if (unit.unreadable) {
      skip(unit, "unreadable", unit.path ? `${unit.path} cannot be read: correct it first.` : undefined);
      continue;
    }
    if (unit.empty || !unit.fingerprint) {
      skip(unit, "empty");
      continue;
    }
    let content = unit.baselineContent;
    if (content === undefined && unit.path) {
      const file = await store.read(unit.path);
      if (!file) {
        skip(unit, "missing", `${unit.path} is not in the book any more.`);
        continue;
      }
      content = file.content;
      if (level === "design") {
        const current = await designFingerprintOf(unit, content);
        if (current && (current.fingerprint !== unit.fingerprint || current.ref !== unit.ref)) {
          skip(unit, "changed", `${unit.path} changed since it was read: look at it again before consolidating it.`);
          continue;
        }
      }
    }
    const record = records.get(unit.ref);
    if (record?.status === "consolidated" && record.fingerprint === unit.fingerprint && sameDependencies(record.dependencies, unit.dependencies)) {
      skip(unit, "already");
      continue;
    }
    if (input.requireUpstream) {
      const missing = upstreamMissing(unit, input.requireUpstream);
      if (missing.length) {
        skip(unit, "upstream", `Not consolidated upstream: ${missing.map((dependency) => `${dependency.level} ${dependency.ref}`).join(", ")}.`);
        continue;
      }
    }
    let baseline = record?.baseline;
    if (content !== undefined) {
      const path = consolidationBaselinePath(level, unit.ref);
      const existing = await store.read(path);
      if (existing?.content !== content) baselines.push({ path, content, expectedHash: existing?.hash ?? null });
      baseline = { path, fingerprint: unit.fingerprint };
    }
    const label = clipped(unit.label, CONSOLIDATION_LABEL_MAX_CHARS);
    const how = input.vias?.get(unit.ref) ?? via;
    // The note of a transition is its own: the note of an earlier one is in the history.
    const { note: _earlier, ...kept } = record ?? ({} as Partial<ConsolidationRecord>);
    const next: ConsolidationRecord = withConsolidationEvent({
      ...kept,
      ref: unit.ref,
      status: "consolidated",
      fingerprint: unit.fingerprint,
      dependencies: unit.dependencies.map((dependency) => ({ level: dependency.level, ref: dependency.ref, fingerprint: dependency.fingerprint })),
      ...(baseline ? { baseline } : {}),
      ...(label ? { label } : {}),
      ...(unit.chapter !== undefined ? { number: unit.chapter } : {}),
      at,
      by,
      via: how,
      ...(note ? { note } : {}),
    }, { status: "consolidated", at, by, via: how, fingerprint: unit.fingerprint, ...(note ? { note } : {}) });
    records.set(unit.ref, next);
    outcomes.push({ ref: unit.ref, label: unit.label, outcome: record ? "reconsolidated" : "consolidated" });
  }
  const ledger: ConsolidationLedger = { ...loaded.ledger, records: orderedRecords(loaded.ledger.records, records) };
  const done = outcomes.filter((outcome) => outcome.outcome !== "skipped").length;
  if (!done) return { outcomes, committed: false, ledger: loaded.ledger };
  await commitLedger(store, level, ledger, loaded.hash, baselines, input.message ?? `Consolidate ${done} ${level} unit${done === 1 ? "" : "s"}`);
  return { outcomes, committed: true, ledger };
}

/** The records in the order the file had them, the new ones after. */
function orderedRecords(before: readonly ConsolidationRecord[], now: ReadonlyMap<string, ConsolidationRecord>): ConsolidationRecord[] {
  const known = new Set(before.map((record) => record.ref));
  return [...before.map((record) => now.get(record.ref) ?? record), ...[...now.values()].filter((record) => !known.has(record.ref))];
}

/**
 * Reopens consolidated units (§5.2 «reopen / unconsolidate»): each record becomes `reopened`, with its fingerprint and its baseline kept (the last
 * consolidated version stays the baseline). Only the ledger is written: the unit, its freeze, the locks, its Script, its drafts and its prose stay as
 * they are; what depends on it is then said to have its upstream reopened (`unitConsolidationState`), never regenerated. A unit that was never
 * consolidated, or is reopened already, is left as it is with its reason.
 */
export async function reopenUnits(store: Pick<BookStore, "read" | "commit">, input: ReopenUnitsInput): Promise<ConsolidationResult> {
  checkInput(input);
  const { level } = input;
  const loaded = await readable(store, level);
  const at = moment(input.now);
  const by = input.by ?? "author";
  const via = input.via ?? (input.refs.length > 1 ? "batch" : "manual");
  const note = clipped(input.note, CONSOLIDATION_NOTE_MAX_CHARS);
  const records = new Map(loaded.ledger.records.map((record) => [record.ref, record]));
  const outcomes: ConsolidationOutcome[] = [];
  for (const ref of new Set(input.refs)) {
    const record = records.get(ref);
    if (!record) {
      outcomes.push({ ref, outcome: "skipped", reason: "not-consolidated" });
      continue;
    }
    if (record.status === "reopened") {
      outcomes.push({ ref, ...(record.label ? { label: record.label } : {}), outcome: "skipped", reason: "already" });
      continue;
    }
    const { note: _earlier, ...kept } = record;
    const next = withConsolidationEvent({ ...kept, status: "reopened", at, by, via, ...(note ? { note } : {}) }, { status: "reopened", at, by, via, ...(note ? { note } : {}) });
    records.set(ref, next);
    outcomes.push({ ref, ...(record.label ? { label: record.label } : {}), outcome: "reopened" });
  }
  const done = outcomes.filter((outcome) => outcome.outcome === "reopened").length;
  if (!done) return { outcomes, committed: false, ledger: loaded.ledger };
  const ledger: ConsolidationLedger = { ...loaded.ledger, records: orderedRecords(loaded.ledger.records, records) };
  await commitLedger(store, level, ledger, loaded.hash, [], input.message ?? `Reopen ${done} ${level} unit${done === 1 ? "" : "s"}`);
  return { outcomes, committed: true, ledger };
}
