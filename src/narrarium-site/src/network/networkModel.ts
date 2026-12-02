import {
  NARRATIVE_THREADS_FILE,
  buildNarrativeGraph,
  canonicalChapterRef,
  canonicalGraphRef,
  graphReadingOrder,
  isThreadPointEdge,
  loadBookSnapshot,
  loadGraphSources,
  readRef,
  type BookStore,
  type GraphNode,
  type GraphReadingOrder,
  type GraphSources,
  type NarrativeArc,
  type NarrativeArcStage,
  type NarrativeDesignStatus,
  type NarrativeGraph,
  type NarrativeProseStatus,
  type NarrativeThread,
  type NarrativeThreadPoint,
  type NarrativeThreadPriority,
  type NarrativeThreadStatus,
} from "narrarium-engine";

/**
 * The Network of a book as the site shows it: the engine's narrative graph (`loadGraphSources` → `buildNarrativeGraph`), its reading order, and the
 * rows and columns the views lay it out in. Nothing here decides a relation: every point, link, issue and position comes from the engine, which reads
 * them from the files. The site only places them on the screen.
 */

/** The translator of the views (`t` of react-i18next, or `i18n.t` bound to a language). */
export type Translate = (key: string, options?: Record<string, unknown>) => string;

/** A file as it was read: what a write expects to find. */
export interface NetworkFile {
  content: string;
  hash: string;
}

/** A chapter of the book (written or only planned in the Synopsis), in reading order. */
export interface NetworkChapterRow {
  /** How the graph names it: `chapter:<uid>` (or its number, for a chapter without uid). */
  ref: string;
  number: number;
  title: string;
  written: boolean;
  /** The folder of the written chapter: its page is `/app/books/<book>/chapters/<slug>`. */
  slug?: string;
  scenes: NetworkSceneRow[];
}

/** A scene of a chapter: written, or planned in the chapter's design. */
export interface NetworkSceneRow {
  ref: string;
  chapter: number;
  number: number;
  title: string;
  planned: boolean;
}

/** Everything the views of the network are drawn from, read once. */
export interface NetworkData {
  sources: GraphSources;
  graph: NarrativeGraph;
  order: GraphReadingOrder;
  /** `bible/threads.md` as it was read before the graph was built: what a new thread and the editor write over (null: no file). */
  threadsFile: NetworkFile | null;
  nodes: ReadonlyMap<string, GraphNode>;
  chapters: NetworkChapterRow[];
  chapterByNumber: ReadonlyMap<number, NetworkChapterRow>;
  scenes: ReadonlyMap<string, NetworkSceneRow>;
  /** The volumes of the saga in reading order, when the caller knows them. */
  volumes: ReadonlyArray<{ uid: string; title: string }>;
}

/** The network of a book from its store. `books`: the volumes of its saga in reading order (this one included), when known. */
export async function loadNetworkData(store: BookStore, options: { volumes?: ReadonlyArray<{ uid: string; title: string }> } = {}): Promise<NetworkData> {
  // Read first: a change of the file after this reading makes every write of the views a conflict, never a write over what is not shown.
  const file = await store.read(NARRATIVE_THREADS_FILE);
  const snapshot = await loadBookSnapshot(store);
  const sources = await loadGraphSources(store, snapshot);
  return networkDataOf(sources, file ? { content: file.content, hash: file.hash } : null, options.volumes ?? []);
}

/** The network from sources already read (pure). */
export function networkDataOf(sources: GraphSources, threadsFile: NetworkFile | null, volumes: ReadonlyArray<{ uid: string; title: string }> = []): NetworkData {
  const graph = buildNarrativeGraph(sources);
  const own = sources.uidIndex.bookUid;
  const books = volumes.map((volume) => volume.uid);
  const order = graphReadingOrder(sources, own && books.includes(own) ? { books } : {});
  const nodes = new Map(graph.nodes.map((node) => [node.id, node] as const));
  const byNumber = new Map<number, NetworkChapterRow>();
  for (const chapter of sources.uidIndex.chapters) {
    const known = byNumber.get(chapter.number);
    // Two records of one number (an entry and a written chapter with different uids): the written one is the chapter.
    if (known && (known.written || !chapter.written)) continue;
    byNumber.set(chapter.number, { ref: canonicalChapterRef(chapter), number: chapter.number, title: chapter.title ?? "", written: chapter.written, ...(chapter.slug ? { slug: chapter.slug } : {}), scenes: [] });
  }
  const chapters = [...byNumber.values()].sort((left, right) => left.number - right.number);
  const scenes = new Map<string, NetworkSceneRow>();
  for (const node of graph.nodes) {
    if (node.kind !== "scene") continue;
    const at = order.position(node.id);
    const row = at && at.scene !== undefined && !at.external ? byNumber.get(at.chapter) : undefined;
    if (!row || at?.scene === undefined) continue;
    const scene: NetworkSceneRow = { ref: node.id, chapter: row.number, number: at.scene, title: node.label, planned: node.attributes?.planned === true };
    scenes.set(node.id, scene);
    row.scenes.push(scene);
  }
  for (const row of chapters) row.scenes.sort((left, right) => left.number - right.number);
  return { sources, graph, order, threadsFile, nodes, chapters, chapterByNumber: byNumber, scenes, volumes };
}

