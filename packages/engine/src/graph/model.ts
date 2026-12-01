import type { CanonKind } from "../book/paths.js";
import type { UidIndex } from "../refs/uids.js";
import type { NarrativeArcs } from "./arcs.js";
import type { CausalLink, NarrativeCausality } from "./causality.js";
import type { NarrativeContract, ScenePlanItem } from "./contracts.js";
import type { EmotionalCurve } from "./curve.js";
import type { NarrativeKnowledge, NarrativeProposition } from "./knowledge.js";
import type { NarrativeThreads } from "./threads.js";
import type { CharacterVoiceProfile, NarrativeGlossary } from "./voices.js";

/**
 * The Narrative Graph of a book (and of a saga): its threads and promises, its arcs, what causes what, who knows what and when, the contracts of its chapters
 * and scenes, the voices of its characters, its glossary and its planned emotional curve. The canonical files are the source of truth (`bible/threads.md`,
 * `bible/arcs.md`, `bible/knowledge.md`, `bible/causality.md`, `bible/glossary.md`, the design of the Synopsis entries, the ledgers of the secrets, the
 * timeline events, the frontmatter of the characters); the graph is derived from them, deterministic, and never saved.
 */

// ─── Limits ─────────────────────────────────────────────────────────────────

/** Items of one list of a file of the graph (threads, arcs, propositions, links, terms): what is beyond is not read, and said. */
export const NARRATIVE_ITEMS_MAX = 1000;
/** Points of a thread, stages of an arc, holders of a proposition, requirements of a contract, scenes of a plan. */
export const NARRATIVE_POINTS_MAX = 300;
/** Characters of one text of the graph's files: a longer text is read whole and said, so that a prompt never takes it as it is. */
export const NARRATIVE_TEXT_MAX_CHARS = 4000;
/** Items of a list of references or of lines inside an item. */
export const NARRATIVE_LIST_MAX = 60;
/** Nodes and edges a graph holds at most: what is beyond is not built, and said in `problems`. */
export const GRAPH_NODES_MAX = 50_000;
export const GRAPH_EDGES_MAX = 200_000;
/** The items of a page of a query, when the caller does not say, and the most a page ever has. */
export const GRAPH_PAGE_DEFAULT = 50;
export const GRAPH_PAGE_MAX = 500;
/** How far a traversal of the graph goes at most. */
export const GRAPH_DEPTH_MAX = 4;
/** Findings the checks say at most; the rest is counted. */
export const GRAPH_FINDINGS_MAX = 500;
/** Items an impact analysis lists at most; the rest is counted. */
export const GRAPH_IMPACT_MAX = 1000;

// ─── Design and prose ───────────────────────────────────────────────────────

/** Where a planned element stands in the design: proposed (by an agent, to confirm), approved, given up, or made obsolete by a later choice. */
export type NarrativeDesignStatus = "proposed" | "approved" | "abandoned" | "obsolete";
/** Where it stands in the prose, apart from the design: not written yet, written, to check, checked against the text, or no longer found in it. */
export type NarrativeProseStatus = "not_written" | "implemented" | "to_verify" | "verified" | "stale";

export const NARRATIVE_DESIGN_STATUSES: readonly NarrativeDesignStatus[] = Object.freeze(["proposed", "approved", "abandoned", "obsolete"]);
export const NARRATIVE_PROSE_STATUSES: readonly NarrativeProseStatus[] = Object.freeze(["not_written", "implemented", "to_verify", "verified", "stale"]);

/** The proof that the prose does what a point (or a stage) asks: a quote of the text and where it is. Never invented: only a reading of the text makes it. */
export interface NarrativeEvidence {
  quote: string;
  /** The chapter or the scene the quote is in. */
  ref: string;
  /** The fingerprint of the text when the quote was taken. */
  textHash?: string;
  /** When the quote was checked against the text. */
  verifiedAt?: string;
  /** Who checked it. */
  by?: string;
  /** Keys this version does not know, kept and written back. */
  extra?: Record<string, unknown>;
}

