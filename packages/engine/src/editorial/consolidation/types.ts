/**
 * Consolidation per level and per unit (mandate 2 §2, §5.2; decision D15). A book is worked in three environments, each with its units: Design
 * (the description of the book and every entry of the Synopsis), Scripting (the Script of every chapter and scene) and Writing (the prose of every
 * chapter and scene). A unit is CONSOLIDATED when the author (or an agent the author delegated, within the policy) approved its current version: what
 * comes after it (the Script of a consolidated design, the prose of a consolidated Script) builds on it. Consolidating a Synopsis entry approves the
 * design only: never its Script, never its prose.
 *
 * Only two states are stored, in `editorial/consolidation/<level>.yml` (one file per environment, outside the files of the units, so that recording a
 * consolidation never changes an entry, a Script or a chapter and never makes a proposal of them stale): `consolidated` and `reopened`, each with the
 * fingerprint of the version it is about, the fingerprints of what it depended on (its upstream units) and the baseline (a copy of the version that
 * was consolidated, kept when the unit is reopened). Every other state (to design, in design, in review, awaiting a decision) is derived from what the
 * book has (`unitConsolidationState`). Consolidation is separate from the freeze of a chapter and from the locks of the Bible: reopening a unit never
 * touches either, never deletes a Script, a draft or the prose, and only marks what depends on it as possibly stale.
 */

/** The environments, in the order of the ordinary flow: Synopsis → Script → prose. */
export const CONSOLIDATION_LEVELS = ["design", "scripting", "writing"] as const;
export type ConsolidationLevel = (typeof CONSOLIDATION_LEVELS)[number];

/** The states a record stores. */
export const CONSOLIDATION_STATUSES = ["consolidated", "reopened"] as const;
export type ConsolidationStatus = (typeof CONSOLIDATION_STATUSES)[number];

/** Who consolidated or reopened: the author, or an agent acting within the author's policy (the Director of a run, the autopilot, the Copilot, an MCP client). */
export const CONSOLIDATION_ACTORS = ["author", "director", "autopilot", "copilot", "mcp"] as const;
export type ConsolidationActor = (typeof CONSOLIDATION_ACTORS)[number];

/** The folder of the records and of the baselines. */
export const CONSOLIDATION_DIRECTORY = "editorial/consolidation";
/** The baselines of the consolidated versions, one file per unit: `editorial/consolidation/baselines/<level>/<unit>.md`. */
export const CONSOLIDATION_BASELINES_DIRECTORY = `${CONSOLIDATION_DIRECTORY}/baselines`;
/** The events a record keeps (the oldest are dropped): the readable history of the unit, the file stays small. */
export const CONSOLIDATION_HISTORY_MAX = 20;
/** The characters of a note and of a label. */
export const CONSOLIDATION_NOTE_MAX_CHARS = 1000;
export const CONSOLIDATION_LABEL_MAX_CHARS = 200;

/** An upstream unit a version was made from, with the fingerprint it had: when that fingerprint changes, the version is possibly stale. */
export interface ConsolidationDependency {
  level: ConsolidationLevel;
  ref: string;
  fingerprint: string;
}

/** The copy of the consolidated version: a file of the book, and the fingerprint of what it holds. */
export interface ConsolidationBaseline {
  path: string;
  fingerprint: string;
}

/** One step of the history of a unit. */
export interface ConsolidationEvent {
  status: ConsolidationStatus;
  at: string;
  by: ConsolidationActor;
  /** How: `manual` (one unit), `batch` (a selection), `run:<id>` (an editorial run), `planning-gate`, `promotion`, `copilot`, `mcp`. */
  via?: string;
  /** The fingerprint the event is about (a consolidation). */
  fingerprint?: string;
  note?: string;
}

export interface ConsolidationRecord {
  /** The unit: `outline:book` (the description), `chapter:<uid>` or, for a unit written before uids existed, `chapter:<number>`; `scene:<uid>` or `scene:<chapter-slug>#<scene-slug>`. */
  ref: string;
  status: ConsolidationStatus;
  /** The fingerprint of the version that was consolidated last (a reopened unit keeps it: it is its baseline's). */
  fingerprint: string;
  /** What the consolidated version was made from, with the fingerprints it had then. */
  dependencies: ConsolidationDependency[];
  /** The copy of the version consolidated last. */
  baseline?: ConsolidationBaseline;
  /** How a person names the unit when it was recorded («Chapter 3 — The wreck»): what a reader of the file sees, never an identity. */
  label?: string;
  /** The chapter number when it was recorded: informative only (a number changes with the Synopsis, the ref does not). */
  number?: number;
  /** The last transition. */
  at: string;
  by: ConsolidationActor;
  via: string;
  note?: string;
  /** Incremented by every transition: a host compares it to tell a record that changed since it was read. */
  revision: number;
  /** The transitions, oldest first, at most `CONSOLIDATION_HISTORY_MAX`. */
  history: ConsolidationEvent[];
  /** Keys the format does not manage: kept and written back as they were. */
  extra?: Record<string, unknown>;
}

