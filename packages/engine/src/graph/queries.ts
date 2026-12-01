import { canonSlug } from "../book/paths.js";
import { formatRef, readRef } from "../refs/refs.js";
import type { NarrativeContract, ScenePlanItem } from "./contracts.js";
import { READER_HOLDER, type KnowledgeHolder, type KnowledgeState, type KnowledgeTruth, type NarrativeProposition } from "./knowledge.js";
import { GRAPH_DEPTH_MAX, graphPage, type GraphEdge, type GraphPage, type GraphPageOptions, type GraphSources, type NarrativeGraph } from "./model.js";
import { graphRegistry } from "./registry.js";
import { canonicalGraphRef, compareGraphPositions, graphReadingOrder, isGraphPositionReached, resolveGraphRef, secretRevealRef, type GraphPosition, type GraphReadingOrder } from "./resolve.js";
import { PAYOFF_POINT_ROLES, isActiveNarrativePoint, type NarrativeThread, type NarrativeThreadKind, type NarrativeThreadPoint, type NarrativeThreadPriority, type NarrativeThreadStatus } from "./threads.js";
import type { VoiceEvolution } from "./voices.js";

/**
 * What the graph answers: what leads to a chapter and what depends on it, what a scene must do and must not know, what is still open (and what is deferred
 * to a later book or left open on purpose), who knows what at a point of the book, where a character stands. Every list is a page (`GRAPH_PAGE_MAX` at
 * most) and every traversal stops at `GRAPH_DEPTH_MAX`.
 */

/** Whether an edge is a point of a thread. */
export function isThreadPointEdge(edge: GraphEdge): boolean {
  return Boolean(edge.role) && Boolean(edge.via?.startsWith("thread:"));
}

const byId = (left: GraphEdge, right: GraphEdge) => (left.id < right.id ? -1 : left.id > right.id ? 1 : 0);

/** The threads of a chapter (`chapterThreads`). */
export interface ChapterThreads {
  /** The earlier points of the threads the chapter touches: what leads here. */
  incoming: GraphPage<GraphEdge>;
  /** The points on the chapter or on its scenes: what it plants, recalls or pays off. */
  here: GraphPage<GraphEdge>;
  /** The later points of those threads: what depends on this chapter. */
  outgoing: GraphPage<GraphEdge>;
}

/** The threads of a chapter, in reading order: the points that lead to it, the ones on it, and the ones that come after it. */
export function chapterThreads(graph: NarrativeGraph, chapterRef: string, order: GraphReadingOrder, page: GraphPageOptions = {}): ChapterThreads {
  const at = order.position(chapterRef);
  if (!at) return { incoming: graphPage([], page), here: graphPage([], page), outgoing: graphPage([], page) };
  const placed = graph.edges.filter(isThreadPointEdge).map((edge) => ({ edge, at: order.position(edge.target) })).filter((entry): entry is { edge: GraphEdge; at: GraphPosition } => entry.at !== undefined);
  const inChapter = (position: GraphPosition) => position.book === at.book && !position.external && position.chapter === at.chapter;
  const here = placed.filter((entry) => inChapter(entry.at));
  const threads = new Set(here.map((entry) => entry.edge.via));
  const related = placed.filter((entry) => threads.has(entry.edge.via) && !inChapter(entry.at));
  const sorted = (list: Array<{ edge: GraphEdge; at: GraphPosition }>) => list.sort((left, right) => compareGraphPositions(left.at, right.at) || byId(left.edge, right.edge)).map((entry) => entry.edge);
  return {
    incoming: graphPage(sorted(related.filter((entry) => compareGraphPositions(entry.at, at) < 0)), page),
    here: graphPage(sorted(here), page),
    outgoing: graphPage(sorted(related.filter((entry) => compareGraphPositions(entry.at, at) > 0)), page),
  };
}

