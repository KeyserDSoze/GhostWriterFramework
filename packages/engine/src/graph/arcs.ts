import { FrontmatterError } from "../markdown/frontmatter.js";
import { newUid, type RefKind } from "../refs/refs.js";
import {
  NARRATIVE_DESIGN_STATUSES,
  NARRATIVE_ITEMS_MAX,
  NARRATIVE_LIST_MAX,
  NARRATIVE_POINTS_MAX,
  NARRATIVE_PROSE_STATUSES,
  type NarrativeDesignStatus,
  type NarrativeEvidence,
  type NarrativeProseStatus,
} from "./model.js";
import { FieldReader, evidenceMapping, isMapping, readEvidence, readListFile, renderBibleFile, scalarText, withExtra, type RawMapping } from "./shared.js";

/**
 * The arcs of a book (`bible/arcs.md`): how a character, a subplot, a relationship or a theme changes, stage by stage, on the chapters and scenes where it
 * changes. No formula is imposed: an arc says what it starts from, what is wanted and needed, its conflicts, its stages and where it is planned to end, and
 * its shape only when the author gives one. An arc of a saga (`scope: saga`) may say where it stands at the end of each book (`per_book`).
 */

export const NARRATIVE_ARCS_FILE = "bible/arcs.md";

/** Whose change an arc follows: a character's, a subplot's, a relationship's or a theme's. */
export type NarrativeArcKind = "character" | "subplot" | "relationship" | "theme";
/** Whether an arc spans this book or the whole saga. */
export type NarrativeArcScope = "book" | "saga";
/** The shape of an arc, only when the author gives one: no formula is imposed. */
export type NarrativeArcShape = "positive" | "negative" | "tragic" | "ambiguous" | "flat" | "incomplete";
/** What a stage of an arc is: a step forward or back, a transformation, a test, a reveal. */
export type ArcStageKind = "progress" | "regression" | "transformation" | "test" | "reveal";

export const NARRATIVE_ARC_KINDS: readonly NarrativeArcKind[] = Object.freeze(["character", "subplot", "relationship", "theme"]);
export const NARRATIVE_ARC_SCOPES: readonly NarrativeArcScope[] = Object.freeze(["book", "saga"]);
export const NARRATIVE_ARC_SHAPES: readonly NarrativeArcShape[] = Object.freeze(["positive", "negative", "tragic", "ambiguous", "flat", "incomplete"]);
export const ARC_STAGE_KINDS: readonly ArcStageKind[] = Object.freeze(["progress", "regression", "transformation", "test", "reveal"]);

/** A stage of an arc: where the subject stands at a chapter or a scene, and what changes there. */
export interface NarrativeArcStage {
  /** A stable id (`newUid("point")`): the stage is a point of the arc. */
  id: string;
  /** Where it happens: a chapter or a scene, of this book or of another book of the saga. */
  target: string;
  kind: ArcStageKind;
  /** Where the subject stands at this stage. */
  state: string;
  /** What changes here. */
  change: string;
  designStatus: NarrativeDesignStatus;
  proseStatus: NarrativeProseStatus;
  evidence?: NarrativeEvidence;
  extra?: Record<string, unknown>;
}

/** Where a saga arc stands at the end of one of its books. */
export interface NarrativeArcBookState {
  book: string;
  state: string;
  extra?: Record<string, unknown>;
}

/** An arc of `bible/arcs.md`. */
export interface NarrativeArc {
  /** A stable id (`arc-…`, `newUid("arc")`). */
  id: string;
  title: string;
  kind: NarrativeArcKind;
  /** Whose arc it is: characters, factions, places, a theme. */
  subjectRefs: string[];
  scope: NarrativeArcScope;
  initialState: string;
  desire: string;
  need: string;
  motivation: string;
  innerConflict: string;
  outerConflict: string;
  stages: NarrativeArcStage[];
  finalStatePlanned: string;
  /** Only when the author gives one. */
  shape?: NarrativeArcShape;
  perBook: NarrativeArcBookState[];
  relatedThreads: string[];
  extra?: Record<string, unknown>;
}

/** The arcs of the file, with its free notes. */
export interface NarrativeArcs {
  arcs: NarrativeArc[];
  notes: string;
}

const ARC_KEYS: ReadonlySet<string> = new Set([
  "id", "title", "kind", "subject_refs", "scope", "initial_state", "desire", "need", "motivation", "inner_conflict", "outer_conflict", "stages", "final_state_planned",
  "shape", "per_book", "related_threads",
]);
const STAGE_KEYS: ReadonlySet<string> = new Set(["id", "target", "kind", "state", "change", "design_status", "prose_status", "evidence"]);
const TARGET_KINDS: readonly RefKind[] = ["chapter", "scene", "book"];

