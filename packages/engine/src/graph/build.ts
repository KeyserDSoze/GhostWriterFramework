import { BIBLE_DECISIONS_FILE, readBibleDecisions } from "../book/bible.js";
import { outlineIndex, parseOutline, type ParsedOutline } from "../book/outline.js";
import { loadBookSnapshot, type BookSnapshot } from "../book/snapshot.js";
import type { BookStore } from "../book/store.js";
import { parseMarkdown } from "../markdown/frontmatter.js";
import { readRef } from "../refs/refs.js";
import { buildUidIndex, type UidIndex } from "../refs/uids.js";
import { sha256Hex } from "../util/hash.js";
import { NARRATIVE_ARCS_FILE, readNarrativeArcs } from "./arcs.js";
import { NARRATIVE_CAUSALITY_FILE, readNarrativeCausality, timelineCausalLinks, type CausalLinkKind } from "./causality.js";
import { readChapterContract, readScenePlan, type NarrativeContract, type ScenePlanItem } from "./contracts.js";
import { emotionalCurveValues, readEmotionalCurve, type EmotionalCurve } from "./curve.js";
import { NARRATIVE_KNOWLEDGE_FILE, READER_HOLDER, ledgerPropositions, readNarrativeKnowledge, type NarrativeProposition } from "./knowledge.js";
import {
  GRAPH_EDGES_MAX,
  GRAPH_NODES_MAX,
  type GraphAttributes,
  type GraphCanonSource,
  type GraphEdge,
  type GraphEdgeKind,
  type GraphNode,
  type GraphNodeKind,
  type GraphOutlineSource,
  type GraphProvenance,
  type GraphSecretSource,
  type GraphSources,
  type GraphTimelineSource,
  type GraphVisibility,
  type GraphVoiceSource,
  type NarrativeGraph,
  type NarrativeText,
} from "./model.js";
import { graphRegistry } from "./registry.js";
import {
  canonicalGraphRef,
  canonicalChapterRef,
  compareGraphPositions,
  contractGraphRef,
  graphReadingOrder,
  resolveGraphRef,
  canonicalSceneRef,
  secretRevealRef,
  graphThresholdRef,
  type GraphPosition,
} from "./resolve.js";
import { scalarText } from "./shared.js";
import { NARRATIVE_THREADS_FILE, isActiveNarrativePoint, readNarrativeThreads, type ThreadPointRole } from "./threads.js";
import { NARRATIVE_GLOSSARY_FILE, readNarrativeGlossary, readVoiceProfile } from "./voices.js";

/**
 * The graph built from the canonical files. `loadGraphSources` reads them once from a store (a few files at a time), with what could not be read of each;
 * `readGraphSources` is the same from files already read; `buildNarrativeGraph` makes the graph from the sources, pure and deterministic: the same files give
 * the same nodes and edges in the same order. Every node and edge says where it comes from (`provenance`) and who may see it (`visibility`): the projections
 * (`./visibility.ts`) filter the data itself, never only what an interface shows.
 */

const READ_CHUNK = 24;

async function readFiles(store: BookStore, paths: readonly string[]): Promise<Map<string, string>> {
  const found = new Map<string, string>();
  const unique = [...new Set(paths)];
  for (let index = 0; index < unique.length; index += READ_CHUNK) {
    const chunk = unique.slice(index, index + READ_CHUNK);
    if (store.readMany) {
      for (const file of await store.readMany([...chunk])) found.set(file.path, file.content);
    } else {
      for (const file of await Promise.all(chunk.map((path) => store.read(path)))) if (file) found.set(file.path, file.content);
    }
  }
  return found;
}

function dateText(value: unknown): string {
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value.toISOString().slice(0, 10);
  return scalarText(value);
}