/** The edges around a node (`incomingOutgoing`). */
export interface GraphNeighbourhood {
  ref: string;
  depth: number;
  /** The edges that lead to the reference, up to `depth` steps back. */
  incoming: GraphPage<GraphEdge>;
  /** The edges that leave it, up to `depth` steps ahead. */
  outgoing: GraphPage<GraphEdge>;
}

/** The edges around a node: what leads to it and what leaves it, `depth` steps away at most (1 by default, `GRAPH_DEPTH_MAX` at most), in the graph's order. */
export function incomingOutgoing(graph: NarrativeGraph, ref: string, options: { depth?: number; page?: GraphPageOptions } = {}): GraphNeighbourhood {
  const reading = readRef(ref);
  const start = reading.ref ? formatRef(reading.ref) : ref.trim();
  const depth = Math.min(GRAPH_DEPTH_MAX, Math.max(1, Math.floor(Number.isFinite(options.depth) ? (options.depth as number) : 1)));
  const bySource = new Map<string, GraphEdge[]>();
  const byTarget = new Map<string, GraphEdge[]>();
  const index = (map: Map<string, GraphEdge[]>, key: string, edge: GraphEdge) => {
    const list = map.get(key);
    if (list) list.push(edge);
    else map.set(key, [edge]);
  };
  for (const edge of graph.edges) {
    index(bySource, edge.source, edge);
    index(byTarget, edge.target, edge);
  }
  const walk = (index: Map<string, GraphEdge[]>, next: (edge: GraphEdge) => string): Set<GraphEdge> => {
    const found = new Set<GraphEdge>();
    const seen = new Set([start]);
    let frontier = [start];
    for (let level = 0; level < depth && frontier.length; level += 1) {
      const following: string[] = [];
      for (const node of frontier) {
        for (const edge of index.get(node) ?? []) {
          found.add(edge);
          const other = next(edge);
          if (!seen.has(other)) {
            seen.add(other);
            following.push(other);
          }
        }
      }
      frontier = following;
    }
    return found;
  };
  const outgoing = walk(bySource, (edge) => edge.target);
  const incoming = walk(byTarget, (edge) => edge.source);
  return {
    ref: start,
    depth,
    incoming: graphPage(graph.edges.filter((edge) => incoming.has(edge)), options.page),
    outgoing: graphPage(graph.edges.filter((edge) => outgoing.has(edge)), options.page),
  };
}

// ─── Open threads ───────────────────────────────────────────────────────────

/** Where a thread stands as to its end: closed (resolved, dropped), paid in this book, unresolved, deferred (to a later book, or with a reason), intentional. */
export interface ThreadResolution {
  state: "closed" | "paid" | "unresolved" | "deferred" | "intentional";
  /** Why, in English. */
  reason: string;
}

function isExternalTo(ref: string, own: string | undefined): boolean {
  const scope = readRef(ref).ref?.scope;
  return Boolean(scope) && !(scope?.kind === "book" && own && scope.id === own);
}

/** The points of a thread that count in the design: its own and the ones of other threads it shares. */
export function activeThreadPoints(sources: GraphSources, thread: NarrativeThread): NarrativeThreadPoint[] {
  const shared = graphRegistry(sources).sharedPoints.get(thread.id) ?? [];
  return [...thread.points, ...shared].filter(isActiveNarrativePoint);
}

/**
 * Where a thread stands as to its end. Open threads lacking a payoff in this book are unresolved, except the promises meant to close in a later book
 * (`expected_resolution.book` another book, or a payoff planned there, or `status: deferred` with a reason) and the ones left open on purpose
 * (`intentional_open`, `outcome: open_intentional`): the end of book 1 is no error for a promise of book 4.
 */