// ─── Names ──────────────────────────────────────────────────────────────────

export function chapterPlace(t: Translate, row: Pick<NetworkChapterRow, "number" | "title">): string {
  return row.title ? t("network.place.chapterTitled", { number: row.number, title: row.title }) : t("network.place.chapter", { number: row.number });
}

export function scenePlace(t: Translate, scene: Pick<NetworkSceneRow, "chapter" | "number" | "title">): string {
  return scene.title ? t("network.place.sceneTitled", { chapter: scene.chapter, number: scene.number, title: scene.title }) : t("network.place.scene", { chapter: scene.chapter, number: scene.number });
}

/** Whether a reference points into another book (or the saga) than this one. */
export function isExternalRef(data: Pick<NetworkData, "sources">, ref: string): boolean {
  const scope = readRef(ref).ref?.scope;
  const own = data.sources.uidIndex.bookUid;
  return Boolean(scope) && !(scope?.kind === "book" && own && scope.id === own);
}

/** The chapter (and scene) a reference is in, in this book. */
export function placeOf(data: NetworkData, ref: string): { chapter: NetworkChapterRow; scene?: NetworkSceneRow } | undefined {
  if (isExternalRef(data, ref)) return undefined;
  const canonical = canonicalGraphRef(data.sources, ref);
  const at = data.order.position(canonical);
  if (!at || at.external) return undefined;
  const chapter = data.chapterByNumber.get(at.chapter);
  if (!chapter) return undefined;
  const scene = at.scene !== undefined ? data.scenes.get(canonical) ?? chapter.scenes.find((entry) => entry.number === at.scene) : undefined;
  return { chapter, ...(scene ? { scene } : {}) };
}

/** How a person names a place of the book (a chapter, a scene, a chapter of another book). */
export function placeLabel(t: Translate, data: NetworkData, ref: string): string {
  if (isExternalRef(data, ref)) return t("network.place.external", { ref });
  const place = placeOf(data, ref);
  if (!place) return t("network.place.unplaced", { ref });
  return place.scene ? scenePlace(t, place.scene) : chapterPlace(t, place.chapter);
}

/** How a person names anything the graph names: a place, a thread or one of its points, an arc or one of its stages, a canon entry, a proposition. */
export function refLabel(t: Translate, data: NetworkData, ref: string): string {
  const reading = readRef(ref).ref;
  if (!reading) return ref;
  if (isExternalRef(data, ref)) return reading.segments.length ? t("network.place.external", { ref }) : data.nodes.get(ref)?.label ?? ref;
  const [first, second] = reading.segments;
  if (!first) return data.nodes.get(ref)?.label ?? ref;
  if ((first.kind === "chapter" || first.kind === "scene") && !reading.segments.some((segment) => segment.kind === "contract")) return placeLabel(t, data, ref);
  if (first.kind === "thread") {
    const title = data.sources.threads.value.threads.find((thread) => thread.id === first.id)?.title ?? first.id;
    return second?.kind === "point" ? t("network.place.pointOf", { point: second.id, thread: title }) : title;
  }
  if (first.kind === "arc") {
    const title = data.sources.arcs.value.arcs.find((arc) => arc.id === first.id)?.title ?? first.id;
    return second?.kind === "point" ? t("network.place.stageOf", { point: second.id, arc: title }) : title;
  }
  const canonical = canonicalGraphRef(data.sources, ref);
  return data.nodes.get(canonical)?.label ?? data.nodes.get(ref)?.label ?? ref;
}

/** Who holds a knowledge: the reader, or a character by its name. */
export function holderLabel(t: Translate, data: NetworkData, who: string): string {
  if (who.trim().toLowerCase() === "reader") return t("network.timelines.reader");
  return refLabel(t, data, who);
}

/** The page of the text of a chapter, when it is written. */
export function chapterHref(bookId: string, row: Pick<NetworkChapterRow, "slug"> | undefined): string | undefined {
  return row?.slug ? `/app/books/${encodeURIComponent(bookId)}/chapters/${encodeURIComponent(row.slug)}` : undefined;
}