/** The sources of the graph from files already read (`files`: path → content) and the parsed Synopsis: pure, no I/O. */
export function readGraphSources(input: { snapshot: BookSnapshot; files: ReadonlyMap<string, string>; outline?: Pick<ParsedOutline, "chapters"> | null }): GraphSources {
  const { snapshot, files } = input;
  const uidIndex = buildUidIndex(snapshot, input.outline ?? null);
  const problems: Array<{ path: string; problems: string[] }> = [];
  const note = (path: string, list: readonly string[]) => {
    if (list.length) problems.push({ path, problems: [...list] });
  };
  const source = <T>(path: string, reading: { value: T; problems: string[] }) => {
    note(path, reading.problems);
    const hash = snapshot.files.get(path);
    return { path, exists: snapshot.files.has(path), ...(hash ? { hash } : {}), value: reading.value, problems: reading.problems };
  };
  const threadsReading = readNarrativeThreads(files.get(NARRATIVE_THREADS_FILE) ?? null);
  const threads = { ...source(NARRATIVE_THREADS_FILE, threadsReading), downgraded: threadsReading.downgraded };
  const arcs = source(NARRATIVE_ARCS_FILE, readNarrativeArcs(files.get(NARRATIVE_ARCS_FILE) ?? null));
  const knowledge = source(NARRATIVE_KNOWLEDGE_FILE, readNarrativeKnowledge(files.get(NARRATIVE_KNOWLEDGE_FILE) ?? null));
  const causality = source(NARRATIVE_CAUSALITY_FILE, readNarrativeCausality(files.get(NARRATIVE_CAUSALITY_FILE) ?? null));
  const glossary = source(NARRATIVE_GLOSSARY_FILE, readNarrativeGlossary(files.get(NARRATIVE_GLOSSARY_FILE) ?? null));
  const decisions = files.has(BIBLE_DECISIONS_FILE) ? readBibleDecisions(files.get(BIBLE_DECISIONS_FILE)).value.decisions.map((decision) => decision.id) : [];

  const outline: GraphOutlineSource[] = (input.outline?.chapters ?? []).map((entry) => {
    const chapter = uidIndex.chapterByNumber.get(entry.number);
    const entryProblems: string[] = [];
    let contract: NarrativeContract | undefined;
    let scenePlan: ScenePlanItem[] = [];
    let curve: EmotionalCurve | undefined;
    if (entry.unreadable) entryProblems.push("the frontmatter cannot be read: its contract, scene plan and curve are not read");
    else {
      const design = entry.frontmatter.design;
      const contractReading = readChapterContract(design);
      const planReading = readScenePlan(design);
      const curveReading = readEmotionalCurve(design);
      entryProblems.push(...contractReading.problems, ...planReading.problems, ...curveReading.problems);
      contract = contractReading.value;
      scenePlan = planReading.value;
      curve = curveReading.value;
    }
    note(entry.path, entryProblems);
    return {
      number: entry.number,
      path: entry.path,
      ref: canonicalChapterRef(chapter ?? { number: entry.number }),
      title: entry.title || chapter?.title || `Chapter ${entry.number}`,
      written: chapter?.written === true,
      ...(contract ? { contract } : {}),
      scenePlan,
      ...(curve ? { curve } : {}),
      pov: [...(entry.design?.pov ?? [])],
      characters: [...(entry.design?.characters ?? [])],
      problems: entryProblems,
    };
  });

  const canon: GraphCanonSource[] = snapshot.canon.map((entry) => ({
    kind: entry.kind,
    slug: entry.slug,
    name: entry.name,
    aliases: [...entry.aliases],
    path: entry.path,
    ...(entry.revealIn ? { revealIn: entry.revealIn } : {}),
    ...(entry.knownFrom ? { knownFrom: entry.knownFrom } : {}),
  }));
  const frontmatterOf = (path: string): { frontmatter: Record<string, unknown>; problems: string[] } => {
    const content = files.get(path);
    if (content === undefined) return { frontmatter: {}, problems: [] };
    const document = parseMarkdown(content);
    return document.error ? { frontmatter: {}, problems: [`the frontmatter cannot be read: ${document.error}`] } : { frontmatter: document.frontmatter, problems: [] };
  };
  const secrets: GraphSecretSource[] = [];
  const timeline: GraphTimelineSource[] = [];
  const voices: GraphVoiceSource[] = [];
  for (const entry of canon) {
    if (entry.kind === "secret") {
      const { frontmatter, problems: read } = frontmatterOf(entry.path);
      const derived = ledgerPropositions(entry.slug, frontmatter);
      const holders = Array.isArray(frontmatter.holders) ? frontmatter.holders.map((holder) => scalarText(holder)).filter(Boolean) : [];
      const list = [...read, ...derived.problems];
      note(entry.path, list);
      secrets.push({ slug: entry.slug, path: entry.path, title: entry.name, holders, ...(entry.revealIn ? { revealIn: entry.revealIn } : {}), ...(entry.knownFrom ? { knownFrom: entry.knownFrom } : {}), propositions: derived.propositions, problems: list });
    } else if (entry.kind === "timeline-event") {
      const { frontmatter, problems: read } = frontmatterOf(entry.path);
      const derived = timelineCausalLinks(entry.slug, frontmatter);
      const date = dateText(frontmatter.date);
      const list = [...read, ...derived.problems];
      note(entry.path, list);
      timeline.push({ slug: entry.slug, path: entry.path, title: entry.name, ...(date ? { date } : {}), ...(entry.revealIn ? { revealIn: entry.revealIn } : {}), ...(entry.knownFrom ? { knownFrom: entry.knownFrom } : {}), links: derived.links, problems: list });
    } else if (entry.kind === "character") {
      const { frontmatter, problems: read } = frontmatterOf(entry.path);
      const reading = readVoiceProfile(frontmatter);
      const list = [...read, ...reading.problems];
      note(entry.path, list);
      if (reading.value || list.length) voices.push({ slug: entry.slug, path: entry.path, name: entry.name, ...(reading.value ? { voice: reading.value } : {}), problems: list });
    }
  }
  for (const duplicate of uidIndex.duplicates) {
    for (const path of duplicate.paths) note(path, [`the uid ${duplicate.uid} is claimed by ${duplicate.paths.length} files (${duplicate.paths.join(", ")})`]);
  }
  return {
    book: {
      ...(uidIndex.bookUid ? { uid: uidIndex.bookUid } : {}),
      ...(snapshot.book.saga ? { saga: snapshot.book.saga } : {}),
      title: snapshot.book.title,
      language: snapshot.book.language,
    },
    uidIndex,
    files: new Set(snapshot.files.keys()),
    threads,
    arcs,
    knowledge,
    causality,
    glossary,
    decisions,
    outline,
    secrets,
    timeline,
    voices,
    canon,
    problems,
  };
}

