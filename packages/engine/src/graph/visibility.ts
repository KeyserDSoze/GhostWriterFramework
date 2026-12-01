import { readRef } from "../refs/refs.js";
import { truncate } from "../util/text.js";
import { READER_HOLDER } from "./knowledge.js";
import type { GraphEdge, GraphNode, GraphSources, GraphVisibility, NarrativeGraph } from "./model.js";
import { allNarrativePropositions, knowledgeHolderStateAt } from "./queries.js";
import { graphReadingOrder, isGraphPositionReached, secretRevealRef, type GraphPosition, type GraphReadingOrder } from "./resolve.js";

/**
 * What a viewer may see of the graph. The author sees everything; an agent sees everything too, or (`secrets: threshold`) only what a reader at its position
 * has read; a reader sees what is behind the point reached; the public sees only what is public. Filtering is in the data, not in an interface: what a viewer
 * may not see is not in the projection at all — the nodes, the edges and the labels that would reveal a secret beyond the position (the secret itself, the
 * reveals and payoffs ahead, the truth of a private proposition, what a red herring is, the title of a mystery not solved yet).
 */

export type GraphViewer =
  | { kind: "author" }
  | { kind: "agent"; secrets: "author" | "threshold"; position?: string; order?: GraphReadingOrder }
  | { kind: "reader"; position: string; order: GraphReadingOrder }
  | { kind: "public" };

/** Whether something with this visibility may be shown to a viewer at `at` (`undefined`: a viewer who has read nothing). */
export function isGraphVisible(visibility: GraphVisibility, at: GraphPosition | undefined, order: GraphReadingOrder): boolean {
  if (visibility === "public") return true;
  if (visibility === "private" || !at) return false;
  const where = order.position(visibility.slice("after:".length));
  return where !== undefined && isGraphPositionReached(where, at);
}

function copyGraph(graph: NarrativeGraph): NarrativeGraph {
  return {
    nodes: graph.nodes.map((node) => ({ ...node, provenance: { ...node.provenance }, ...(node.attributes ? { attributes: { ...node.attributes } } : {}) })),
    edges: graph.edges.map((edge) => ({ ...edge, provenance: { ...edge.provenance }, ...(edge.attributes ? { attributes: { ...edge.attributes } } : {}) })),
    problems: [...graph.problems],
  };
}

const NEUTRAL_KIND = "clue" as const;

/**
 * The graph as a viewer may see it. For a reader (and an agent at the threshold): only what is behind the position; a mystery whose secret is not revealed
 * keeps a neutral title (`Thread <id>`) and its points lose their labels; a red herring is a clue until the thread is solved; how a thread or an arc ends
 * (its status, outcome, shape) waits for its payoff or its last stage; a proposition shows its truth only when the reader knows it, and who believes or
 * lies about it only then; a secret appears with its reveal.
 */
export function projectGraph(graph: NarrativeGraph, sources: GraphSources, viewer: GraphViewer): NarrativeGraph {
  if (viewer.kind === "author" || (viewer.kind === "agent" && viewer.secrets === "author")) return copyGraph(graph);
  const order = (viewer.kind === "reader" || viewer.kind === "agent" ? viewer.order : undefined) ?? graphReadingOrder(sources);
  const position = viewer.kind === "reader" || viewer.kind === "agent" ? viewer.position : undefined;
  const at = position ? order.position(position) : undefined;
  const sees = (visibility: GraphVisibility) => isGraphVisible(visibility, at, order);

  const nodeIds = new Set(graph.nodes.map((node) => node.id));
  const visible = new Set(graph.nodes.filter((node) => sees(node.visibility)).map((node) => node.id));
  const known = new Set<string>();
  if (at) for (const proposition of allNarrativePropositions(sources)) if (knowledgeHolderStateAt(sources, proposition, READER_HOLDER, at, order).current?.state === "knows") known.add(proposition.id);

  const threads = new Map(sources.threads.value.threads.map((thread) => [`thread:${thread.id}`, thread]));
  const payoffSeen = new Set<string>();
  for (const edge of graph.edges) if (edge.via && threads.has(edge.via) && (edge.kind === "payoff" || edge.kind === "reveal") && edge.role !== "partial_payoff" && sees(edge.visibility)) payoffSeen.add(edge.via);
  const solved = (threadRef: string): boolean => {
    const thread = threads.get(threadRef);
    if (!thread) return false;
    if (thread.secretRef) {
      const slug = readRef(thread.secretRef).ref?.segments[0]?.id;
      const reveal = slug ? secretRevealRef(sources, slug) : undefined;
      return reveal ? sees(`after:${reveal}`) : false;
    }
    return payoffSeen.has(threadRef);
  };
  const mystery = (threadRef: string) => {
    const thread = threads.get(threadRef);
    return Boolean(thread && (thread.kind === "mystery" || thread.secretRef));
  };
  // A point is one record for every thread it belongs to: what one of them hides, all of them hide.
  const pointThreads = new Map<string, string[]>();
  for (const thread of sources.threads.value.threads) for (const point of thread.points) pointThreads.set(point.id, [`thread:${thread.id}`, ...point.threads.map((other) => `thread:${other}`)]);
  // The shape of an arc says how it ends: only once every stage of it is read.
  const stagesOf = new Map<string, GraphEdge[]>();
  for (const edge of graph.edges) {
    if (edge.kind !== "arc_stage" || !edge.via) continue;
    const list = stagesOf.get(edge.via);
    if (list) list.push(edge);
    else stagesOf.set(edge.via, [edge]);
  }
  const arcRead = (arcRef: string): boolean => {
    const stages = stagesOf.get(arcRef) ?? [];
    return stages.length > 0 && stages.every((edge) => sees(edge.visibility));
  };

  const nodes: GraphNode[] = [];
  for (const node of graph.nodes) {
    if (!visible.has(node.id)) continue;
    const copy: GraphNode = { ...node, provenance: { ...node.provenance }, ...(node.attributes ? { attributes: { ...node.attributes } } : {}) };
    if (node.kind === "thread" && !solved(node.id)) {
      if (mystery(node.id)) copy.label = `Thread ${node.id.slice("thread:".length)}`;
      // How it ends (resolved, subverted…) is not said before its payoff is.
      if (copy.attributes) {
        delete copy.attributes.status;
        delete copy.attributes.outcome;
      }
    }
    if (node.kind === "arc" && copy.attributes && !arcRead(node.id)) delete copy.attributes.shape;
    if (node.kind === "knowledge" && copy.attributes && !known.has(node.id.slice("knowledge:".length))) delete copy.attributes.truth;
    nodes.push(copy);
  }

  const edges: GraphEdge[] = [];
  for (const edge of graph.edges) {
    if (!sees(edge.visibility)) continue;
    if ((nodeIds.has(edge.source) && !visible.has(edge.source)) || (nodeIds.has(edge.target) && !visible.has(edge.target))) continue;
    // Who believes, lies about or ignores a proposition says what its truth is: only once the viewer knows it.
    if (edge.kind === "knowledge" && !known.has(edge.target.slice("knowledge:".length))) continue;
    const copy: GraphEdge = { ...edge, provenance: { ...edge.provenance }, ...(edge.attributes ? { attributes: { ...edge.attributes } } : {}) };
    const via = edge.via && threads.has(edge.via) ? edge.via : undefined;
    if (via) {
      const point = typeof edge.attributes?.point === "string" ? edge.attributes.point : undefined;
      const owners = (point ? pointThreads.get(point) : undefined) ?? [via];
      if (edge.kind === "red_herring" && owners.some((owner) => !solved(owner))) {
        copy.kind = NEUTRAL_KIND;
        copy.role = NEUTRAL_KIND;
        delete copy.label;
      }
      if (owners.some((owner) => mystery(owner) && !solved(owner))) delete copy.label;
    }
    edges.push(copy);
  }
  return { nodes, edges, problems: [] };
}