/** The text of a chapter or of a scene, as the evidence is checked against it. */
export interface NarrativeText {
  text: string;
  /** Its fingerprint, when the caller has it. */
  hash?: string;
}

/** Texts by the reference of their chapter or scene (as the evidence names it, or by uid). */
export type NarrativeTexts = ReadonlyMap<string, NarrativeText>;

// ─── The graph ──────────────────────────────────────────────────────────────

/** Whether a node or an edge belongs to the book or to the saga it is part of. */
export type GraphScope = "book" | "saga";

/**
 * Who may see a node or an edge: anyone (`public`), only the author (`private`), or a reader who has read up to a point (`after:<ref>`, a chapter or a scene of
 * this book or of another book of the saga).
 */
export type GraphVisibility = "public" | "private" | `after:${string}`;

/** The file (and the field of it) a node or an edge comes from. */
export interface GraphProvenance {
  path: string;
  field?: string;
}

/** What a node of the graph is. */
export type GraphNodeKind =
  | "book"
  | "saga"
  | "chapter"
  | "scene"
  | "thread"
  | "arc"
  | "character"
  | "location"
  | "faction"
  | "item"
  | "secret"
  | "timeline-event"
  | "knowledge"
  | "contract"
  | "decision"
  | "glossary"
  | "voice"
  | "other";

/** What an edge of the graph is: the role of a point, a causal kind, or a structural link (dependency, contract, arc stage, cross-book). */
export type GraphEdgeKind =
  | "setup"
  | "foreshadowing"
  | "clue"
  | "red_herring"
  | "callback"
  | "payoff"
  | "reveal"
  | "consequence"
  | "cause"
  | "motivation"
  | "dependency"
  | "contrast"
  | "parallel"
  | "theme"
  | "emotional"
  | "promise"
  | "subplot"
  | "relationship"
  | "cross_book"
  | "knowledge"
  | "contract"
  | "arc_stage"
  | "enables"
  | "prevents"
  | "requires";

/** Values a node or an edge carries besides its label: plain values only. */
export type GraphAttributes = Record<string, string | number | boolean>;

/** A node of the graph: a chapter, a scene, a thread, an arc, a canon entry, a proposition, a contract, a term, a voice, a book of the saga. */
export interface GraphNode {
  /** Its reference: `thread:t-001`, `chapter:ch-…`, `knowledge:kn-…`. */
  id: string;
  kind: GraphNodeKind;
  label: string;
  scope: GraphScope;
  visibility: GraphVisibility;
  provenance: GraphProvenance;
  attributes?: GraphAttributes;
}

/** An edge of the graph: a point of a thread, a stage of an arc, a causal link, who knows what, a clause of a contract, a structural link. */
export interface GraphEdge {
  /** Unique in the graph: `thread:t-001/point:p-…` for a point of a thread, `arc:…/point:…` for a stage, `causal:…` for a link. */
  id: string;
  kind: GraphEdgeKind;
  source: string;
  target: string;
  /** The thread, arc, link or contract the edge exists through. */
  via?: string;
  designStatus?: NarrativeDesignStatus;
  proseStatus?: NarrativeProseStatus;
  order?: number;
  visibility: GraphVisibility;
  provenance: GraphProvenance;
  /** What the edge asks or says (the instruction of a point, the state of a stage): author data, which a projection may take away. */
  label?: string;
  /** The role of a point of a thread, when the edge is one (`partial_payoff` is a `payoff` edge with this role). */
  role?: string;
  attributes?: GraphAttributes;
}

/** The graph: derived from the files, deterministic, never saved. */
export interface NarrativeGraph {
  nodes: GraphNode[];
  edges: GraphEdge[];
  /** What could not be built (a limit reached, a reference that cannot be one), in English. */
  problems: string[];
}

// ─── Pages ──────────────────────────────────────────────────────────────────

/** Which page of a list to give: from `offset`, `limit` items. */
export interface GraphPageOptions {
  offset?: number;
  limit?: number;
}

