import {
  EMOTIONAL_CURVE_AXES,
  GRAPH_PAGE_MAX,
  READER_HOLDER,
  PAYOFF_POINT_ROLES,
  SETUP_POINT_ROLES,
  allNarrativePropositions,
  canonicalGraphRef,
  chapterThreads,
  compareDiegeticDates,
  compareGraphPositions,
  curveSeries,
  incomingOutgoing,
  knowledgeAt,
  sceneObligations,
  secretRevealRef,
  type CausalLink,
  type CurvePerception,
  type CurveSeries,
  type GraphEdge,
  type GraphPosition,
  type KnowledgeAtEntry,
  type KnowledgeState,
  type KnowledgeTruth,
  type NarrativeChange,
  type NarrativeDesignStatus,
  type NarrativeProseStatus,
  type SceneObligations,
} from "narrarium-engine";
import { isExternalRef, placeOf, type NetworkChapterRow, type NetworkData, type NetworkSceneRow } from "@/network/networkModel";

/** The timelines, the curve, the explorer of the graph, the impact preview and the network of a chapter: every one a reading of the engine's graph. */

// ─── Who knows what ─────────────────────────────────────────────────────────

/** What changes for a holder at one point of the reading. */
export interface KnowledgeChange {
  proposition: string;
  statement: string;
  state: KnowledgeState;
  belief?: string;
  /** The truth, only when the holder knows it. */
  truth?: KnowledgeTruth;
  /** The state ends here (the holder forgot it, or its `until` is reached). */
  ended?: true;
}

/** A point of the reading where what a holder knows changes: the start (`at` null), or a chapter or a scene. */
export interface KnowledgeStep {
  at: string | null;
  changes: KnowledgeChange[];
}

/**
 * What a holder (`reader`, or `character:<slug>`) knows, suspects, believes or ignores, step by step in reading order (`knowledgeAt` at the start and at every
 * point where one of its states begins or ends): only what changes is said at each step.
 */
export function knowledgeTimeline(data: NetworkData, who: string): KnowledgeStep[] {
  const { sources, order } = data;
  const keyOf = (value: string) => (value.trim().toLowerCase() === READER_HOLDER ? READER_HOLDER : canonicalGraphRef(sources, value));
  const subject = keyOf(who);
  const places = new Map<string, GraphPosition>();
  for (const proposition of allNarrativePropositions(sources)) {
    for (const holder of proposition.holders) {
      if (keyOf(holder.who) !== subject) continue;
      for (const ref of [holder.from, holder.until]) {
        if (!ref) continue;
        const canonical = canonicalGraphRef(sources, ref);
        const at = order.position(canonical);
        if (at && !at.external) places.set(canonical, at);
      }
    }
  }
  const stateAt = (position: string) => new Map(knowledgeAt(sources, subject, position, order, { page: { limit: GRAPH_PAGE_MAX } }).items.map((entry) => [entry.proposition, entry] as const));
  const steps: KnowledgeStep[] = [];
  let previous = new Map<string, KnowledgeAtEntry>();
  const step = (at: string | null, current: Map<string, KnowledgeAtEntry>) => {
    const changes: KnowledgeChange[] = [];
    for (const [id, entry] of current) {
      const before = previous.get(id);
      if (before && before.state === entry.state && before.belief === entry.belief) continue;
      changes.push({ proposition: id, statement: entry.statement, state: entry.state, ...(entry.belief ? { belief: entry.belief } : {}), ...(entry.truth !== undefined ? { truth: entry.truth } : {}) });
    }
    for (const [id, before] of previous) if (!current.has(id)) changes.push({ proposition: id, statement: before.statement, state: before.state, ended: true });
    if (changes.length) steps.push({ at, changes });
    previous = current;
  };
  // No position is the start: only what is held from the beginning.
  step(null, stateAt(""));
  for (const [ref] of [...places].sort((left, right) => compareGraphPositions(left[1], right[1]))) step(ref, stateAt(ref));
  return steps;
}

/** The secrets of the book and the chapter that reveals each (`reveal_in`, else `known_from`), in reading order; the ones without one last. */
export function secretReveals(data: NetworkData): Array<{ slug: string; title: string; reveal?: string }> {
  const list = data.sources.secrets.map((secret) => {
    const reveal = secretRevealRef(data.sources, secret.slug);
    return { slug: secret.slug, title: secret.title, ...(reveal ? { reveal } : {}), at: reveal ? data.order.position(reveal) : undefined };
  });
  return list
    .sort((left, right) => (left.at && right.at ? compareGraphPositions(left.at, right.at) : left.at ? -1 : right.at ? 1 : left.title.localeCompare(right.title)))
    .map((secret) => ({ slug: secret.slug, title: secret.title, ...(secret.reveal ? { reveal: secret.reveal } : {}) }));
}