export function threadResolution(sources: GraphSources, thread: NarrativeThread, options: { bookUid?: string; lastChapter?: number; order?: GraphReadingOrder } = {}): ThreadResolution {
  if (thread.status === "resolved" || thread.status === "dropped") return { state: "closed", reason: `the thread is ${thread.status}` };
  const order = options.order ?? graphReadingOrder(sources);
  const own = options.bookUid ?? sources.uidIndex.bookUid;
  const payoffs = activeThreadPoints(sources, thread).filter((point) => PAYOFF_POINT_ROLES.includes(point.role));
  const local = payoffs.filter((point) => {
    if (isExternalTo(point.target, own)) return false;
    const at = order.position(canonicalGraphRef(sources, point.target));
    return at !== undefined && (options.lastChapter === undefined || at.chapter <= options.lastChapter);
  });
  if (local.length) return { state: "paid", reason: "it is paid off in this book" };
  if (thread.intentionalOpen) return { state: "intentional", reason: `it is left open on purpose: ${thread.intentionalOpen.reason}` };
  if (thread.outcome === "open_intentional") return { state: "intentional", reason: `it is left open on purpose${thread.outcomeReason ? `: ${thread.outcomeReason}` : ""}` };
  const expected = thread.expectedResolution;
  if (expected?.book && isExternalTo(expected.book, own)) return { state: "deferred", reason: `it is meant to close in ${expected.book}` };
  if (expected?.chapter && isExternalTo(expected.chapter, own)) return { state: "deferred", reason: `it is meant to close in ${expected.chapter}` };
  const elsewhere = payoffs.find((point) => isExternalTo(point.target, own));
  if (elsewhere) return { state: "deferred", reason: `its payoff is planned in another book (${elsewhere.target})` };
  if (thread.status === "deferred") return thread.outcomeReason ? { state: "deferred", reason: `it is deferred: ${thread.outcomeReason}` } : { state: "unresolved", reason: "it is deferred without a reason" };
  if (payoffs.length) return { state: "unresolved", reason: options.lastChapter !== undefined ? "its payoff is beyond the last chapter of the book" : "its payoff names no chapter of the book" };
  return { state: "unresolved", reason: "it has no payoff" };
}

/** A thread still open, and why. */
export interface UnresolvedThread {
  id: string;
  title: string;
  kind: NarrativeThreadKind;
  priority: NarrativeThreadPriority;
  status: NarrativeThreadStatus;
  reason: string;
}

/** The open threads of the book, apart from the deferred and the intentional ones. */
export interface UnresolvedThreads {
  /** Open, and no payoff in this book. */
  unresolved: GraphPage<UnresolvedThread>;
  /** Meant to close in a later book, or deferred with a reason. */
  deferred: GraphPage<UnresolvedThread>;
  /** Left open on purpose. */
  intentional: GraphPage<UnresolvedThread>;
}

/** The threads of the book that are still open, apart from the ones deferred to a later book and the ones left open on purpose (`threadResolution`). */
export function unresolvedThreads(sources: GraphSources, options: { bookUid?: string; lastChapter?: number; order?: GraphReadingOrder; page?: GraphPageOptions } = {}): UnresolvedThreads {
  const order = options.order ?? graphReadingOrder(sources);
  const lists: Record<"unresolved" | "deferred" | "intentional", UnresolvedThread[]> = { unresolved: [], deferred: [], intentional: [] };
  for (const thread of sources.threads.value.threads) {
    const resolution = threadResolution(sources, thread, { ...options, order });
    if (resolution.state === "closed" || resolution.state === "paid") continue;
    lists[resolution.state].push({ id: thread.id, title: thread.title, kind: thread.kind, priority: thread.priority, status: thread.status, reason: resolution.reason });
  }
  return { unresolved: graphPage(lists.unresolved, options.page), deferred: graphPage(lists.deferred, options.page), intentional: graphPage(lists.intentional, options.page) };
}

// ─── Who knows what ─────────────────────────────────────────────────────────

/** Every proposition: the book's, then the ones the ledgers of the secrets give. */
export function allNarrativePropositions(sources: GraphSources): NarrativeProposition[] {
  return graphRegistry(sources).propositions.map((entry) => entry.proposition);
}