function readStage(raw: unknown, arcId: string, index: number, problems: string[]): NarrativeArcStage | null {
  const place = `the stage ${index + 1} of the arc ${arcId}`;
  if (!isMapping(raw)) {
    problems.push(`${place} is not a mapping of fields: it is not read`);
    return null;
  }
  const id = scalarText(raw.id);
  if (!id) {
    problems.push(`${place} has no id: it is not read`);
    return null;
  }
  const reader = new FieldReader(raw, `the stage ${id} of the arc ${arcId}`, problems);
  const target = reader.ref("target", { required: true, kinds: TARGET_KINDS, allowNumber: true });
  const kind = reader.choice("kind", ARC_STAGE_KINDS, "progress");
  const state = reader.text("state");
  const change = reader.text("change");
  const designStatus = reader.choice("design_status", NARRATIVE_DESIGN_STATUSES, "approved");
  const proseStatus = reader.choice("prose_status", NARRATIVE_PROSE_STATUSES, "not_written");
  const evidence = readEvidence(raw.evidence, reader.where, problems);
  const extra = reader.extra(STAGE_KEYS);
  if (!target) return null;
  return { id, target, kind, state, change, designStatus, proseStatus, ...(evidence ? { evidence } : {}), ...(extra ? { extra } : {}) };
}

function readBookState(raw: unknown, reader: FieldReader): NarrativeArcBookState | null {
  if (!isMapping(raw)) {
    reader.say("an item of per_book is not a mapping of fields: it is not read");
    return null;
  }
  const inner = new FieldReader(raw, `${reader.where}, per_book`, reader.problems);
  const book = inner.ref("book", { required: true, kinds: ["book"] });
  const state = inner.text("state");
  const extra = inner.extra(new Set(["book", "state"]));
  return book ? { book, state, ...(extra ? { extra } : {}) } : null;
}

function readArc(raw: unknown, problems: string[]): NarrativeArc | null {
  if (!isMapping(raw)) {
    problems.push("an arc is not a mapping of fields: it is not read");
    return null;
  }
  const id = scalarText(raw.id);
  const title = scalarText(raw.title);
  if (!id || !title) {
    problems.push(id ? `the arc ${id} has no title: it is not read` : "an arc has no id: it is not read");
    return null;
  }
  const reader = new FieldReader(raw, `the arc ${id}`, problems);
  reader.text("title", true);
  const shape = reader.optionalChoice("shape", NARRATIVE_ARC_SHAPES);
  const arc: NarrativeArc = {
    id,
    title,
    kind: reader.choice("kind", NARRATIVE_ARC_KINDS, "character"),
    subjectRefs: reader.refs("subject_refs"),
    scope: reader.choice("scope", NARRATIVE_ARC_SCOPES, "book"),
    initialState: reader.text("initial_state"),
    desire: reader.text("desire"),
    need: reader.text("need"),
    motivation: reader.text("motivation"),
    innerConflict: reader.text("inner_conflict"),
    outerConflict: reader.text("outer_conflict"),
    stages: reader.list("stages", NARRATIVE_POINTS_MAX).map((stage, index) => readStage(stage, id, index, problems)).filter((stage): stage is NarrativeArcStage => stage !== null),
    finalStatePlanned: reader.text("final_state_planned"),
    ...(shape ? { shape } : {}),
    perBook: reader.list("per_book", NARRATIVE_LIST_MAX).map((item) => readBookState(item, reader)).filter((item): item is NarrativeArcBookState => item !== null),
    relatedThreads: reader.threadIds("related_threads"),
  };
  const extra = reader.extra(ARC_KEYS);
  return extra ? { ...arc, extra } : arc;
}

/** The arcs of `bible/arcs.md` (empty when the file has none), and what could not be read of it (in English). */
export function readNarrativeArcs(content: string | null | undefined): { value: NarrativeArcs; problems: string[] } {
  const { document, items, problems } = readListFile(content, "arcs");
  const arcs: NarrativeArc[] = [];
  const seen = new Set<string>();
  for (const item of items) {
    const arc = readArc(item, problems);
    if (!arc) continue;
    if (seen.has(arc.id)) {
      problems.push(`the arc ${arc.id} appears twice: the second is not read`);
      continue;
    }
    seen.add(arc.id);
    arcs.push(arc);
  }
  return { value: { arcs, notes: document.body }, problems };
}

/** The arcs as a constraint an agent may trust: a malformed item is a refusal, never a shorter list. */
export function requireNarrativeArcs(content: string | null | undefined, language?: string): NarrativeArcs {
  const reading = readNarrativeArcs(content);
  if (reading.problems.length) throw new FrontmatterError(NARRATIVE_ARCS_FILE, reading.problems.join("; "), undefined, language);
  return reading.value;
}

function stageMapping(stage: NarrativeArcStage): RawMapping {
  return withExtra({
    id: stage.id,
    target: stage.target,
    kind: stage.kind,
    state: stage.state || undefined,
    change: stage.change || undefined,
    design_status: stage.designStatus,
    prose_status: stage.proseStatus,
    evidence: stage.evidence ? evidenceMapping(stage.evidence) : undefined,
  }, stage.extra);
}