/** The sources of the graph of a book, read from its store (the snapshot is loaded when not given): every file of the graph, with what could not be read of it. */
export async function loadGraphSources(store: BookStore, snapshot?: BookSnapshot): Promise<GraphSources> {
  const book = snapshot ?? (await loadBookSnapshot(store));
  const entries = (book.outline ?? outlineIndex(book.files)).chapters;
  const bible = [NARRATIVE_THREADS_FILE, NARRATIVE_ARCS_FILE, NARRATIVE_KNOWLEDGE_FILE, NARRATIVE_CAUSALITY_FILE, NARRATIVE_GLOSSARY_FILE, BIBLE_DECISIONS_FILE].filter((path) => book.files.has(path));
  const canon = book.canon.filter((entry) => entry.kind === "secret" || entry.kind === "timeline-event" || entry.kind === "character").map((entry) => entry.path);
  const files = await readFiles(store, [...bible, ...entries.map((entry) => entry.path), ...canon]);
  const outline = await parseOutline(entries.map((entry) => {
    const content = files.get(entry.path);
    return content === undefined ? null : { path: entry.path, content, hash: entry.hash };
  }));
  return readGraphSources({ snapshot: book, files, outline });
}

/**
 * The texts of chapters and scenes, as the evidence is checked against them (`threadEvidenceStatus`, `contractEvidenceStatus`, the checks): a scene's body, or
 * the bodies of a written chapter's scenes in order, keyed by the reference asked and by how the graph names it. A chapter not written, or a reference that
 * names nothing, has no text: its evidence stays as it is.
 */
export async function loadEvidenceTexts(store: BookStore, sources: GraphSources, refs: readonly string[]): Promise<Map<string, NarrativeText>> {
  const wanted: Array<{ keys: string[]; paths: string[] }> = [];
  for (const ref of new Set(refs)) {
    const resolution = resolveGraphRef(sources, ref);
    const keys = [...new Set([ref, ...(resolution.canonical ? [resolution.canonical] : [])])];
    if (resolution.scene) wanted.push({ keys, paths: [resolution.scene.path] });
    else if (resolution.chapter?.written && !resolution.planned) {
      const slug = resolution.chapter.slug;
      const paths = sources.uidIndex.scenes.filter((scene) => scene.chapterSlug === slug).sort((left, right) => left.number - right.number).map((scene) => scene.path);
      if (paths.length) wanted.push({ keys, paths });
    }
  }
  const files = await readFiles(store, wanted.flatMap((entry) => entry.paths));
  const texts = new Map<string, NarrativeText>();
  for (const entry of wanted) {
    const text = entry.paths.map((path) => parseMarkdown(files.get(path) ?? "").body).filter(Boolean).join("\n\n");
    const hash = (await sha256Hex(text)).slice(0, 16);
    for (const key of entry.keys) texts.set(key, { text, hash });
  }
  return texts;
}

// ─── The graph ──────────────────────────────────────────────────────────────

const POINT_EDGE_KINDS: Readonly<Record<ThreadPointRole, GraphEdgeKind>> = Object.freeze({
  setup: "setup",
  foreshadowing: "foreshadowing",
  clue: "clue",
  red_herring: "red_herring",
  callback: "callback",
  reminder: "callback",
  partial_payoff: "payoff",
  payoff: "payoff",
  reveal: "reveal",
  consequence: "consequence",
  cause: "cause",
  motivation: "motivation",
  dependency: "dependency",
  contrast: "contrast",
  parallel: "parallel",
  theme: "theme",
  emotional_beat: "emotional",
  promise: "promise",
  relationship: "relationship",
});