function holderKey(sources: GraphSources, who: string): string {
  return who.trim().toLowerCase() === READER_HOLDER ? READER_HOLDER : canonicalGraphRef(sources, who);
}

/** The state of one holder about one proposition at a position: the entry that holds there (the one that started last), and the next one ahead. */
export function knowledgeHolderStateAt(sources: GraphSources, proposition: NarrativeProposition, who: string, at: GraphPosition | undefined, order: GraphReadingOrder): { current?: KnowledgeHolder; next?: KnowledgeHolder } {
  const subject = holderKey(sources, who);
  let current: { holder: KnowledgeHolder; from?: GraphPosition } | undefined;
  let next: { holder: KnowledgeHolder; from: GraphPosition } | undefined;
  for (const holder of proposition.holders) {
    if (holderKey(sources, holder.who) !== subject) continue;
    const from = holder.from ? order.position(canonicalGraphRef(sources, holder.from)) : undefined;
    if (holder.from && !from) continue;
    const started = !from || (at !== undefined && isGraphPositionReached(from, at));
    const until = holder.until ? order.position(canonicalGraphRef(sources, holder.until)) : undefined;
    const ended = until !== undefined && at !== undefined && isGraphPositionReached(until, at);
    if (started && !ended) {
      if (!current || !current.from || (from && compareGraphPositions(from, current.from) >= 0)) current = { holder, ...(from ? { from } : {}) };
    } else if (!started && from && (!next || compareGraphPositions(from, next.from) < 0)) next = { holder, from };
  }
  return { ...(current ? { current: current.holder } : {}), ...(next ? { next: next.holder } : {}) };
}

/** Where a holder stands about one proposition at a position (`knowledgeAt`). */
export interface KnowledgeAtEntry {
  proposition: string;
  statement: string;
  state: KnowledgeState;
  belief?: string;
  certainty?: number;
  source?: string;
  /** From where the holder is in this state. */
  since?: string;
  /** The truth, only when the holder knows it. */
  truth?: KnowledgeTruth;
  secretRef?: string;
  derived?: true;
}

/**
 * What a holder (`reader` or `character:<slug>`) knows, suspects, believes or ignores at a position of the book, proposition by proposition (the book's and the
 * ones of the secrets' ledgers): the truth only when the holder knows it. Propositions the holder has no state about are left out, unless `includeUnknown`.
 */
export function knowledgeAt(sources: GraphSources, who: string, position: string, order: GraphReadingOrder, options: { page?: GraphPageOptions; includeUnknown?: boolean } = {}): GraphPage<KnowledgeAtEntry> {
  const at = order.position(position);
  const entries: KnowledgeAtEntry[] = [];
  for (const proposition of allNarrativePropositions(sources)) {
    const { current } = knowledgeHolderStateAt(sources, proposition, who, at, order);
    if (!current && !options.includeUnknown) continue;
    const state: KnowledgeState = current?.state ?? "ignores";
    if (state === "ignores" && !options.includeUnknown) continue;
    entries.push({
      proposition: proposition.id,
      statement: proposition.statement,
      state,
      ...(current?.belief ? { belief: current.belief } : {}),
      ...(current?.certainty !== undefined ? { certainty: current.certainty } : {}),
      ...(current?.source ? { source: current.source } : {}),
      ...(current?.from ? { since: current.from } : {}),
      ...(state === "knows" ? { truth: proposition.truth } : {}),
      ...(proposition.secretRef ? { secretRef: proposition.secretRef } : {}),
      ...(proposition.derived ? { derived: true as const } : {}),
    });
  }
  return graphPage(entries, options.page);
}

/** A stage of an arc, as a query gives it. */
export interface ArcStageSummary {
  id: string;
  kind: string;
  state: string;
  change: string;
  target: string;
}

/** Where a character stands in one of its arcs. */
export interface CharacterArcState {
  arc: string;
  title: string;
  /** The last stage reached. */
  stage?: ArcStageSummary;
  /** The next stage ahead. */
  next?: ArcStageSummary;
}