// ─── The story's time ───────────────────────────────────────────────────────

export interface StoryEvent {
  ref: string;
  title: string;
  date?: string;
  /** The causes the files record from this event (or to it, when the cause is no event). */
  links: CausalLink[];
}

/**
 * The timeline events in the order of the story's time (their dates; the undated ones last), each with the causal links the files record — the links of
 * `bible/causality.md` and the ones the events give —, and the links between other things. Each link once; nothing is inferred from nearness.
 */
export function storyTimeline(data: NetworkData): { events: StoryEvent[]; other: CausalLink[] } {
  const { sources } = data;
  const canon = (ref: string) => canonicalGraphRef(sources, ref);
  const events = new Map<string, StoryEvent>();
  for (const event of sources.timeline) events.set(`timeline-event:${event.slug}`, { ref: `timeline-event:${event.slug}`, title: event.title, ...(event.date ? { date: event.date } : {}), links: [] });
  const other: CausalLink[] = [];
  const seen = new Set<string>();
  for (const link of [...sources.causality.value.links, ...sources.timeline.flatMap((event) => event.links)]) {
    if (seen.has(link.id)) continue;
    seen.add(link.id);
    const owner = events.get(canon(link.cause)) ?? events.get(canon(link.effect));
    if (owner) owner.links.push(link);
    else other.push(link);
  }
  const sorted = [...events.values()].sort((left, right) => {
    if (left.date && right.date) return compareDiegeticDates(left.date, right.date) || left.title.localeCompare(right.title);
    return left.date ? -1 : right.date ? 1 : left.title.localeCompare(right.title);
  });
  return { events: sorted, other };
}

// ─── The curve ──────────────────────────────────────────────────────────────

export interface CurveModel {
  series: CurveSeries;
  /** The axes that have a value somewhere: the five of the format first, then the author's. */
  axes: string[];
  /** The entry of the Synopsis each planned value comes from, by chapter. */
  plannedFrom: ReadonlyMap<string, string>;
}

/** The curve of the book: planned (the Synopsis) apart from what simulated and real readers perceived, chapter by chapter in reading order. */
export function curveModel(data: NetworkData, perceived: readonly CurvePerception[] = []): CurveModel {
  const { sources, order } = data;
  const planned = sources.outline.filter((entry) => entry.curve).map((entry) => ({ chapter: entry.ref, values: entry.curve! }));
  const plannedFrom = new Map(sources.outline.filter((entry) => entry.curve).map((entry) => [entry.ref, entry.path] as const));
  // A perception names its chapter as it likes (`chapter:8`): the series compares the names the graph gives.
  const series = curveSeries({ planned, perceived: perceived.map((perception) => ({ ...perception, chapter: canonicalGraphRef(sources, perception.chapter) })), order });
  const found = new Set<string>();
  for (const point of series.chapters) for (const values of [point.planned, point.perceivedSimulated?.values, point.perceivedReal?.values]) for (const axis of Object.keys(values ?? {})) found.add(axis);
  const standard: readonly string[] = EMOTIONAL_CURVE_AXES;
  const axes = [...standard.filter((axis) => found.has(axis)), ...[...found].filter((axis) => !standard.includes(axis)).sort()];
  return { series, axes, plannedFrom };
}

// ─── The explorer of the graph ──────────────────────────────────────────────

/** The most nodes the explorer draws at once. */
export const EXPLORER_NODES_MAX = 24;
/** The most links it lists at once. */
export const EXPLORER_EDGES_MAX = 60;

export interface ExplorerNode {
  id: string;
  level: number;
}

export interface ExplorerView {
  focus: string;
  depth: number;
  /** The nodes drawn: the focus first, then by level. */
  nodes: ExplorerNode[];
  /** The links between the nodes drawn, those that lead towards the focus and those that leave it. */
  incoming: GraphEdge[];
  outgoing: GraphEdge[];
  /** Every node reached. */
  total: number;
  /** Nodes reached and not drawn. */
  hidden: number;
  /** The engine's pages of links had more than they gave. */
  truncated: boolean;
}