/** One page of a list a query gives: never the whole list of a big book at once. */
export interface GraphPage<T> {
  items: T[];
  /** Items of the whole list. */
  total: number;
  offset: number;
  limit: number;
  /** Whether there are items after this page. */
  more: boolean;
}

/** A page of `items`: `limit` defaults to `GRAPH_PAGE_DEFAULT` and never exceeds `GRAPH_PAGE_MAX`. */
export function graphPage<T>(items: readonly T[], options: GraphPageOptions = {}): GraphPage<T> {
  const offset = typeof options.offset === "number" && Number.isFinite(options.offset) ? Math.max(0, Math.floor(options.offset)) : 0;
  const asked = typeof options.limit === "number" && Number.isFinite(options.limit) && options.limit > 0 ? Math.floor(options.limit) : GRAPH_PAGE_DEFAULT;
  const limit = Math.min(asked, GRAPH_PAGE_MAX);
  const page = items.slice(offset, offset + limit);
  return { items: page, total: items.length, offset, limit, more: offset + page.length < items.length };
}

// ─── The sources of the graph ───────────────────────────────────────────────

/** A canonical file of the graph as it was read: whether it exists, its hash, what could be read of it and what could not. */
export interface GraphSourceFile<T> {
  path: string;
  exists: boolean;
  hash?: string;
  value: T;
  problems: string[];
}

/** An entry of the Synopsis as the graph reads it: its chapter, and the contract, the scene plan and the planned curve of its design. */
export interface GraphOutlineSource {
  number: number;
  path: string;
  /** The reference of its chapter (by uid when it has one). */
  ref: string;
  title: string;
  /** Whether the chapter is written. */
  written: boolean;
  contract?: NarrativeContract;
  scenePlan: ScenePlanItem[];
  curve?: EmotionalCurve;
  /** The point of view and the characters of the design, as the entry names them. */
  pov: string[];
  characters: string[];
  problems: string[];
}

/** A secret as the graph reads it: its thresholds and the propositions its ledger gives. */
export interface GraphSecretSource {
  slug: string;
  path: string;
  title: string;
  holders: string[];
  revealIn?: string;
  knownFrom?: string;
  propositions: NarrativeProposition[];
  problems: string[];
}

/** A timeline event as the graph reads it: its date and the causal links its frontmatter gives (`causes`, `enables`). */
export interface GraphTimelineSource {
  slug: string;
  path: string;
  title: string;
  date?: string;
  revealIn?: string;
  knownFrom?: string;
  links: CausalLink[];
  problems: string[];
}

/** The voice of a character (`voice:` of its frontmatter). */
export interface GraphVoiceSource {
  slug: string;
  path: string;
  name: string;
  voice?: CharacterVoiceProfile;
  problems: string[];
}

/** A canon entry of the book, as the graph names and labels it. */
export interface GraphCanonSource {
  kind: CanonKind;
  slug: string;
  name: string;
  aliases: string[];
  path: string;
  revealIn?: string;
  knownFrom?: string;
}

/** Everything the graph is built from, read once (`loadGraphSources`): each file with what could not be read of it. */
export interface GraphSources {
  book: { uid?: string; saga?: string; title: string; language: string };
  uidIndex: UidIndex;
  /** The paths of the book's files. */
  files: ReadonlySet<string>;
  threads: GraphSourceFile<NarrativeThreads> & { downgraded: string[] };
  arcs: GraphSourceFile<NarrativeArcs>;
  knowledge: GraphSourceFile<NarrativeKnowledge>;
  causality: GraphSourceFile<NarrativeCausality>;
  glossary: GraphSourceFile<NarrativeGlossary>;
  /** The ids of the decisions of `bible/decisions.md`. */
  decisions: string[];
  outline: GraphOutlineSource[];
  secrets: GraphSecretSource[];
  timeline: GraphTimelineSource[];
  voices: GraphVoiceSource[];
  canon: GraphCanonSource[];
  /** Every problem of every file, by file. */
  problems: Array<{ path: string; problems: string[] }>;
}