/** The page of a canon entry (`/app/books/<book>/canon/<section>/<slug>`), by the file the node comes from. */
export function canonHrefOf(bookId: string, node: Pick<GraphNode, "kind" | "provenance"> | undefined): string | undefined {
  if (!node || !["character", "location", "faction", "item", "secret", "timeline-event"].includes(node.kind)) return undefined;
  const [section, ...rest] = node.provenance.path.split("/");
  const file = rest.join("/");
  if (!section || !file) return undefined;
  return `/app/books/${encodeURIComponent(bookId)}/canon/${section}/${encodeURIComponent(file.replace(/\.md$/i, ""))}`;
}

/** A number as the language writes it. */
export function formatNumber(value: number, language: string): string {
  try {
    return new Intl.NumberFormat(language || "en").format(value);
  } catch {
    return String(value);
  }
}

// ─── The matrix ─────────────────────────────────────────────────────────────

/** A column of the matrix: a thread of `bible/threads.md` or an arc of `bible/arcs.md`. */
export interface NetworkColumn {
  ref: string;
  type: "thread" | "arc";
  id: string;
  label: string;
  /** The kind of the thread, or `arc`. */
  kind: string;
  arcKind?: string;
  priority?: NarrativeThreadPriority;
  status?: NarrativeThreadStatus;
  /** The characters it names (`character_refs` of a thread, the characters among the subjects of an arc). */
  characters: string[];
  /** The arcs it belongs to: an arc itself, and the arcs that name a thread among their related threads. */
  arcs: string[];
}

export type NetworkPlacement = "chapter" | "scene" | "external" | "unplaced";

/** A point of a thread, or a stage of an arc, in the cell of its column. */
export interface NetworkPoint {
  edgeId: string;
  column: string;
  pointId: string;
  /** The role of the point (`ThreadPointRole`), or `stage` for a stage of an arc. */
  role: string;
  stageKind?: string;
  designStatus?: NarrativeDesignStatus;
  proseStatus?: NarrativeProseStatus;
  label?: string;
  target: string;
  placement: NetworkPlacement;
  chapter?: number;
  sceneRef?: string;
  /** The thread that holds the record, when the point is shown in another thread that shares it. */
  sharedFrom?: string;
  intentional?: boolean;
}

export interface MatrixModel {
  columns: NetworkColumn[];
  points: NetworkPoint[];
  /** The points of a column by the number of their chapter (a scene's points too), or by `external` and `unplaced`. */
  cells: ReadonlyMap<string, ReadonlyMap<string, NetworkPoint[]>>;
  /** The records behind the points: a thread's point by its id, an arc's stage by `<arc>/<stage>`. */
  threadPoints: ReadonlyMap<string, { thread: NarrativeThread; point: NarrativeThreadPoint }>;
  arcStages: ReadonlyMap<string, { arc: NarrativeArc; stage: NarrativeArcStage }>;
}

/** The key of a cell: the chapter's number, `external` or `unplaced`. */
export function cellKey(point: Pick<NetworkPoint, "placement" | "chapter">): string {
  return point.placement === "external" || point.placement === "unplaced" ? point.placement : String(point.chapter);
}