const CAUSAL_EDGE_KINDS: Readonly<Record<CausalLinkKind, GraphEdgeKind>> = Object.freeze({ causes: "cause", enables: "enables", motivates: "motivation", prevents: "prevents", requires: "requires" });

/** The kind of edge a point of a thread is, by its role (`reminder` is a callback, `partial_payoff` a payoff, `emotional_beat` an emotional edge). */
export function pointEdgeKind(role: ThreadPointRole): GraphEdgeKind {
  return POINT_EDGE_KINDS[role];
}

/** The kind of edge a causal link is. */
export function causalEdgeKind(kind: CausalLinkKind): GraphEdgeKind {
  return CAUSAL_EDGE_KINDS[kind];
}

class GraphBuilder {
  readonly nodes: GraphNode[] = [];
  readonly edges: GraphEdge[] = [];
  readonly problems: string[] = [];
  private readonly nodeIds = new Set<string>();
  private readonly edgeIds = new Set<string>();
  private nodesFull = false;
  private edgesFull = false;

  node(node: GraphNode): void {
    if (this.nodeIds.has(node.id)) return;
    if (this.nodes.length >= GRAPH_NODES_MAX) {
      if (!this.nodesFull) this.problems.push(`the graph has more than ${GRAPH_NODES_MAX} nodes: the rest is not built`);
      this.nodesFull = true;
      return;
    }
    this.nodeIds.add(node.id);
    this.nodes.push(node);
  }

  edge(edge: GraphEdge): void {
    if (this.edgeIds.has(edge.id)) return;
    if (this.edges.length >= GRAPH_EDGES_MAX) {
      if (!this.edgesFull) this.problems.push(`the graph has more than ${GRAPH_EDGES_MAX} edges: the rest is not built`);
      this.edgesFull = true;
      return;
    }
    this.edgeIds.add(edge.id);
    this.edges.push(edge);
  }
}

/**
 * The graph of a book from its sources (`uidIndex`: the index to resolve references with, the sources' own when not given). Pure and deterministic. The
 * nodes: the book and its saga, the chapters and scenes (written and planned), the canon, the threads, arcs, propositions, contracts, glossary terms and
 * voices; the edges: the points of the threads (one record, one edge for each thread it belongs to), the stages of the arcs, who knows what, the causal
 * links (the timeline's too), the clauses of the contracts and what everything is about.
 */