/** Where a character stands at a position (`characterStateAt`). */
export interface CharacterStateAt {
  character: string;
  arcs: GraphPage<CharacterArcState>;
  knowledge: GraphPage<KnowledgeAtEntry>;
  /** The changes of the character's voice reached so far. */
  voice: VoiceEvolution[];
}

/** Where a character stands at a position: the stage of each of its arcs (and the next one), what it knows, and how its voice has changed so far. */
export function characterStateAt(sources: GraphSources, characterRef: string, position: string, order: GraphReadingOrder = graphReadingOrder(sources), options: { page?: GraphPageOptions } = {}): CharacterStateAt {
  const character = canonicalGraphRef(sources, characterRef);
  const at = order.position(position);
  const reached = (ref: string) => {
    const where = order.position(canonicalGraphRef(sources, ref));
    return where !== undefined && at !== undefined && isGraphPositionReached(where, at);
  };
  const arcs: CharacterArcState[] = [];
  for (const arc of sources.arcs.value.arcs) {
    if (!arc.subjectRefs.some((ref) => canonicalGraphRef(sources, ref) === character)) continue;
    const stages = arc.stages
      .filter(isActiveNarrativePoint)
      .map((stage) => ({ stage, where: order.position(canonicalGraphRef(sources, stage.target)) }))
      .filter((entry): entry is { stage: typeof entry.stage; where: GraphPosition } => entry.where !== undefined)
      .sort((left, right) => compareGraphPositions(left.where, right.where));
    const summary = (entry: (typeof stages)[number]): ArcStageSummary => ({ id: entry.stage.id, kind: entry.stage.kind, state: entry.stage.state, change: entry.stage.change, target: entry.stage.target });
    const done = stages.filter((entry) => at !== undefined && isGraphPositionReached(entry.where, at));
    const ahead = stages.find((entry) => !done.includes(entry));
    arcs.push({ arc: arc.id, title: arc.title, ...(done.length ? { stage: summary(done[done.length - 1]) } : {}), ...(ahead ? { next: summary(ahead) } : {}) });
  }
  const slug = readRef(character).ref?.segments[0]?.id;
  const voice = sources.voices.find((entry) => entry.slug === slug)?.voice?.evolution.filter((step) => reached(step.from)) ?? [];
  return { character, arcs: graphPage(arcs, options.page), knowledge: knowledgeAt(sources, character, position, order, { page: options.page }), voice };
}

// ─── What a scene must do ───────────────────────────────────────────────────

/** What a holder does not know at a scene, and must not act on: its state there, and where it changes. */
export interface KnowledgeLimit {
  who: string;
  proposition: string;
  statement: string;
  state: KnowledgeState;
  /** Where the holder's state changes next. */
  until?: string;
}

/** What a scene must do and must not reveal (`sceneObligations`). */
export interface SceneObligations {
  scene: string;
  chapter?: string;
  /** The scene's entry of the chapter's plan. */
  plan?: ScenePlanItem;
  /** The scene's own contract. */
  contract?: NarrativeContract;
  /** The contract of its chapter. */
  chapterContract?: NarrativeContract;
  /** The points of the threads on the scene, and on its chapter as a whole. */
  points: GraphPage<GraphEdge>;
  chapterPoints: GraphPage<GraphEdge>;
  /** What the characters of the scene and the reader do not know yet there. */
  limits: GraphPage<KnowledgeLimit>;
  /** The secrets not revealed yet at the scene: nothing in it may reveal them. */
  secrets: GraphPage<{ slug: string; title: string; revealChapter?: number }>;
}

function normalizeName(value: string): string {
  return value.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " ").trim().toLowerCase();
}