/** What is around a node, `depth` levels away (`incomingOutgoing`), bounded: the nearest nodes first, and how many are left out. */
export function explorerView(data: NetworkData, focus: string, depth: number, label: (id: string) => string, max = EXPLORER_NODES_MAX): ExplorerView {
  const around = incomingOutgoing(data.graph, focus, { depth, page: { limit: GRAPH_PAGE_MAX } });
  const start = around.ref;
  const edges = new Map<string, GraphEdge>();
  for (const edge of [...around.incoming.items, ...around.outgoing.items]) edges.set(edge.id, edge);
  const neighbours = new Map<string, Set<string>>();
  const link = (from: string, to: string) => {
    const set = neighbours.get(from) ?? new Set<string>();
    set.add(to);
    neighbours.set(from, set);
  };
  for (const edge of edges.values()) {
    link(edge.source, edge.target);
    link(edge.target, edge.source);
  }
  const levels = new Map<string, number>([[start, 0]]);
  let frontier = [start];
  while (frontier.length) {
    const next: string[] = [];
    for (const node of frontier) {
      for (const other of neighbours.get(node) ?? []) {
        if (levels.has(other)) continue;
        levels.set(other, (levels.get(node) ?? 0) + 1);
        next.push(other);
      }
    }
    frontier = next;
  }
  const ordered = [...levels.entries()].sort((left, right) => left[1] - right[1] || (left[0] === start ? -1 : right[0] === start ? 1 : label(left[0]).localeCompare(label(right[0]))));
  const kept = ordered.slice(0, Math.max(1, max));
  const keptIds = new Set(kept.map(([id]) => id));
  const within = (edge: GraphEdge) => keptIds.has(edge.source) && keptIds.has(edge.target);
  const incomingIds = new Set(around.incoming.items.map((edge) => edge.id));
  const shown = [...edges.values()].filter(within).slice(0, EXPLORER_EDGES_MAX);
  return {
    focus: start,
    depth: around.depth,
    nodes: kept.map(([id, level]) => ({ id, level })),
    incoming: shown.filter((edge) => incomingIds.has(edge.id)),
    outgoing: shown.filter((edge) => !incomingIds.has(edge.id)),
    total: ordered.length,
    hidden: ordered.length - kept.length,
    truncated: around.incoming.more || around.outgoing.more,
  };
}

/** The group of an edge, for the legend: points of threads, stages of arcs, causes, knowledge, or the other structural links. */
export function edgeGroup(edge: Pick<GraphEdge, "id" | "kind" | "via" | "role">): "thread" | "arc" | "causal" | "knowledge" | "structure" {
  if (edge.role && edge.via?.startsWith("thread:")) return "thread";
  if (edge.kind === "arc_stage") return "arc";
  if (edge.id.startsWith("causal:")) return "causal";
  if (edge.kind === "knowledge") return "knowledge";
  return "structure";
}

function normalize(text: string): string {
  return text.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
}

/** The nodes whose name (or reference) has the words asked, the names that start with them first; at most `limit`, and how many more there are. */
export function searchNodes(data: NetworkData, query: string, label: (id: string) => string, kinds?: readonly string[], limit = 12): { items: Array<{ id: string; kind: string; label: string }>; more: number } {
  const wanted = normalize(query);
  if (!wanted) return { items: [], more: 0 };
  const found: Array<{ id: string; kind: string; label: string; starts: boolean }> = [];
  for (const node of data.graph.nodes) {
    if (kinds && !kinds.includes(node.kind)) continue;
    const name = label(node.id);
    const text = normalize(name);
    if (!text.includes(wanted) && !normalize(node.id).includes(wanted)) continue;
    found.push({ id: node.id, kind: node.kind, label: name, starts: text.startsWith(wanted) });
  }
  found.sort((left, right) => Number(right.starts) - Number(left.starts) || left.label.localeCompare(right.label) || (left.id < right.id ? -1 : 1));
  return { items: found.slice(0, limit).map((item) => ({ id: item.id, kind: item.kind, label: item.label })), more: Math.max(0, found.length - limit) };
}

// ─── The impact preview ─────────────────────────────────────────────────────

/** What can be weighed: the canon, the threads, the chapters and the scenes. */
export const IMPACT_NODE_KINDS: readonly string[] = Object.freeze(["character", "location", "faction", "item", "secret", "timeline-event", "thread", "chapter", "scene"]);

export type ImpactChoice = "remove" | "rewrite";

/** The changes the engine weighs for a node: a chapter is removed or rewritten, a scene rewritten, anything else removed. */
export function impactChoices(kind: string): ImpactChoice[] {
  if (kind === "chapter") return ["remove", "rewrite"];
  if (kind === "scene") return ["rewrite"];
  return ["remove"];
}

/** The change as the engine weighs it (`analyzeNarrativeImpact`). */
export function impactChange(node: { id: string; kind: string }, choice: ImpactChoice): NarrativeChange {
  if (choice === "rewrite") return { changedTargets: [node.id] };
  return node.kind === "chapter" ? { removeChapter: node.id } : { removeEntity: node.id };
}

// ─── The network of a chapter ───────────────────────────────────────────────

/** One point (or one stage) as the panel of a chapter lists it: one line even when several threads share it. */
export interface ChapterPointLine {
  key: string;
  role: string;
  stageKind?: string;
  label?: string;
  target: string;
  designStatus?: NarrativeDesignStatus;
  proseStatus?: NarrativeProseStatus;
  /** The threads (or the arc) it belongs to. */
  owners: string[];
}