export function buildNarrativeGraph(sources: GraphSources, uidIndex?: UidIndex): NarrativeGraph {
  const src: GraphSources = uidIndex && uidIndex !== sources.uidIndex ? { ...sources, uidIndex } : sources;
  const builder = new GraphBuilder();
  const order = graphReadingOrder(src);
  const registry = graphRegistry(src);
  const own = src.uidIndex.bookUid;
  const canon = (ref: string) => canonicalGraphRef(src, ref);
  const after = (ref: string): GraphVisibility => `after:${ref}`;
  const positionOf = (visibility: GraphVisibility): GraphPosition | undefined => (visibility.startsWith("after:") ? order.position(visibility.slice("after:".length)) : undefined);
  const combine = (...list: GraphVisibility[]): GraphVisibility => {
    let result: GraphVisibility = "public";
    for (const visibility of list) {
      if (result === "private" || visibility === "private") {
        result = "private";
        continue;
      }
      if (visibility === "public") continue;
      if (result === "public") {
        result = visibility;
        continue;
      }
      const current = positionOf(result);
      const next = positionOf(visibility);
      if (!current) continue;
      if (!next || compareGraphPositions(next, current) > 0) result = visibility;
    }
    return result;
  };
  const isExternal = (ref: string): boolean => {
    const scope = readRef(ref).ref?.scope;
    return Boolean(scope) && !(scope?.kind === "book" && own && scope.id === own);
  };
  const earliest = (refs: readonly string[]): GraphVisibility => {
    let best: { ref: string; at: GraphPosition } | undefined;
    for (const ref of refs) {
      const at = order.position(ref);
      if (at && (!best || compareGraphPositions(at, best.at) < 0)) best = { ref, at };
    }
    return best ? after(best.ref) : "private";
  };
  const secretVisibility = (slug: string): GraphVisibility => {
    const at = secretRevealRef(src, slug);
    return at ? after(at) : "private";
  };
  const timelineVisibility = (slug: string): GraphVisibility => {
    const event = registry.timeline.get(slug);
    const at = graphThresholdRef(src, event?.revealIn) ?? graphThresholdRef(src, event?.knownFrom);
    return at ? after(at) : "public";
  };

  const threads = src.threads.value.threads;
  const sharedTargets = new Map<string, string[]>();
  for (const thread of threads) {
    for (const point of thread.points) {
      if (!isActiveNarrativePoint(point)) continue;
      for (const other of point.threads) {
        const list = sharedTargets.get(other);
        if (list) list.push(point.target);
        else sharedTargets.set(other, [point.target]);
      }
    }
  }
  const threadVisibility = new Map<string, GraphVisibility>();
  for (const thread of threads) {
    const targets = [...thread.points.filter(isActiveNarrativePoint).map((point) => point.target), ...(sharedTargets.get(thread.id) ?? [])];
    threadVisibility.set(thread.id, earliest(targets.map(canon)));
  }
  const arcVisibility = new Map<string, GraphVisibility>();
  for (const arc of src.arcs.value.arcs) arcVisibility.set(arc.id, earliest(arc.stages.filter(isActiveNarrativePoint).map((stage) => canon(stage.target))));
  const propositionVisibility = new Map<string, GraphVisibility>();
  const visibilityOfProposition = (proposition: NarrativeProposition): GraphVisibility => {
    if (proposition.visibility === "reader_safe") return "public";
    const reader = proposition.holders.filter((holder) => holder.who === READER_HOLDER && (holder.state === "knows" || holder.state === "suspects"));
    if (reader.some((holder) => !holder.from)) return "public";
    return earliest(reader.map((holder) => canon(holder.from ?? "")));
  };
  for (const { proposition } of registry.propositions) if (!propositionVisibility.has(proposition.id)) propositionVisibility.set(proposition.id, visibilityOfProposition(proposition));

  const visibilityOf = (ref: string): GraphVisibility => {
    const reading = readRef(ref).ref;
    if (!reading) return "private";
    if (isExternal(ref)) return reading.segments.length ? after(ref) : "public";
    const first = reading.segments[0];
    if (!first) return "public";
    switch (first.kind) {
      case "chapter":
      case "scene":
        return after(ref);
      case "secret":
        return secretVisibility(first.id);
      case "timeline-event":
        return timelineVisibility(first.id);
      case "thread":
        return threadVisibility.get(first.id) ?? "private";
      case "arc":
        return arcVisibility.get(first.id) ?? "private";
      case "knowledge":
        return propositionVisibility.get(first.id) ?? "private";
      case "decision":
        return "private";
      default:
        return "public";
    }
  };
  const ensureExternal = (ref: string, provenance: GraphProvenance) => {
    const reading = readRef(ref).ref;
    if (!reading?.scope) return;
    const repository = `${reading.scope.kind}:${reading.scope.id}`;
    builder.node({ id: repository, kind: reading.scope.kind === "saga" ? "saga" : "book", label: repository, scope: "saga", visibility: "public", provenance });
    const last = reading.segments[reading.segments.length - 1];
    if (!last) return;
    const kind: GraphNodeKind = last.kind === "chapter" || last.kind === "scene" ? last.kind : "other";
    builder.node({ id: ref, kind, label: ref, scope: "saga", visibility: after(ref), provenance });
  };
  const validRef = (ref: string, what: string): boolean => {
    if (readRef(ref).ref) return true;
    builder.problems.push(`${what} cannot be named by a reference: it is left out of the graph`);
    return false;
  };

  // The book and its saga.
  if (own) builder.node({ id: `book:${own}`, kind: "book", label: src.book.title, scope: "book", visibility: "public", provenance: { path: "book.md" } });
  if (src.book.saga && readRef(src.book.saga).ref?.scope?.kind === "saga") builder.node({ id: src.book.saga, kind: "saga", label: src.book.saga, scope: "saga", visibility: "public", provenance: { path: "book.md", field: "saga" } });

  // Chapters and scenes, written and planned, with the planned curve of each chapter.
  for (const chapter of src.uidIndex.chapters) {
    const id = canonicalChapterRef(chapter);
    if (!validRef(id, `the chapter ${chapter.number}`)) continue;
    const attributes: GraphAttributes = { number: chapter.number, written: chapter.written };
    const curve = registry.outlineByNumber.get(chapter.number)?.curve;
    if (curve) for (const [axis, value] of Object.entries(emotionalCurveValues(curve))) attributes[`curve.${axis}`] = value;
    builder.node({ id, kind: "chapter", label: chapter.title || `Chapter ${chapter.number}`, scope: "book", visibility: chapter.written ? "public" : after(id), provenance: { path: chapter.path ?? chapter.outlinePath ?? "" }, attributes });
  }
  for (const scene of src.uidIndex.scenes) {
    const id = canonicalSceneRef(scene);
    if (!validRef(id, `the scene ${scene.path}`)) continue;
    builder.node({ id, kind: "scene", label: scene.title, scope: "book", visibility: "public", provenance: { path: scene.path }, attributes: { number: scene.number, chapter: canonicalChapterRef({ uid: scene.chapterUid, number: scene.chapterNumber, slug: scene.chapterSlug }) } });
  }
  for (const entry of src.outline) {
    entry.scenePlan.forEach((item, index) => {
      const resolution = resolveGraphRef(src, `${entry.ref}/scene:${item.id}`);
      if (resolution.status !== "resolved" && resolution.status !== "legacy") {
        builder.problems.push(`${entry.path}: the planned scene ${item.id} cannot be named by a reference (give it a scene uid)`);
        return;
      }
      if (resolution.scene || !resolution.canonical) return;
      builder.node({ id: resolution.canonical, kind: "scene", label: item.title || `Scene ${index + 1}`, scope: "book", visibility: after(resolution.canonical), provenance: { path: entry.path, field: `design.scene_plan[${index}]` }, attributes: { planned: true, chapter: entry.ref } });
    });
  }

  // The canon.
  for (const entry of src.canon) {
    const id = `${entry.kind}:${entry.slug}`;
    if (!validRef(id, entry.path)) continue;
    const visibility = entry.kind === "secret" ? secretVisibility(entry.slug) : entry.kind === "timeline-event" ? timelineVisibility(entry.slug) : "public";
    builder.node({ id, kind: entry.kind, label: entry.name, scope: "book", visibility, provenance: { path: entry.path } });
  }

  // The threads and their points.
  threads.forEach((thread, threadIndex) => {
    const threadRef = `thread:${thread.id}`;
    if (!validRef(threadRef, `the thread ${thread.id}`)) return;
    const visibility = threadVisibility.get(thread.id) ?? "private";
    const field = `threads[${threadIndex}]`;
    const mystery = thread.kind === "mystery" || Boolean(thread.secretRef);
    builder.node({
      id: threadRef,
      kind: "thread",
      label: thread.title,
      scope: "book",
      visibility,
      provenance: { path: NARRATIVE_THREADS_FILE, field },
      attributes: { threadKind: thread.kind, priority: thread.priority, status: thread.status, ...(thread.outcome ? { outcome: thread.outcome } : {}), ...(mystery ? { mystery: true } : {}), ...(thread.nonLinear ? { nonLinear: true } : {}) },
    });
    thread.points.forEach((point, pointIndex) => {
      const target = canon(point.target);
      const provenance = { path: NARRATIVE_THREADS_FILE, field: `${field}.points[${pointIndex}]` };
      const crossBook = isExternal(target);
      if (crossBook) ensureExternal(target, provenance);
      const attributes: GraphAttributes = { point: point.id, ...(crossBook ? { crossBook: true } : {}), ...(point.intentional ? { intentional: true } : {}) };
      for (const owner of [thread.id, ...point.threads]) {
        const via = `thread:${owner}`;
        if (!readRef(`${via}/point:${point.id}`).ref) continue;
        builder.edge({
          id: `${via}/point:${point.id}`,
          kind: POINT_EDGE_KINDS[point.role],
          source: via,
          target,
          via,
          designStatus: point.designStatus,
          proseStatus: point.proseStatus,
          ...(point.order !== undefined ? { order: point.order } : {}),
          visibility: after(target),
          provenance,
          ...(point.instruction ? { label: point.instruction } : {}),
          role: point.role,
          attributes: owner === thread.id ? attributes : { ...attributes, sharedFrom: thread.id },
        });
      }
    });
    const link = (target: string, fieldName: string, edgeVisibility: GraphVisibility, kind: GraphEdgeKind = "dependency") =>
      builder.edge({ id: `${threadRef}>${kind}>${target}`, kind, source: threadRef, target, visibility: edgeVisibility, provenance: { path: NARRATIVE_THREADS_FILE, field: `${field}.${fieldName}` } });
    if (thread.secretRef) {
      const secret = canon(thread.secretRef);
      link(secret, "secret_ref", combine(visibility, visibilityOf(secret)));
    }
    for (const ref of thread.characterRefs) link(canon(ref), "character_refs", visibility);
    for (const other of thread.relatedThreads) link(`thread:${other}`, "related_threads", combine(visibility, threadVisibility.get(other) ?? "private"));
    for (const ref of thread.decisionRefs) link(canon(ref), "decision_refs", "private");
    const expected = thread.expectedResolution;
    if (expected?.book && isExternal(expected.book)) {
      ensureExternal(expected.book, { path: NARRATIVE_THREADS_FILE, field: `${field}.expected_resolution` });
      link(expected.book, "expected_resolution", after(expected.book), "cross_book");
    }
    if (expected?.chapter) {
      const target = canon(expected.chapter);
      if (isExternal(target)) {
        ensureExternal(target, { path: NARRATIVE_THREADS_FILE, field: `${field}.expected_resolution` });
        link(target, "expected_resolution", after(target), "cross_book");
      } else link(target, "expected_resolution", combine(visibility, after(target)), "promise");
    }
  });

  // The arcs and their stages.
  src.arcs.value.arcs.forEach((arc, arcIndex) => {
    const arcRef = `arc:${arc.id}`;
    if (!validRef(arcRef, `the arc ${arc.id}`)) return;
    const visibility = arcVisibility.get(arc.id) ?? "private";
    const field = `arcs[${arcIndex}]`;
    builder.node({ id: arcRef, kind: "arc", label: arc.title, scope: arc.scope, visibility, provenance: { path: NARRATIVE_ARCS_FILE, field }, attributes: { arcKind: arc.kind, ...(arc.shape ? { shape: arc.shape } : {}) } });
    arc.stages.forEach((stage, stageIndex) => {
      const target = canon(stage.target);
      const provenance = { path: NARRATIVE_ARCS_FILE, field: `${field}.stages[${stageIndex}]` };
      if (isExternal(target)) ensureExternal(target, provenance);
      if (!readRef(`${arcRef}/point:${stage.id}`).ref) return;
      const label = [stage.state, stage.change].filter(Boolean).join(" — ");
      builder.edge({ id: `${arcRef}/point:${stage.id}`, kind: "arc_stage", source: arcRef, target, via: arcRef, designStatus: stage.designStatus, proseStatus: stage.proseStatus, visibility: after(target), provenance, ...(label ? { label } : {}), attributes: { stage: stage.id, stageKind: stage.kind } });
    });
    const link = (target: string, fieldName: string, edgeVisibility: GraphVisibility, kind: GraphEdgeKind = "dependency", label?: string) =>
      builder.edge({ id: `${arcRef}>${kind}>${target}`, kind, source: arcRef, target, visibility: edgeVisibility, provenance: { path: NARRATIVE_ARCS_FILE, field: `${field}.${fieldName}` }, ...(label ? { label } : {}) });
    for (const ref of arc.subjectRefs) link(canon(ref), "subject_refs", visibility);
    for (const other of arc.relatedThreads) link(`thread:${other}`, "related_threads", combine(visibility, threadVisibility.get(other) ?? "private"));
    for (const item of arc.perBook) {
      if (!isExternal(item.book)) continue;
      ensureExternal(item.book, { path: NARRATIVE_ARCS_FILE, field: `${field}.per_book` });
      link(item.book, "per_book", after(item.book), "cross_book", item.state || undefined);
    }
  });

  // Who knows what: the propositions of the book, then the ones the ledgers of the secrets give.
  for (const { proposition, provenance } of registry.propositions) {
    const nodeRef = `knowledge:${proposition.id}`;
    if (!validRef(nodeRef, `the proposition ${proposition.id}`)) continue;
    const visibility = propositionVisibility.get(proposition.id) ?? "private";
    builder.node({ id: nodeRef, kind: "knowledge", label: proposition.statement, scope: "book", visibility, provenance, attributes: { truth: proposition.truth, visibility: proposition.visibility, ...(proposition.derived ? { derived: true } : {}) } });
    proposition.holders.forEach((holder, holderIndex) => {
      if (holder.who === READER_HOLDER) return;
      const from = holder.from ? canon(holder.from) : undefined;
      const until = holder.until ? canon(holder.until) : undefined;
      builder.edge({
        id: `${nodeRef}#${holderIndex}`,
        kind: "knowledge",
        source: canon(holder.who),
        target: nodeRef,
        visibility: combine(visibility, from ? after(from) : "public"),
        provenance: { path: provenance.path, field: `${provenance.field ?? ""}.holders[${holderIndex}]` },
        ...(holder.belief ? { label: holder.belief } : {}),
        attributes: { state: holder.state, ...(from ? { from } : {}), ...(until ? { until } : {}), ...(holder.certainty !== undefined ? { certainty: holder.certainty } : {}) },
      });
    });
    if (proposition.secretRef) {
      const secret = canon(proposition.secretRef);
      builder.edge({ id: `${nodeRef}>dependency>${secret}`, kind: "dependency", source: nodeRef, target: secret, visibility: combine(visibility, visibilityOf(secret)), provenance });
    }
  }

  // What causes what.
  for (const { link, provenance } of registry.links) {
    const cause = canon(link.cause);
    const effect = canon(link.effect);
    for (const ref of [cause, effect]) if (isExternal(ref)) ensureExternal(ref, provenance);
    if (!validRef(`causal:${link.id}`, `the causal link ${link.id}`)) continue;
    builder.edge({
      id: `causal:${link.id}`,
      kind: CAUSAL_EDGE_KINDS[link.kind],
      source: cause,
      target: effect,
      via: `causal:${link.id}`,
      visibility: combine(visibilityOf(cause), visibilityOf(effect)),
      provenance,
      ...(link.note ? { label: link.note } : {}),
      attributes: { necessary: link.necessary, ...(link.worldRule ? { worldRule: link.worldRule } : {}), ...(link.intentional ? { intentional: true } : {}), ...(link.derived ? { derived: true } : {}) },
    });
  }

  // The contracts of the chapters and of their planned scenes.
  const addContract = (entry: GraphOutlineSource, contract: NarrativeContract, contractRef: string, placeRef: string, field: string) => {
    if (!validRef(contractRef, `the contract of ${placeRef}`)) return;
    const visibility = after(placeRef);
    const provenance = { path: entry.path, field };
    builder.node({ id: contractRef, kind: "contract", label: contract.objective || `Contract of ${placeRef}`, scope: "book", visibility, provenance, attributes: { must: contract.must.length, mustNot: contract.mustNot.length, may: contract.may.length } });
    builder.edge({ id: `${contractRef}>contract>${placeRef}`, kind: "contract", source: contractRef, target: placeRef, via: contractRef, visibility, provenance });
    for (const [clause, items] of [["must", contract.must], ["must_not", contract.mustNot]] as const) {
      for (const item of items) for (const ref of item.refs) {
        const target = canon(ref);
        builder.edge({ id: `${contractRef}#${item.id}>${target}`, kind: "contract", source: contractRef, target, via: contractRef, visibility: combine(visibility, visibilityOf(target)), provenance: { path: entry.path, field: `${field}.${clause}` }, ...(item.text ? { label: item.text } : {}), attributes: { clause, requirement: item.id } });
      }
    }
    for (const ref of contract.refs) {
      const target = canon(ref);
      builder.edge({ id: `${contractRef}>about>${target}`, kind: "contract", source: contractRef, target, via: contractRef, visibility: combine(visibility, visibilityOf(target)), provenance: { path: entry.path, field: `${field}.refs` }, attributes: { clause: "ref" } });
    }
  };
  for (const entry of src.outline) {
    if (entry.contract) addContract(entry, entry.contract, contractGraphRef(entry.ref), entry.ref, "design.contract");
    entry.scenePlan.forEach((item, index) => {
      if (!item.contract) return;
      const resolution = resolveGraphRef(src, `${entry.ref}/scene:${item.id}`);
      if ((resolution.status !== "resolved" && resolution.status !== "legacy") || !resolution.canonical) return;
      addContract(entry, item.contract, contractGraphRef(entry.ref, resolution.canonical.slice("scene:".length)), resolution.canonical, `design.scene_plan[${index}].contract`);
    });
  }

  // The glossary.
  src.glossary.value.terms.forEach((term, termIndex) => {
    const nodeRef = `glossary:${term.id}`;
    if (!validRef(nodeRef, `the term ${term.id}`)) return;
    const target = term.refersTo ? canon(term.refersTo) : undefined;
    const visibility = target ? visibilityOf(target) : "public";
    const provenance = { path: NARRATIVE_GLOSSARY_FILE, field: `terms[${termIndex}]` };
    const translations: GraphAttributes = {};
    for (const [language, text] of Object.entries(term.translations ?? {})) translations[`translation.${language}`] = text;
    builder.node({ id: nodeRef, kind: "glossary", label: term.term, scope: term.scope, visibility, provenance, attributes: { termKind: term.kind, ...translations } });
    if (target) builder.edge({ id: `${nodeRef}>dependency>${target}`, kind: "dependency", source: nodeRef, target, visibility, provenance });
  });

  // The voices of the characters.
  for (const voice of src.voices) {
    const profile = voice.voice;
    const nodeRef = `voice:${voice.slug}`;
    if (!profile || !validRef(nodeRef, voice.path)) continue;
    const provenance = { path: voice.path, field: "voice" };
    const attributes: GraphAttributes = {};
    for (const key of ["register", "sentenceLength", "rhythm", "humor", "subtext", "underStress", "socialContext"] as const) {
      const value = profile[key];
      if (value) attributes[key] = value;
    }
    builder.node({ id: nodeRef, kind: "voice", label: `Voice of ${voice.name}`, scope: "book", visibility: "public", provenance, attributes });
    builder.edge({ id: `${nodeRef}>dependency>character:${voice.slug}`, kind: "dependency", source: nodeRef, target: `character:${voice.slug}`, visibility: "public", provenance });
    profile.evolution.forEach((step, index) => {
      const target = canon(step.from);
      builder.edge({ id: `${nodeRef}#${index}`, kind: "arc_stage", source: nodeRef, target, via: nodeRef, visibility: after(target), provenance: { path: voice.path, field: `voice.evolution[${index}]` }, label: step.change });
    });
  }

  return { nodes: builder.nodes, edges: builder.edges, problems: builder.problems };
}