/**
 * The projection of the graph for a viewer as plain text for a prompt: the threads with their points in reading order, the arcs with their stages, what is
 * known, what causes what. Only what the projection holds, within `maxChars`.
 */
export function projectGraphText(graph: NarrativeGraph, sources: GraphSources, viewer: GraphViewer, options: { maxChars?: number } = {}): string {
  const projected = projectGraph(graph, sources, viewer);
  const order = (viewer.kind === "reader" || viewer.kind === "agent" ? viewer.order : undefined) ?? graphReadingOrder(sources);
  const labels = new Map(projected.nodes.map((node) => [node.id, node.label]));
  const name = (ref: string) => labels.get(ref) ?? ref;
  const sorted = (edges: GraphEdge[]) =>
    edges
      .map((edge) => ({ edge, at: order.position(edge.target) }))
      .sort((left, right) => (left.at && right.at ? left.at.book - right.at.book || left.at.chapter - right.at.chapter || (left.at.scene ?? 0) - (right.at.scene ?? 0) : left.at ? -1 : right.at ? 1 : 0) || (left.edge.id < right.edge.id ? -1 : 1))
      .map((entry) => entry.edge);
  const lines: string[] = [];
  const threads = projected.nodes.filter((node) => node.kind === "thread");
  if (threads.length) lines.push("THREADS");
  for (const thread of threads) {
    lines.push(`- «${thread.label}» (${thread.attributes?.threadKind ?? "thread"}, ${thread.attributes?.status ?? "open"})`);
    for (const edge of sorted(projected.edges.filter((entry) => entry.via === thread.id && entry.role))) lines.push(`  - ${edge.kind} in ${name(edge.target)}${edge.label ? `: ${edge.label}` : ""}`);
  }
  const arcs = projected.nodes.filter((node) => node.kind === "arc");
  if (arcs.length) lines.push("ARCS");
  for (const arc of arcs) {
    lines.push(`- «${arc.label}»`);
    for (const edge of sorted(projected.edges.filter((entry) => entry.via === arc.id && entry.kind === "arc_stage"))) lines.push(`  - ${name(edge.target)}${edge.label ? `: ${edge.label}` : ""}`);
  }
  const knowledge = projected.nodes.filter((node) => node.kind === "knowledge");
  if (knowledge.length) lines.push("KNOWLEDGE");
  for (const node of knowledge) {
    const truth = node.attributes?.truth;
    lines.push(`- «${node.label}»${truth === undefined ? "" : truth === "unknown" ? " (left unknown)" : truth ? " (true)" : " (false)"}`);
    for (const edge of projected.edges.filter((entry) => entry.kind === "knowledge" && entry.target === node.id)) lines.push(`  - ${name(edge.source)}: ${edge.attributes?.state ?? ""}${edge.label ? ` (${edge.label})` : ""}`);
  }
  const causes = projected.edges.filter((edge) => edge.id.startsWith("causal:"));
  if (causes.length) lines.push("CAUSES");
  for (const edge of causes) lines.push(`- ${name(edge.source)} ${edge.kind} ${name(edge.target)}${edge.label ? `: ${edge.label}` : ""}`);
  return truncate(lines.join("\n"), options.maxChars ?? 6000);
}