export interface ChapterNetwork {
  row: NetworkChapterRow;
  incoming: ChapterPointLine[];
  plant: ChapterPointLine[];
  recall: ChapterPointLine[];
  payoffs: ChapterPointLine[];
  other: ChapterPointLine[];
  outgoing: ChapterPointLine[];
  stages: ChapterPointLine[];
  obligations: SceneObligations;
  scenes: Array<{ scene: NetworkSceneRow; obligations: SceneObligations }>;
  /** Of what is designed here (active points and stages), what is written, to verify, not written. */
  counts: { designed: number; written: number; toVerify: number; notWritten: number };
}

const RECALL_ROLES: readonly string[] = ["callback", "reminder"];
const PLANT_ROLES: readonly string[] = [...SETUP_POINT_ROLES, "red_herring"];
const PAYOFF_ROLES: readonly string[] = [...PAYOFF_POINT_ROLES, "partial_payoff"];

function lines(edges: readonly GraphEdge[], keyOf: (edge: GraphEdge) => string): ChapterPointLine[] {
  const byKey = new Map<string, ChapterPointLine>();
  for (const edge of edges) {
    const key = keyOf(edge);
    const known = byKey.get(key);
    const owner = edge.via ?? edge.source;
    if (known) {
      if (!known.owners.includes(owner)) known.owners.push(owner);
      continue;
    }
    byKey.set(key, {
      key,
      role: edge.role ?? (edge.kind === "arc_stage" ? "stage" : edge.kind),
      ...(typeof edge.attributes?.stageKind === "string" ? { stageKind: edge.attributes.stageKind } : {}),
      ...(edge.label ? { label: edge.label } : {}),
      target: edge.target,
      ...(edge.designStatus ? { designStatus: edge.designStatus } : {}),
      ...(edge.proseStatus ? { proseStatus: edge.proseStatus } : {}),
      owners: [owner],
    });
  }
  return [...byKey.values()];
}

const pointKey = (edge: GraphEdge) => String(edge.attributes?.point ?? edge.id);

/** The network of one chapter: its threads (`chapterThreads`), its obligations (`sceneObligations`) and the ones of its scenes, the stages of the arcs in it. */
export function chapterNetwork(data: NetworkData, row: NetworkChapterRow): ChapterNetwork {
  const { graph, order, sources } = data;
  const page = { limit: GRAPH_PAGE_MAX };
  const threads = chapterThreads(graph, row.ref, order, page);
  const here = lines(threads.here.items, pointKey);
  const byRole = (roles: readonly string[]) => here.filter((line) => roles.includes(line.role));
  const grouped = new Set([...PLANT_ROLES, ...RECALL_ROLES, ...PAYOFF_ROLES]);
  const stages = lines(graph.edges.filter((edge) => edge.kind === "arc_stage" && edge.via?.startsWith("arc:") && !isExternalRef(data, edge.target) && placeOf(data, edge.target)?.chapter.number === row.number), (edge) => edge.id);
  const active = [...here, ...stages].filter((line) => line.designStatus === undefined || line.designStatus === "approved" || line.designStatus === "proposed");
  const counts = {
    designed: active.length,
    written: active.filter((line) => line.proseStatus === "implemented" || line.proseStatus === "verified").length,
    toVerify: active.filter((line) => line.proseStatus === "to_verify" || line.proseStatus === "stale").length,
    notWritten: active.filter((line) => !line.proseStatus || line.proseStatus === "not_written").length,
  };
  return {
    row,
    incoming: lines(threads.incoming.items, pointKey),
    plant: byRole(PLANT_ROLES),
    recall: byRole(RECALL_ROLES),
    payoffs: byRole(PAYOFF_ROLES),
    other: here.filter((line) => !grouped.has(line.role)),
    outgoing: lines(threads.outgoing.items, pointKey),
    stages,
    obligations: sceneObligations(sources, graph, row.ref, order, page),
    scenes: row.scenes.map((scene) => ({ scene, obligations: sceneObligations(sources, graph, scene.ref, order, page) })),
    counts,
  };
}

/** Whether nothing reaches a chapter: no point, no stage, no obligation, no limit of knowledge, no secret to keep. */
export function chapterNetworkEmpty(network: ChapterNetwork): boolean {
  const obligations = network.obligations;
  const contract = obligations.chapterContract;
  const scenesEmpty = network.scenes.every(({ obligations: scene }) => !scene.contract && scene.points.total === 0);
  return (
    network.incoming.length + network.plant.length + network.recall.length + network.payoffs.length + network.other.length + network.outgoing.length + network.stages.length === 0 &&
    !contract &&
    obligations.limits.total === 0 &&
    obligations.secrets.total === 0 &&
    scenesEmpty
  );
}