export interface ConsolidationLedger {
  version: 1;
  level: ConsolidationLevel;
  records: ConsolidationRecord[];
  /** Keys of the file the format does not manage: kept. */
  extra?: Record<string, unknown>;
}

/**
 * A unit as the book has it now: what a consolidation records. The environments build their units (`designUnits` here; the Scripting and the
 * Writing environments build theirs from the Scripts and the prose) with the CURRENT fingerprints of their upstream units in `dependencies`: comparing
 * them with the ones a record kept says whether the record is stale.
 */
export interface ConsolidationUnit {
  level: ConsolidationLevel;
  ref: string;
  label: string;
  /** The fingerprint of the version the unit has now; `null` when it has none (nothing written, or a file that cannot be read). */
  fingerprint: string | null;
  /** Nothing in it yet: it is still to design, to script, to write. */
  empty: boolean;
  /** Its file cannot be read (its frontmatter): it is never consolidated until it is corrected. */
  unreadable?: boolean;
  /** The file whose text is the baseline of a consolidation (`outline/chapters/003.md`). */
  path?: string;
  /** The text of the baseline, when it is not one file (a chapter made of scenes): it takes the place of `path`. */
  baselineContent?: string;
  /** The upstream units, with their current fingerprints. */
  dependencies: ConsolidationDependency[];
  /** The chapter of the unit now, when it is about one. */
  chapter?: number;
}

/**
 * The phase of a unit (§5.2), in the words of its environment: to design / to script / to write (`todo`), in design / scripting / writing
 * (`working`), in review (`review`), awaiting a decision (`decision`), `consolidated`, `reopened`. Only the last two are stored.
 */
export const UNIT_PHASES = ["todo", "working", "review", "decision", "consolidated", "reopened"] as const;
export type UnitPhase = (typeof UNIT_PHASES)[number];

/** What the host knows of the work on a unit that the files of the book do not say: a run reviewing it, a proposal waiting for the author's choice. */
export interface UnitActivity {
  /** An editorial run (or a review campaign) is reviewing or reworking it. */
  review?: boolean;
  /** A proposal of it waits for the author's decision (a draft of the Synopsis, a Script or prose candidate). */
  decision?: boolean;
}

/** What is shown beside the phase, never merged into it. */
export interface UnitConsolidationFlags {
  /** Consolidated, and its version changed since (by hand or by a tool): reconsolidate it, or restore the baseline. */
  modified: boolean;
  /** The upstream units whose fingerprint is not the one the consolidated version was made from: the version is possibly stale. */
  stale: ConsolidationDependency[];
  /** The upstream units that are reopened now. */
  upstreamReopened: string[];
  /** The unit was reopened (also while a proposal of it waits). */
  reopened: boolean;
  /** A proposal waits (also on a consolidated unit, whose active version stays the approved one). */
  proposal: boolean;
  /** A consolidated version is kept as the baseline. */
  baseline: boolean;
}

export interface UnitConsolidationState {
  level: ConsolidationLevel;
  ref: string;
  phase: UnitPhase;
  record?: ConsolidationRecord;
  flags: UnitConsolidationFlags;
}

/**
 * Why a unit of a selection was left as it was (said for each unit of a batch): `empty` (nothing to consolidate yet), `unreadable` (its file cannot
 * be read), `missing` (its file is gone), `changed` (it changed since it was listed: look at it again), `already` (consolidated as it is, or reopened
 * already), `not-consolidated` (there is nothing to reopen), `held` (the host holds it: a run works on it, a proposal of it waits), `upstream` (what it
 * depends on is not consolidated, and the caller asked for it to be).
 */
export const CONSOLIDATION_SKIP_REASONS = ["empty", "unreadable", "missing", "changed", "already", "not-consolidated", "held", "upstream"] as const;
export type ConsolidationSkipReason = (typeof CONSOLIDATION_SKIP_REASONS)[number];

export interface ConsolidationOutcome {
  ref: string;
  label?: string;
  outcome: "consolidated" | "reconsolidated" | "reopened" | "skipped";
  reason?: ConsolidationSkipReason;
  /** A line in English that says more (the host words the reason in its own language). */
  detail?: string;
}

export interface ConsolidationResult {
  outcomes: ConsolidationOutcome[];
  /** Whether a commit was made. */
  committed: boolean;
  /** The ledger after the operation. */
  ledger: ConsolidationLedger;
}

export type ConsolidationErrorCode = "unreadable_ledger" | "invalid_input";

/** A consolidation that cannot be done at all: the ledger cannot be read (it is never overwritten), or the request is not one. */
export class ConsolidationError extends Error {
  constructor(readonly code: ConsolidationErrorCode, message: string) {
    super(message);
    this.name = "ConsolidationError";
  }
}

export function isConsolidationLevel(value: unknown): value is ConsolidationLevel {
  return typeof value === "string" && (CONSOLIDATION_LEVELS as readonly string[]).includes(value);
}