/** An arc as the file writes it. */
export function narrativeArcMapping(arc: NarrativeArc): RawMapping {
  return withExtra({
    id: arc.id,
    title: arc.title,
    kind: arc.kind,
    subject_refs: arc.subjectRefs?.length ? [...arc.subjectRefs] : undefined,
    scope: arc.scope,
    initial_state: arc.initialState || undefined,
    desire: arc.desire || undefined,
    need: arc.need || undefined,
    motivation: arc.motivation || undefined,
    inner_conflict: arc.innerConflict || undefined,
    outer_conflict: arc.outerConflict || undefined,
    stages: arc.stages?.length ? arc.stages.map(stageMapping) : undefined,
    final_state_planned: arc.finalStatePlanned || undefined,
    shape: arc.shape,
    per_book: arc.perBook?.length ? arc.perBook.map((item) => withExtra({ book: item.book, state: item.state || undefined }, item.extra)) : undefined,
    related_threads: arc.relatedThreads?.length ? [...arc.relatedThreads] : undefined,
  }, arc.extra);
}

/** `bible/arcs.md` with these arcs; the keys of `existing`, and of every arc and stage, that the format does not manage are kept. */
export function serializeNarrativeArcs(value: Pick<NarrativeArcs, "arcs"> & Partial<Pick<NarrativeArcs, "notes">>, existing?: string | null): string {
  requireNarrativeArcs(existing);
  const arcs = value.arcs ?? [];
  if (arcs.length > NARRATIVE_ITEMS_MAX) throw new RangeError(`${NARRATIVE_ARCS_FILE} takes at most ${NARRATIVE_ITEMS_MAX} arcs: ${arcs.length} were given.`);
  return renderBibleFile(NARRATIVE_ARCS_FILE, { id: "bible:arcs", title: "Arcs", tail: { arcs: arcs.length ? arcs.map(narrativeArcMapping) : undefined }, notes: value.notes }, existing);
}

/** What a new arc needs (`newNarrativeArc`): a title; everything else has a default. */
export interface NarrativeArcInput {
  id?: string;
  title: string;
  kind?: NarrativeArcKind;
  subjectRefs?: readonly string[];
  scope?: NarrativeArcScope;
  initialState?: string;
  desire?: string;
  need?: string;
  motivation?: string;
  innerConflict?: string;
  outerConflict?: string;
  stages?: readonly NarrativeArcStage[];
  finalStatePlanned?: string;
  shape?: NarrativeArcShape;
  perBook?: readonly NarrativeArcBookState[];
  relatedThreads?: readonly string[];
}

/** A new arc with a new stable uid and the defaults of the format (a character's arc, of this book). */
export function newNarrativeArc(input: NarrativeArcInput, makeId: () => string = () => newUid("arc")): NarrativeArc {
  return {
    id: input.id ?? makeId(),
    title: input.title.trim(),
    kind: input.kind ?? "character",
    subjectRefs: [...(input.subjectRefs ?? [])],
    scope: input.scope ?? "book",
    initialState: input.initialState ?? "",
    desire: input.desire ?? "",
    need: input.need ?? "",
    motivation: input.motivation ?? "",
    innerConflict: input.innerConflict ?? "",
    outerConflict: input.outerConflict ?? "",
    stages: [...(input.stages ?? [])],
    finalStatePlanned: input.finalStatePlanned ?? "",
    ...(input.shape ? { shape: input.shape } : {}),
    perBook: [...(input.perBook ?? [])],
    relatedThreads: [...(input.relatedThreads ?? [])],
  };
}

/** What a new stage needs (`newArcStage`): its target; everything else has a default. */
export interface ArcStageInput {
  id?: string;
  target: string;
  kind?: ArcStageKind;
  state?: string;
  change?: string;
  designStatus?: NarrativeDesignStatus;
  proseStatus?: NarrativeProseStatus;
}

/** A new stage with a new stable uid and the defaults of the format (progress, approved, not written). */
export function newArcStage(input: ArcStageInput, makeId: () => string = () => newUid("point")): NarrativeArcStage {
  return {
    id: input.id ?? makeId(),
    target: input.target,
    kind: input.kind ?? "progress",
    state: input.state ?? "",
    change: input.change ?? "",
    designStatus: input.designStatus ?? "approved",
    proseStatus: input.proseStatus ?? "not_written",
  };
}

/** What a reader would say of this arc as it would be written (an empty list: it is valid). */
export function narrativeArcProblems(arc: NarrativeArc): string[] {
  const problems: string[] = [];
  try {
    readArc(narrativeArcMapping(arc), problems);
  } catch {
    problems.push(`the arc ${String((arc as { id?: unknown })?.id ?? "")} is not an arc (its fields are missing or of the wrong kind)`);
  }
  return problems;
}