/** The matrix of the network: its columns and its points, each where the engine's reading order places it. */
export function matrixModel(data: NetworkData): MatrixModel {
  const { sources, graph, order } = data;
  const threads = sources.threads.value.threads;
  const arcs = sources.arcs.value.arcs;
  const canonical = (ref: string) => canonicalGraphRef(sources, ref);
  const arcsOfThread = new Map<string, string[]>();
  for (const arc of arcs) {
    for (const id of arc.relatedThreads) {
      const list = arcsOfThread.get(id);
      if (list) list.push(arc.id);
      else arcsOfThread.set(id, [arc.id]);
    }
  }
  const columns: NetworkColumn[] = [
    ...threads.map((thread): NetworkColumn => ({
      ref: `thread:${thread.id}`,
      type: "thread",
      id: thread.id,
      label: thread.title,
      kind: thread.kind,
      priority: thread.priority,
      status: thread.status,
      characters: [...new Set(thread.characterRefs.map(canonical))],
      arcs: arcsOfThread.get(thread.id) ?? [],
    })),
    ...arcs.map((arc): NetworkColumn => ({
      ref: `arc:${arc.id}`,
      type: "arc",
      id: arc.id,
      label: arc.title,
      kind: "arc",
      arcKind: arc.kind,
      characters: [...new Set(arc.subjectRefs.filter((ref) => readRef(ref).ref?.segments[0]?.kind === "character").map(canonical))],
      arcs: [arc.id],
    })),
  ];
  const known = new Set(columns.map((column) => column.ref));
  const points: NetworkPoint[] = [];
  for (const edge of graph.edges) {
    let role: string;
    let stageKind: string | undefined;
    if (isThreadPointEdge(edge)) role = edge.role ?? "";
    else if (edge.kind === "arc_stage" && edge.via?.startsWith("arc:")) {
      role = "stage";
      stageKind = typeof edge.attributes?.stageKind === "string" ? edge.attributes.stageKind : undefined;
    } else continue;
    const column = edge.via ?? "";
    if (!known.has(column)) continue;
    const pointId = String(edge.attributes?.point ?? edge.attributes?.stage ?? edge.id.slice(edge.id.lastIndexOf(":") + 1));
    const external = isExternalRef(data, edge.target);
    const at = external ? undefined : order.position(edge.target);
    const placement: NetworkPlacement = external || at?.external ? "external" : !at || !data.chapterByNumber.has(at.chapter) ? "unplaced" : at.scene !== undefined ? "scene" : "chapter";
    points.push({
      edgeId: edge.id,
      column,
      pointId,
      role,
      ...(stageKind ? { stageKind } : {}),
      ...(edge.designStatus ? { designStatus: edge.designStatus } : {}),
      ...(edge.proseStatus ? { proseStatus: edge.proseStatus } : {}),
      ...(edge.label ? { label: edge.label } : {}),
      target: edge.target,
      placement,
      ...(placement === "chapter" || placement === "scene" ? { chapter: at!.chapter } : {}),
      ...(placement === "scene" ? { sceneRef: edge.target } : {}),
      ...(typeof edge.attributes?.sharedFrom === "string" ? { sharedFrom: edge.attributes.sharedFrom } : {}),
      ...(edge.attributes?.intentional === true ? { intentional: true } : {}),
    });
  }
  const cells = new Map<string, Map<string, NetworkPoint[]>>();
  for (const point of points) {
    const column = cells.get(point.column) ?? new Map<string, NetworkPoint[]>();
    cells.set(point.column, column);
    const key = cellKey(point);
    const list = column.get(key);
    if (list) list.push(point);
    else column.set(key, [point]);
  }
  const threadPoints = new Map<string, { thread: NarrativeThread; point: NarrativeThreadPoint }>();
  for (const thread of threads) for (const point of thread.points) if (!threadPoints.has(point.id)) threadPoints.set(point.id, { thread, point });
  const arcStages = new Map<string, { arc: NarrativeArc; stage: NarrativeArcStage }>();
  for (const arc of arcs) for (const stage of arc.stages) arcStages.set(`${arc.id}/${stage.id}`, { arc, stage });
  return { columns, points, cells, threadPoints, arcStages };
}

/** What the matrix shows: empty values show everything. */
export interface MatrixFilters {
  kind: string;
  arc: string;
  character: string;
  design: string;
  prose: string;
  priority: string;
}

export const NO_MATRIX_FILTERS: MatrixFilters = Object.freeze({ kind: "", arc: "", character: "", design: "", prose: "", priority: "" });

export function columnMatches(column: NetworkColumn, filters: MatrixFilters): boolean {
  if (filters.kind && (filters.kind === "arc" ? column.type !== "arc" : column.type !== "thread" || column.kind !== filters.kind)) return false;
  if (filters.arc && !column.arcs.includes(filters.arc)) return false;
  if (filters.character && !column.characters.includes(filters.character)) return false;
  if (filters.priority && column.priority !== filters.priority) return false;
  return true;
}

export function pointMatches(point: NetworkPoint, filters: MatrixFilters): boolean {
  if (filters.design && point.designStatus !== filters.design) return false;
  if (filters.prose && point.proseStatus !== filters.prose) return false;
  return true;
}

/** The columns the filters keep: when a status is asked, only the ones that have a point with it. */
export function visibleColumns(model: MatrixModel, filters: MatrixFilters): NetworkColumn[] {
  const byPoints = Boolean(filters.design || filters.prose);
  const withPoints = byPoints ? new Set(model.points.filter((point) => pointMatches(point, filters)).map((point) => point.column)) : null;
  return model.columns.filter((column) => columnMatches(column, filters) && (!withPoints || withPoints.has(column.ref)));
}

/** How many points the visible columns show with the filters. */
export function visiblePointCount(model: MatrixModel, columns: readonly NetworkColumn[], filters: MatrixFilters): number {
  const shown = new Set(columns.map((column) => column.ref));
  return model.points.reduce((count, point) => count + (shown.has(point.column) && pointMatches(point, filters) ? 1 : 0), 0);
}

/** The names of every node of the graph, made once: what the searches look into. */
export function nodeLabels(t: Translate, data: NetworkData): ReadonlyMap<string, string> {
  return new Map(data.graph.nodes.map((node) => [node.id, refLabel(t, data, node.id)] as const));
}