/** A character as a design names it: a reference, or a name (its canon entry when a name, an alias or a first name matches, else the slug of the name). */
export function graphCharacterRef(sources: GraphSources, value: string): string | undefined {
  const text = value.trim();
  if (!text) return undefined;
  const reading = readRef(text);
  if (reading.ref) return reading.ref.segments[0]?.kind === "character" && !reading.ref.scope ? formatRef(reading.ref) : undefined;
  const wanted = normalizeName(text);
  const characters = sources.canon.filter((entry) => entry.kind === "character");
  const names = (entry: (typeof characters)[number]) => [entry.name, ...entry.aliases, entry.slug].map(normalizeName);
  const match = characters.find((entry) => names(entry).includes(wanted)) ?? characters.find((entry) => names(entry).some((name) => name.split(" ")[0] === wanted));
  return match ? `character:${match.slug}` : `character:${canonSlug("character", text)}`;
}

/**
 * What a scene must do and must not reveal: its plan and contract, the contract of its chapter (must, must not, may), the points of the threads on it, what
 * its characters and the reader do not know yet there, and the secrets not revealed yet. Every list is a page (`page` for all of them).
 */
export function sceneObligations(sources: GraphSources, graph: NarrativeGraph, sceneRef: string, order?: GraphReadingOrder, page: GraphPageOptions = {}): SceneObligations {
  const readingOrder = order ?? graphReadingOrder(sources);
  const resolution = resolveGraphRef(sources, sceneRef);
  const scene = resolution.canonical ?? canonicalGraphRef(sources, sceneRef);
  const chapter = resolution.chapter;
  const entry = chapter ? graphRegistry(sources).outlineByNumber.get(chapter.number) : undefined;
  const chapterRef = entry?.ref ?? (chapter ? canonicalGraphRef(sources, `chapter:${chapter.uid ?? chapter.number}`) : undefined);
  const sceneId = resolution.scene?.uid ?? resolution.planned?.item.id;
  const plan = sceneId ? entry?.scenePlan.find((item) => item.id === sceneId) : undefined;
  const at = readingOrder.position(scene);

  const points = graph.edges.filter((edge) => isThreadPointEdge(edge) && edge.target === scene).sort(byId);
  const chapterPoints = chapterRef ? graph.edges.filter((edge) => isThreadPointEdge(edge) && edge.target === chapterRef).sort(byId) : [];

  const present = new Set<string>();
  const names = plan ? [...(plan.pov ? [plan.pov] : []), ...plan.dialogueIntents.flatMap((intent) => intent.speakers)] : [...(entry?.pov ?? []), ...(entry?.characters ?? [])];
  for (const name of names) {
    const ref = graphCharacterRef(sources, name);
    if (ref) present.add(ref);
  }
  const limits: KnowledgeLimit[] = [];
  for (const who of [...present, READER_HOLDER]) {
    for (const proposition of allNarrativePropositions(sources)) {
      const { current, next } = knowledgeHolderStateAt(sources, proposition, who, at, readingOrder);
      if (current?.state === "knows" || current?.state === "lies_about") continue;
      if (!current && !next) continue;
      limits.push({ who, proposition: proposition.id, statement: proposition.statement, state: current?.state ?? "ignores", ...(next?.from ? { until: canonicalGraphRef(sources, next.from) } : {}) });
    }
  }

  const secrets: Array<{ slug: string; title: string; revealChapter?: number }> = [];
  for (const secret of sources.secrets) {
    const reveal = secretRevealRef(sources, secret.slug);
    const where = reveal ? readingOrder.position(reveal) : undefined;
    if (where && at && isGraphPositionReached(where, at)) continue;
    secrets.push({ slug: secret.slug, title: secret.title, ...(where ? { revealChapter: where.chapter } : {}) });
  }

  return {
    scene,
    ...(chapterRef ? { chapter: chapterRef } : {}),
    ...(plan ? { plan } : {}),
    ...(plan?.contract ? { contract: plan.contract } : {}),
    ...(entry?.contract ? { chapterContract: entry.contract } : {}),
    points: graphPage(points, page),
    chapterPoints: graphPage(chapterPoints, page),
    limits: graphPage(limits, page),
    secrets: graphPage(secrets, page),
  };
}
