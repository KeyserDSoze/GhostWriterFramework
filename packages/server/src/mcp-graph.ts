import {
  ARC_STAGE_KINDS,
  CAUSAL_LINK_KINDS,
  GRAPH_DEPTH_MAX,
  GRAPH_PAGE_DEFAULT,
  GraphDeltaError,
  KNOWLEDGE_STATES,
  KNOWLEDGE_VISIBILITIES,
  NARRATIVE_ARC_KINDS,
  NARRATIVE_ARC_SCOPES,
  NARRATIVE_ARCS_FILE,
  NARRATIVE_CAUSALITY_FILE,
  NARRATIVE_DESIGN_STATUSES,
  NARRATIVE_GLOSSARY_FILE,
  NARRATIVE_KNOWLEDGE_FILE,
  NARRATIVE_THREAD_KINDS,
  NARRATIVE_THREAD_OUTCOMES,
  NARRATIVE_THREAD_PRIORITIES,
  NARRATIVE_THREAD_STATUSES,
  NARRATIVE_THREADS_FILE,
  THREAD_POINT_ROLES,
  analyzeNarrativeImpact,
  applyGraphDelta,
  buildNarrativeGraph,
  canonicalChapterRef,
  canonicalGraphRef,
  canonicalSceneRef,
  changeSetItemsFromChanges,
  chapterThreads,
  checkNarrativeGraph,
  createChangeSet,
  graphReadingOrder,
  incomingOutgoing,
  isGraphVisible,
  loadGraphSources,
  migrateLegacyThreadsFile,
  needsThreadsMigration,
  newArcStage,
  newCausalLink,
  newNarrativeArc,
  newNarrativeProposition,
  newNarrativeThread,
  newThreadPoint,
  projectGraph,
  projectGraphText,
  readNarrativeThreads,
  readRef,
  sceneObligations,
  validateChangeSet,
  validateGraphDelta,
  type ArcStageKind,
  type BookFileChange,
  type CausalLink,
  type CausalLinkKind,
  type GraphDelta,
  type GraphDeltaFiles,
  type GraphEdge,
  type GraphPage,
  type GraphReadingOrder,
  type GraphSources,
  type GraphViewer,
  type KnowledgeHolder,
  type KnowledgeState,
  type KnowledgeTruth,
  type KnowledgeVisibility,
  type NarrativeArc,
  type NarrativeArcKind,
  type NarrativeArcScope,
  type NarrativeChange,
  type NarrativeDesignStatus,
  type NarrativeGraph,
  type NarrativeProposition,
  type NarrativeProseStatus,
  type NarrativeThread,
  type NarrativeThreadKind,
  type NarrativeThreadOutcome,
  type NarrativeThreadPatch,
  type NarrativeThreadPoint,
  type NarrativeThreadPriority,
  type NarrativeThreadStatus,
  type ThreadPointPatch,
  type ThreadPointRole,
  type ThreadsMigrationReport,
} from "narrarium-engine";
import { asInteger, asString, conflictError, DEFAULT_PAGE_CHARACTERS, expectedHashOf, json, offsetProperty, pageList, pageProperty, pageText, shorten, ToolError, withText, type McpTool, type ToolContext } from "./mcp-kit.js";
import { boolean, choice, integer, list, nullable, shape, string, type JsonSchema } from "./mcp-schema.js";

/**
 * The tools of the narrative network (the engine's Narrative Graph: threads and their points, arcs, who knows what, what causes what, the contracts of the
 * chapters), the same contracts as the app: `read_network` reads it, `check_network` gives the findings of its deterministic checks, `network_impact`
 * says what a change touches, and `edit_network` (the only tool that writes the network) validates a change with the engine and commits it whole.
 *
 * Who sees what. The server's permission model gives every client of a book `read`, and the owner gives it knowing that a client reads the secrets when it
 * asks for them by name (`read_canon_entry`, `read_file`, `search_book` with `includeSecrets`); no tool volunteers them. The network follows the same rule:
 * by default every answer is the engine's projection for an agent at the threshold (`secrets: "threshold"`, the agent viewer of `projectGraph`) at a
 * position (the last written chapter unless the call says another one): what a reader who has read up to there knows, and nothing beyond — no secret
 * before its reveal, no reveal or payoff ahead, no title or label of a mystery not solved yet, no truth of a proposition the reader does not know. The
 * findings of the checks and the items of an impact are shown in that view only when none of what they name is hidden or renamed by the projection, and
 * the rest is counted. The author's whole network is given only on that explicit request (`secrets: "author"`), with the warning that goes with the
 * secrets, exactly as the other tools give a secret only when it is asked for.
 */

const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const;
/** It adds, changes and (only when told) removes what the delta names: never anything else. */
const EDIT = { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false } as const;

/** The files the network is kept in (and the glossary, which it reads): what `read_network` gives the hashes of. */
const NETWORK_FILES = [NARRATIVE_THREADS_FILE, NARRATIVE_ARCS_FILE, NARRATIVE_CAUSALITY_FILE, NARRATIVE_KNOWLEDGE_FILE, NARRATIVE_GLOSSARY_FILE] as const;
/** The files `edit_network` writes, by the key a call names them with. */
const DELTA_FILES = [["threads", NARRATIVE_THREADS_FILE], ["arcs", NARRATIVE_ARCS_FILE], ["causality", NARRATIVE_CAUSALITY_FILE], ["knowledge", NARRATIVE_KNOWLEDGE_FILE]] as const;
type DeltaFileKey = (typeof DELTA_FILES)[number][0];

/** The longest text of the network a call builds before it pages it: past it the engine cuts the text, and the answer says so. */
export const NETWORK_TEXT_MAX_CHARS = 2_000_000;
/** Items of a list (edges, findings, impact items) a page holds at most. */
export const NETWORK_PAGE_MAX = 200;
/** Problems of the files of the network an answer lists at most. */
export const NETWORK_PROBLEMS_MAX = 50;
/** Items of an impact `edit_network` says with what it removed. */
export const NETWORK_EDIT_IMPACT_MAX = 50;

const AUTHOR_NOTICE = "This is the author's whole network: it holds the secrets and the plan of the chapters ahead. Use it to plan and to keep the story coherent; never reveal a secret in prose before its known_from / reveal_in chapter, and never to a reader.";
const THRESHOLD_NOTE = "The network as a reader who has read up to the position knows it: what is ahead of it, the secrets not revealed there and the solutions of the mysteries are not in this answer. Ask with secrets: \"author\" only when the author's work needs the whole network.";

// ─── The network and the view of it ─────────────────────────────────────────

interface Network {
  sources: GraphSources;
  graph: NarrativeGraph;
  order: GraphReadingOrder;
}

async function loadNetwork(context: ToolContext): Promise<Network> {
  const snapshot = await context.snapshot();
  context.touch(...NETWORK_FILES.filter((path) => snapshot.files.has(path)));
  const sources = await loadGraphSources(context.runtime.store, snapshot);
  return { sources, graph: buildNarrativeGraph(sources), order: graphReadingOrder(sources) };
}

type SecretsAccess = "threshold" | "author";

/** What a call may see of the network: the viewer of the engine, its projection, and what of a finding or an item it does not show. */
interface NetworkView {
  secrets: SecretsAccess;
  position?: string;
  viewer: GraphViewer;
  projected: NarrativeGraph;
  /** Whether a reference named by a finding or an impact item is hidden (or renamed) by the projection: the finding would say what the view does not. */
  hides(ref: string): boolean;
  /** Whether a chapter or a scene is reached at the position of the view. */
  reaches(ref: string): boolean;
}

/** The reference a position names (`3`, `chapter:…`, a scene), as the graph names it; refused when it names no chapter or scene of the book. */
function positionRef(network: Network, value: string): string {
  const text = value.trim();
  const ref = /^\d{1,6}$/.test(text) ? `chapter:${Number(text)}` : text;
  const reading = readRef(ref).ref;
  const canonical = reading ? canonicalGraphRef(network.sources, ref) : undefined;
  const at = canonical ? network.order.position(canonical) : undefined;
  if (!canonical || !at || at.external) throw new ToolError("invalid_input", `\`position\` names no chapter or scene of the book (${shorten(value, 60)}): give the number of a chapter (\`3\`) or the reference of a chapter or a scene.`);
  return canonical;
}

/** The last written chapter, as the graph names it: where a reader of the book as it is stands. */
function lastWrittenChapter(network: Network): string | undefined {
  const written = network.sources.uidIndex.chapters.filter((chapter) => chapter.written).sort((left, right) => left.number - right.number).at(-1);
  return written ? canonicalChapterRef(written) : undefined;
}

/** The chapter (as the graph names it) a chapter or a scene of this book is in. */
function chapterOf(network: Network, ref: string): string | undefined {
  const at = network.order.position(ref);
  const chapter = at && !at.external ? network.sources.uidIndex.chapterByNumber.get(at.chapter) : undefined;
  return chapter ? canonicalChapterRef(chapter) : undefined;
}

function viewOf(network: Network, args: Record<string, unknown>): NetworkView {
  const asked = asString(args.position)?.trim();
  if (args.secrets === "author") {
    if (asked) throw new ToolError("invalid_input", "`position` goes with the reader's view (secrets: threshold): the author's view has no threshold.");
    return { secrets: "author", viewer: { kind: "agent", secrets: "author" }, projected: network.graph, hides: () => false, reaches: () => true };
  }
  const position = asked ? positionRef(network, asked) : lastWrittenChapter(network);
  const viewer: GraphViewer = { kind: "agent", secrets: "threshold", ...(position ? { position } : {}), order: network.order };
  const projected = projectGraph(network.graph, network.sources, viewer);
  const labels = new Map(network.graph.nodes.map((node) => [node.id, node.label]));
  const edges = new Set(network.graph.edges.map((edge) => edge.id));
  const shownLabels = new Map(projected.nodes.map((node) => [node.id, node.label]));
  const shownEdges = new Set(projected.edges.map((edge) => edge.id));
  const hides = (ref: string): boolean => {
    const base = ref.split("#")[0];
    for (const id of new Set([ref, base])) {
      if (labels.has(id) && shownLabels.get(id) !== labels.get(id)) return true;
      if (edges.has(id) && !shownEdges.has(id)) return true;
    }
    // A point of a thread (or a stage of an arc) speaks of its thread: what hides the thread hides it.
    const owner = /^(?:thread|arc):[^/#]+/.exec(base)?.[0];
    return owner !== undefined && owner !== base && hides(owner);
  };
  const at = position ? network.order.position(position) : undefined;
  return { secrets: "threshold", ...(position ? { position } : {}), viewer, projected, hides, reaches: (ref) => isGraphVisible(`after:${ref}`, at, network.order) };
}

function describeView(view: NetworkView): Record<string, unknown> {
  return view.secrets === "author" ? { secrets: "author" } : { secrets: "threshold", position: view.position ?? null, note: THRESHOLD_NOTE };
}

const secretsProperty = (): JsonSchema => choice("threshold (default): what a reader who has read up to `position` knows, nothing beyond it. author: the author's whole network, the secrets and the chapters ahead included — ask for it only when the author's work needs it.", ["threshold", "author"]);
const positionProperty = (): JsonSchema => string("Where the reader's view stands: a chapter number (`3`) or the reference of a chapter or a scene. Default: the last written chapter. Only with secrets: threshold.", { maxLength: 300 });
const listOffset = (): JsonSchema => integer("Item to start from in each list (default 0): pass `nextOffset` to go on.", 0, 1_000_000);
const listLimit = (what: string, fallback: number): JsonSchema => integer(`How many ${what} to return (default ${fallback}, at most ${NETWORK_PAGE_MAX}).`, 1, NETWORK_PAGE_MAX);

// ─── What an answer says of the graph ──────────────────────────────────────

function edgeView(edge: GraphEdge): Record<string, unknown> {
  return {
    id: edge.id,
    kind: edge.kind,
    ...(edge.role ? { role: edge.role } : {}),
    source: edge.source,
    target: edge.target,
    ...(edge.via ? { via: edge.via } : {}),
    ...(edge.label ? { label: edge.label } : {}),
    ...(edge.designStatus ? { designStatus: edge.designStatus } : {}),
    ...(edge.proseStatus ? { proseStatus: edge.proseStatus } : {}),
    ...(edge.order !== undefined ? { order: edge.order } : {}),
    visibility: edge.visibility,
    path: edge.provenance.path,
  };
}

function edgePage(page: GraphPage<GraphEdge>): Record<string, unknown> {
  return { items: page.items.map(edgeView), total: page.total, offset: page.offset, limit: page.limit, more: page.more, nextOffset: page.more ? page.offset + page.items.length : null };
}

/** The names of the nodes the listed edges join, as the view shows them. */
function nodeNames(projected: NarrativeGraph, edges: readonly GraphEdge[]): Record<string, string> {
  const wanted = new Set(edges.flatMap((edge) => [edge.source, edge.target, ...(edge.via ? [edge.via] : [])]));
  return Object.fromEntries(projected.nodes.filter((node) => wanted.has(node.id)).map((node) => [node.id, node.label]));
}

function filesOf(sources: GraphSources): Record<string, string | null> {
  const files: Record<string, string | null> = {};
  for (const source of [sources.threads, sources.arcs, sources.causality, sources.knowledge, sources.glossary]) files[source.path] = source.exists ? source.hash ?? null : null;
  return files;
}

function problemsOf(network: Network): string[] {
  return [...network.sources.problems.flatMap((entry) => entry.problems.map((problem) => `${entry.path}: ${problem}`)), ...network.graph.problems];
}

// ─── read_network ───────────────────────────────────────────────────────────

const readNetwork: McpTool = {
  name: "read_network",
  title: "Read the narrative network",
  description: "Reads the narrative network of the book (its threads with their setups, clues, payoffs and reveals, its arcs, who knows what, what causes what), built by the engine from bible/threads.md, bible/arcs.md, bible/knowledge.md, bible/causality.md, the secrets, the timeline and the Synopsis. By default it is the network as a reader at `position` knows it (the last written chapter unless you say another): nothing ahead of it, no secret before its reveal, no solution of a mystery. With `focus` it gives the edges around a reference (`depth` steps), with `chapter` what leads to the chapter, what it plants or pays off and what depends on it, with `chapter` and `scene` what the scene must do; otherwise the whole network as a text, in pages. It also gives the hash of each file of the network, which edit_network takes.",
  scope: "read",
  annotations: READ_ONLY,
  inputSchema: shape({
    secrets: secretsProperty(),
    position: positionProperty(),
    focus: string("A reference to look around: `thread:t-001`, `character:mira`, `chapter:3`, `secret:the-wreck`, `arc:…`, `knowledge:…`.", { maxLength: 300 }),
    depth: integer(`How many steps around \`focus\` (default 1, at most ${GRAPH_DEPTH_MAX}).`, 1, GRAPH_DEPTH_MAX),
    chapter: integer("A chapter (its number): the points of the threads that lead to it, the ones on it and the ones that depend on it.", 1, 1_000_000),
    scene: integer("With `chapter`: a written scene of it (its number): what the scene must do, its plan and contract, the points on it.", 1, 1_000_000),
    offset: listOffset(),
    limit: listLimit("items of each list", GRAPH_PAGE_DEFAULT),
    textOffset: offsetProperty(),
    textLimit: pageProperty(),
  }),
  async run(context, args) {
    const network = await loadNetwork(context);
    const view = viewOf(network, args);
    const page = { offset: asInteger(args.offset, 0), limit: asInteger(args.limit, GRAPH_PAGE_DEFAULT) };
    const problems = problemsOf(network);
    const result: Record<string, unknown> = {
      view: describeView(view),
      ...(view.secrets === "author" ? { notice: AUTHOR_NOTICE } : {}),
      files: filesOf(network.sources),
      counts: { nodes: view.projected.nodes.length, edges: view.projected.edges.length },
      ...(problems.length ? { problems: problems.slice(0, NETWORK_PROBLEMS_MAX), ...(problems.length > NETWORK_PROBLEMS_MAX ? { problemsTotal: problems.length } : {}) } : {}),
    };
    const chapterNumber = typeof args.chapter === "number" ? args.chapter : undefined;
    const sceneNumber = typeof args.scene === "number" ? args.scene : undefined;
    if (sceneNumber !== undefined && chapterNumber === undefined) throw new ToolError("invalid_input", "`scene` is the number of a scene of `chapter`: give the chapter too.");
    const listed: GraphEdge[] = [];
    const focus = asString(args.focus)?.trim();
    if (focus) {
      if (!readRef(focus).ref) throw new ToolError("invalid_input", `\`focus\` must be a reference (\`thread:t-001\`, \`character:mira\`, \`chapter:3\`): "${shorten(focus, 60)}" is not one.`);
      const around = incomingOutgoing(view.projected, canonicalGraphRef(network.sources, focus), { depth: asInteger(args.depth, 1), page });
      listed.push(...around.incoming.items, ...around.outgoing.items);
      result.focus = { ref: around.ref, depth: around.depth, inNetwork: view.projected.nodes.some((node) => node.id === around.ref), incoming: edgePage(around.incoming), outgoing: edgePage(around.outgoing) };
    }
    if (chapterNumber !== undefined) {
      const chapter = network.sources.uidIndex.chapterByNumber.get(chapterNumber);
      if (!chapter) throw new ToolError("not_found", `There is no chapter ${chapterNumber}, written or in the Synopsis. list_chapters and read_outline list them.`);
      const chapterRef = canonicalChapterRef(chapter);
      // Its title as the view shows it: a chapter ahead of the position is not in the reader's view.
      const title = view.projected.nodes.find((node) => node.id === chapterRef)?.label;
      if (sceneNumber === undefined) {
        const threads = chapterThreads(view.projected, chapterRef, network.order, page);
        listed.push(...threads.incoming.items, ...threads.here.items, ...threads.outgoing.items);
        result.chapter = { ref: chapterRef, ...(title !== undefined ? { title } : {}), incoming: edgePage(threads.incoming), here: edgePage(threads.here), outgoing: edgePage(threads.outgoing) };
      } else {
        const scene = network.sources.uidIndex.scenes.find((entry) => entry.chapterNumber === chapterNumber && entry.number === sceneNumber);
        if (!scene) throw new ToolError("not_found", `Chapter ${chapterNumber} has no written scene ${sceneNumber}. read_chapter lists its scenes.`);
        const obligations = sceneObligations(network.sources, view.projected, canonicalSceneRef(scene), network.order, page);
        listed.push(...obligations.points.items, ...obligations.chapterPoints.items);
        result.scene = view.secrets === "author"
          ? { ...obligations, points: edgePage(obligations.points), chapterPoints: edgePage(obligations.chapterPoints) }
          : { scene: obligations.scene, ...(obligations.chapter ? { chapter: obligations.chapter } : {}), points: edgePage(obligations.points), chapterPoints: edgePage(obligations.chapterPoints), note: "Its plan, its contracts, what its characters do not know yet and the secrets it must not reveal are the author's: ask with secrets: \"author\"." };
      }
    }
    if (listed.length) result.nodes = nodeNames(view.projected, listed);
    if (focus || chapterNumber !== undefined) return json(result);
    const text = projectGraphText(network.graph, network.sources, view.viewer, { maxChars: NETWORK_TEXT_MAX_CHARS });
    const { slice, page: textPage } = pageText(text, asInteger(args.textOffset, 0), asInteger(args.textLimit, DEFAULT_PAGE_CHARACTERS));
    result.text = { ...textPage, ...(text.length >= NETWORK_TEXT_MAX_CHARS ? { cut: true } : {}) };
    return withText(result, slice);
  },
};

// ─── check_network ──────────────────────────────────────────────────────────

const CHECK_SEVERITIES = ["error", "warning", "info"] as const;

const checkNetwork: McpTool = {
  name: "check_network",
  title: "Check the narrative network",
  description: "Runs the engine's deterministic checks of the narrative network, the same as the app's: references that name nothing (or a chapter by a number a renumbering breaks), points recorded twice, payoffs before their setups, threads planted and never paid (not the promises meant for a later book, nor what is left open on purpose), statuses that contradict each other, cycles of causes, knowledge used before it is learned, reveals before the secret's threshold. Each finding has its code, its severity, its refs and its text in English; errors first, in pages. The checks read the files, not the prose. By default only the findings that tell nothing beyond `position` are shown (the others are counted); secrets: \"author\" shows them all.",
  scope: "read",
  annotations: READ_ONLY,
  inputSchema: shape({
    secrets: secretsProperty(),
    position: positionProperty(),
    severity: choice("Only the findings of this severity: error, warning or info.", CHECK_SEVERITIES),
    code: string("Only the findings of this code (missing_ref, legacy_ref, duplicate_point, payoff_before_setup, missing_payoff, inconsistent_status, causal_cycle, effect_before_cause, knowledge_before_acquisition, reveal_before_threshold, stale_evidence, contract_unimplemented).", { maxLength: 60 }),
    offset: listOffset(),
    limit: listLimit("findings", 50),
  }),
  async run(context, args) {
    const network = await loadNetwork(context);
    const view = viewOf(network, args);
    const checked = checkNarrativeGraph(network.sources, network.graph, { order: network.order });
    const shown = checked.findings.filter((finding) => !finding.refs.some((ref) => view.hides(ref)));
    const severity = asString(args.severity);
    const code = asString(args.code);
    const wanted = shown.filter((finding) => (!severity || finding.severity === severity) && (!code || finding.code === code));
    const page = pageList(wanted, asInteger(args.offset, 0), asInteger(args.limit, 50));
    return json({
      view: describeView(view),
      ...(view.secrets === "author" ? { notice: AUTHOR_NOTICE } : {}),
      total: page.total,
      offset: page.offset,
      limit: page.limit,
      nextOffset: page.nextOffset,
      findings: page.slice.map((finding) => ({ code: finding.code, severity: finding.severity, message: finding.message, refs: finding.refs, ...(finding.path ? { path: finding.path } : {}), ...(finding.intentional ? { intentional: true } : {}) })),
      ...(checked.findings.length > shown.length ? { hidden: checked.findings.length - shown.length } : {}),
      ...(checked.total > checked.findings.length ? { notListed: checked.total - checked.findings.length } : {}),
    });
  },
};

// ─── network_impact ─────────────────────────────────────────────────────────

/** The change a reference stands for: its text rewritten, or it removed (a point, a chapter, any other entity). */
function changeOf(ref: string, change: string): NarrativeChange {
  const reading = readRef(ref).ref;
  if (!reading) throw new ToolError("invalid_input", `\`ref\` must be a reference (\`character:mira\`, \`chapter:3\`, \`thread:t-001/point:p-…\`): "${shorten(ref, 60)}" is not one.`);
  const kinds = reading.segments.map((segment) => segment.kind);
  if (change === "rewrite") {
    if (kinds[0] !== "chapter" && kinds[0] !== "scene") throw new ToolError("invalid_input", "Only the text of a chapter or of a scene is rewritten: give the reference of one (`chapter:3`, `chapter:3/scene:…`).");
    return { changedTargets: [ref] };
  }
  const point = reading.segments.find((segment) => segment.kind === "point");
  if (point) return { removedPoints: [point.id] };
  if (kinds.length === 1 && kinds[0] === "chapter") return { removeChapter: ref };
  return { removeEntity: ref };
}

const networkImpact: McpTool = {
  name: "network_impact",
  title: "What a change touches in the network",
  description: "Says what removing something (a character, a place, a secret, an event, a thread, a point of a thread, a chapter) or rewriting the text of a chapter or a scene would touch in the narrative network, before anyone does it: each item with what it is, why (in English), how much it matters (blocking: the change breaks it; warning; info) and whether the relation is in the files or only likely, and the chapters to look at in reading order. It changes nothing. By default it shows only what tells nothing beyond `position` (the rest is counted); secrets: \"author\" shows everything.",
  scope: "read",
  annotations: READ_ONLY,
  inputSchema: shape({
    ref: string("What changes: `character:mira`, `secret:the-wreck`, `thread:t-001`, `thread:t-001/point:p-…`, `chapter:3`, `chapter:3/scene:…`.", { minLength: 1, maxLength: 300 }),
    change: choice("remove (default): it is taken out of the book. rewrite: the text of the chapter or scene changes.", ["remove", "rewrite"]),
    secrets: secretsProperty(),
    position: positionProperty(),
    offset: listOffset(),
    limit: listLimit("items", 50),
  }, ["ref"]),
  async run(context, args) {
    const ref = (asString(args.ref) ?? "").trim();
    const change = changeOf(ref, asString(args.change) ?? "remove");
    const network = await loadNetwork(context);
    const view = viewOf(network, args);
    const impact = analyzeNarrativeImpact(network.graph, network.sources, change, network.order);
    const shown = impact.items.filter((item) => !view.hides(item.ref));
    const page = pageList(shown, asInteger(args.offset, 0), asInteger(args.limit, 50));
    // When the view hides an item, a chapter is said only if an item it shows is there: the chapters of the hidden ones would tie them to what changes.
    const shownChapters = new Set(shown.map((item) => chapterOf(network, view.projected.edges.find((edge) => edge.id === item.ref)?.target ?? item.ref)).filter((chapter): chapter is string => chapter !== undefined));
    const hidden = impact.items.length - shown.length;
    return json({
      view: describeView(view),
      ...(view.secrets === "author" ? { notice: AUTHOR_NOTICE } : {}),
      ref,
      change,
      total: page.total,
      offset: page.offset,
      limit: page.limit,
      nextOffset: page.nextOffset,
      items: page.slice,
      affectedChapters: impact.affectedChapters.filter((chapter) => view.reaches(chapter) && (hidden === 0 || shownChapters.has(chapter))),
      ...(hidden ? { hidden } : {}),
      ...(impact.total > impact.items.length ? { notListed: impact.total - impact.items.length } : {}),
    });
  },
};

// ─── edit_network ───────────────────────────────────────────────────────────

const HASH = string("The hash read_network gave for the file (64 hexadecimal characters), or null when it did not exist: if it changed since, nothing is written.", { maxLength: 64 });
const REF_LIST = (what: string) => list(what, string("A reference.", { minLength: 1, maxLength: 300 }), 40);
const THREAD_IDS = (what: string) => list(what, string("The id of a thread (`t-001`).", { minLength: 1, maxLength: 40 }), 40);
/** The prose statuses a client may set: what it wrote, what is to check. Only a check of the text verifies, and only the system says what went stale. */
const CLIENT_PROSE_STATUSES = ["not_written", "implemented", "to_verify"] as const;

const pointFields = (): Record<string, JsonSchema> => ({
  id: string("The point's id (`p-` and 6 to 32 lowercase letters or digits); without it a new one is made.", { maxLength: 40 }),
  role: choice("What the point does for the thread.", THREAD_POINT_ROLES),
  target: string("Where it happens: a chapter (`chapter:3`, or its uid) or a scene of it.", { minLength: 1, maxLength: 300 }),
  instruction: string("What the prose must do there, in a sentence.", { maxLength: 4000 }),
  threads: THREAD_IDS("Other threads this same point belongs to (one point, several threads)."),
  order: integer("Its order among the points on the same place.", -1_000_000, 1_000_000),
  designStatus: choice("proposed (the default: it waits for the author), approved (only when the author asked for it), abandoned or obsolete.", NARRATIVE_DESIGN_STATUSES),
  note: string("A note for the author.", { maxLength: 2000 }),
});

const threadShape = shape({
  id: string("The thread's id (`t-004`); without it the next free one.", { maxLength: 40 }),
  title: string("What the thread is, in a few words.", { minLength: 1, maxLength: 300 }),
  kind: choice("mystery, promise, subplot, setup (default), motif, relationship, question, danger or other.", NARRATIVE_THREAD_KINDS),
  priority: choice("essential, important (default) or minor.", NARRATIVE_THREAD_PRIORITIES),
  status: choice("open (default), active, resolved, dropped or deferred.", NARRATIVE_THREAD_STATUSES),
  description: string("What the thread is about, for the author.", { maxLength: 4000 }),
  secretRef: string("The secret the thread is about (`secret:the-wreck`): its reveal is the threshold of the thread's payoffs.", { maxLength: 300 }),
  characterRefs: REF_LIST("The characters it is about (`character:mira`)."),
  relatedThreads: THREAD_IDS("Threads it is related to."),
  nonLinear: boolean("The book tells it out of order: the order of its setups and payoffs is not checked."),
  points: list("Its points.", shape(pointFields(), ["role", "target"]), 60),
}, ["title"]);

const threadPatchShape = shape({
  id: string("The thread to change (`t-001`).", { minLength: 1, maxLength: 40 }),
  title: string("Its new title.", { minLength: 1, maxLength: 300 }),
  kind: choice("Its new kind.", NARRATIVE_THREAD_KINDS),
  priority: choice("Its new priority.", NARRATIVE_THREAD_PRIORITIES),
  status: choice("Its new status.", NARRATIVE_THREAD_STATUSES),
  description: nullable(string("Its new description; null takes it away.", { maxLength: 4000 })),
  secretRef: nullable(string("The secret it is about; null takes it away.", { maxLength: 300 })),
  characterRefs: REF_LIST("The characters it is about, replacing the ones it has."),
  relatedThreads: THREAD_IDS("The threads it is related to, replacing the ones it has."),
  outcome: nullable(choice("How it ended (satisfied, subverted, deferred, open_intentional, abandoned); null takes it away.", NARRATIVE_THREAD_OUTCOMES)),
  outcomeReason: nullable(string("Why it ended so; null takes it away.", { maxLength: 2000 })),
  intentionalOpen: nullable(string("Why it is left open on purpose (the checks then do not ask for a payoff); null takes it away.", { maxLength: 2000 })),
  nonLinear: nullable(boolean("Told out of order; null or false takes it away.")),
}, ["id"]);

const pointPatchShape = shape({
  id: string("The point to change (`p-…`).", { minLength: 1, maxLength: 40 }),
  role: choice("Its new role.", THREAD_POINT_ROLES),
  target: string("Where it happens now.", { minLength: 1, maxLength: 300 }),
  instruction: string("What the prose must do there.", { maxLength: 4000 }),
  threads: THREAD_IDS("The other threads it belongs to, replacing the ones it has."),
  order: nullable(integer("Its order; null takes it away.", -1_000_000, 1_000_000)),
  designStatus: choice("proposed, approved (only when the author asked for it), abandoned (kept with its history: better than removing it) or obsolete.", NARRATIVE_DESIGN_STATUSES),
  proseStatus: choice("not_written, implemented (the prose does it) or to_verify. Only a check of the text makes a point verified.", CLIENT_PROSE_STATUSES),
  note: nullable(string("A note for the author; null takes it away.", { maxLength: 2000 })),
}, ["id"]);

const stageShape = shape({
  id: string("The stage's id (`p-…`); without it a new one is made.", { maxLength: 40 }),
  target: string("Where it happens: a chapter or a scene.", { minLength: 1, maxLength: 300 }),
  kind: choice("progress (default), regression, transformation, test or reveal.", ARC_STAGE_KINDS),
  state: string("Where the subject stands at this stage.", { maxLength: 2000 }),
  change: string("What changes here.", { maxLength: 2000 }),
  designStatus: choice("proposed (default) or approved (only when the author asked for it).", NARRATIVE_DESIGN_STATUSES),
}, ["target"]);

const arcShape = shape({
  id: string("The arc's id (`arc-…`); without it a new one is made.", { maxLength: 40 }),
  title: string("What the arc is, in a few words.", { minLength: 1, maxLength: 300 }),
  kind: choice("character (default), subplot, relationship or theme.", NARRATIVE_ARC_KINDS),
  subjectRefs: REF_LIST("Whose arc it is (`character:mira`)."),
  scope: choice("book (default) or saga.", NARRATIVE_ARC_SCOPES),
  initialState: string("Where the subject starts.", { maxLength: 2000 }),
  desire: string("What the subject wants.", { maxLength: 2000 }),
  need: string("What the subject needs.", { maxLength: 2000 }),
  motivation: string("Why the subject wants it.", { maxLength: 2000 }),
  innerConflict: string("The conflict inside.", { maxLength: 2000 }),
  outerConflict: string("The conflict outside.", { maxLength: 2000 }),
  finalStatePlanned: string("Where the subject is meant to end.", { maxLength: 2000 }),
  relatedThreads: THREAD_IDS("Threads the arc is related to."),
  stages: list("Its stages.", stageShape, 60),
}, ["title"]);

const linkShape = shape({
  id: string("The link's id (`cz-…`); without it a new one is made.", { maxLength: 40 }),
  cause: string("What causes: an event (`timeline-event:the-wreck`), a chapter, a scene, a character's act.", { minLength: 1, maxLength: 300 }),
  effect: string("What it causes.", { minLength: 1, maxLength: 300 }),
  kind: choice("causes (default), enables, motivates, prevents or requires.", CAUSAL_LINK_KINDS),
  necessary: boolean("The effect cannot happen without the cause (default false)."),
  note: string("Why, for the author.", { maxLength: 2000 }),
  worldRule: string("The rule of the world that allows what would otherwise be impossible (a cycle, an effect before its cause).", { maxLength: 2000 }),
}, ["cause", "effect"]);

const holderShape = shape({
  who: string("`reader` or a character (`character:mira`).", { minLength: 1, maxLength: 300 }),
  state: choice("knows, suspects, ignores, believes_false, lies_about or forgot.", KNOWLEDGE_STATES),
  belief: string("The false version believed (believes_false).", { maxLength: 2000 }),
  certainty: { type: "number", description: "How sure, from 0 to 1.", minimum: 0, maximum: 1 },
  from: string("Where the holder comes to this state (a chapter or a scene); without it from the start.", { maxLength: 300 }),
  until: string("Where the state ends.", { maxLength: 300 }),
  source: string("How the holder came to it.", { maxLength: 2000 }),
}, ["who", "state"]);

const propositionShape = shape({
  id: string("The proposition's id (`kn-…`); without it a new one is made.", { maxLength: 40 }),
  statement: string("What is true or false, in a sentence.", { minLength: 1, maxLength: 2000 }),
  truth: choice("true (default), false or unknown.", ["true", "false", "unknown"]),
  secretRef: string("The secret it belongs to (`secret:the-wreck`).", { maxLength: 300 }),
  visibility: choice("private (default: the author's) or reader_safe.", KNOWLEDGE_VISIBILITIES),
  holders: list("Who knows, suspects, believes or ignores it, and from where.", holderShape, 30),
}, ["statement"]);

type Raw = Record<string, unknown>;
const raws = (value: unknown): Raw[] => (Array.isArray(value) ? value.filter((item): item is Raw => typeof item === "object" && item !== null && !Array.isArray(item)) : []);
const strings = (value: unknown): string[] | undefined => (Array.isArray(value) ? value.filter((item): item is string => typeof item === "string").map((item) => item.trim()).filter(Boolean) : undefined);
const text = (value: unknown): string | undefined => (typeof value === "string" && value.trim() ? value.trim() : undefined);
/** A value a patch sets (`undefined`: not given; `null`: taken away). */
const patched = <T>(value: unknown, read: (value: unknown) => T | undefined): T | null | undefined => (value === null ? null : value === undefined ? undefined : read(value));

function pointOf(item: Raw): NarrativeThreadPoint {
  return newThreadPoint({
    ...(text(item.id) ? { id: text(item.id) } : {}),
    role: item.role as ThreadPointRole,
    target: text(item.target) ?? "",
    ...(text(item.instruction) ? { instruction: text(item.instruction) } : {}),
    ...(strings(item.threads) ? { threads: strings(item.threads) } : {}),
    ...(typeof item.order === "number" ? { order: item.order } : {}),
    designStatus: (item.designStatus as NarrativeDesignStatus | undefined) ?? "proposed",
    ...(text(item.note) ? { note: text(item.note) } : {}),
  });
}

/** The delta of the engine a call stands for, and a line for each thing it does (what the answer and the commit say). */
function deltaOf(args: Raw, sources: GraphSources, client: string): { delta: GraphDelta; applied: string[] } {
  const applied: string[] = [];
  const delta: GraphDelta = {};
  const made: NarrativeThread[] = [];
  for (const item of raws(args.addThreads)) {
    const thread = newNarrativeThread({
      ...(text(item.id) ? { id: text(item.id) } : {}),
      title: text(item.title) ?? "",
      ...(item.kind ? { kind: item.kind as NarrativeThreadKind } : {}),
      ...(item.priority ? { priority: item.priority as NarrativeThreadPriority } : {}),
      ...(item.status ? { status: item.status as NarrativeThreadStatus } : {}),
      ...(text(item.description) ? { description: text(item.description) } : {}),
      ...(text(item.secretRef) ? { secretRef: text(item.secretRef) } : {}),
      ...(strings(item.characterRefs) ? { characterRefs: strings(item.characterRefs) } : {}),
      ...(strings(item.relatedThreads) ? { relatedThreads: strings(item.relatedThreads) } : {}),
      ...(item.nonLinear === true ? { nonLinear: true } : {}),
      points: raws(item.points).map(pointOf),
    }, [...sources.threads.value.threads, ...made]);
    made.push(thread);
    applied.push(`thread ${thread.id} added${thread.points.length ? ` with ${thread.points.length} point${thread.points.length === 1 ? "" : "s"}` : ""}`);
  }
  if (made.length) delta.addThreads = made;

  const updateThreads = raws(args.updateThreads).map((item) => {
    const patch: NarrativeThreadPatch = {};
    if (text(item.title)) patch.title = text(item.title);
    if (item.kind) patch.kind = item.kind as NarrativeThreadKind;
    if (item.priority) patch.priority = item.priority as NarrativeThreadPriority;
    if (item.status) patch.status = item.status as NarrativeThreadStatus;
    const description = patched(item.description, text);
    if (description !== undefined) patch.description = description;
    const secretRef = patched(item.secretRef, text);
    if (secretRef !== undefined) patch.secretRef = secretRef;
    if (strings(item.characterRefs)) patch.characterRefs = strings(item.characterRefs);
    if (strings(item.relatedThreads)) patch.relatedThreads = strings(item.relatedThreads);
    const outcome = patched(item.outcome, (value) => value as NarrativeThreadOutcome);
    if (outcome !== undefined) patch.outcome = outcome;
    const outcomeReason = patched(item.outcomeReason, text);
    if (outcomeReason !== undefined) patch.outcomeReason = outcomeReason;
    const open = patched(item.intentionalOpen, text);
    if (open !== undefined) patch.intentionalOpen = open === null ? null : { reason: open, by: client };
    if (item.nonLinear !== undefined) patch.nonLinear = item.nonLinear === true ? true : null;
    applied.push(`thread ${String(item.id)} changed`);
    return { id: String(item.id), patch };
  });
  if (updateThreads.length) delta.updateThreads = updateThreads;

  const addPoints = raws(args.addPoints).map((item) => {
    const point = pointOf(item);
    applied.push(`point ${point.id} (${point.role}) added to ${String(item.thread)}`);
    return { thread: text(item.thread) ?? "", point };
  });
  if (addPoints.length) delta.addPoints = addPoints;

  const updatePoints = raws(args.updatePoints).map((item) => {
    const patch: ThreadPointPatch = {};
    if (item.role) patch.role = item.role as ThreadPointRole;
    if (text(item.target)) patch.target = text(item.target);
    if (typeof item.instruction === "string") patch.instruction = item.instruction;
    if (strings(item.threads)) patch.threads = strings(item.threads);
    if (item.order !== undefined) patch.order = typeof item.order === "number" ? item.order : null;
    if (item.designStatus) patch.designStatus = item.designStatus as NarrativeDesignStatus;
    if (item.proseStatus) patch.proseStatus = item.proseStatus as NarrativeProseStatus;
    const note = patched(item.note, text);
    if (note !== undefined) patch.note = note;
    applied.push(`point ${String(item.id)} changed`);
    return { id: String(item.id), patch };
  });
  if (updatePoints.length) delta.updatePoints = updatePoints;

  const removePoints = strings(args.removePoints) ?? [];
  if (removePoints.length) {
    delta.removePoints = removePoints;
    applied.push(`point${removePoints.length === 1 ? "" : "s"} ${removePoints.join(", ")} removed`);
  }

  const arcs: NarrativeArc[] = raws(args.addArcs).map((item) => {
    const arc = newNarrativeArc({
      ...(text(item.id) ? { id: text(item.id) } : {}),
      title: text(item.title) ?? "",
      ...(item.kind ? { kind: item.kind as NarrativeArcKind } : {}),
      ...(strings(item.subjectRefs) ? { subjectRefs: strings(item.subjectRefs) } : {}),
      ...(item.scope ? { scope: item.scope as NarrativeArcScope } : {}),
      ...Object.fromEntries((["initialState", "desire", "need", "motivation", "innerConflict", "outerConflict", "finalStatePlanned"] as const).filter((key) => text(item[key])).map((key) => [key, text(item[key])])),
      ...(strings(item.relatedThreads) ? { relatedThreads: strings(item.relatedThreads) } : {}),
      stages: raws(item.stages).map((stage) => newArcStage({
        ...(text(stage.id) ? { id: text(stage.id) } : {}),
        target: text(stage.target) ?? "",
        ...(stage.kind ? { kind: stage.kind as ArcStageKind } : {}),
        ...(text(stage.state) ? { state: text(stage.state) } : {}),
        ...(text(stage.change) ? { change: text(stage.change) } : {}),
        designStatus: (stage.designStatus as NarrativeDesignStatus | undefined) ?? "proposed",
      })),
    });
    applied.push(`arc ${arc.id} added`);
    return arc;
  });
  if (arcs.length) delta.addArcs = arcs;

  const links: CausalLink[] = raws(args.addLinks).map((item) => {
    const link = newCausalLink({
      ...(text(item.id) ? { id: text(item.id) } : {}),
      cause: text(item.cause) ?? "",
      effect: text(item.effect) ?? "",
      ...(item.kind ? { kind: item.kind as CausalLinkKind } : {}),
      ...(typeof item.necessary === "boolean" ? { necessary: item.necessary } : {}),
      ...(text(item.note) ? { note: text(item.note) } : {}),
      ...(text(item.worldRule) ? { worldRule: text(item.worldRule) } : {}),
    });
    applied.push(`causal link ${link.id} added`);
    return link;
  });
  if (links.length) delta.addLinks = links;

  const truthOf = (value: unknown): KnowledgeTruth | undefined => (value === "true" ? true : value === "false" ? false : value === "unknown" ? "unknown" : undefined);
  const propositions: NarrativeProposition[] = raws(args.addPropositions).map((item) => {
    const holders: KnowledgeHolder[] = raws(item.holders).map((holder) => ({
      who: text(holder.who) ?? "",
      state: holder.state as KnowledgeState,
      ...(text(holder.belief) ? { belief: text(holder.belief) } : {}),
      ...(typeof holder.certainty === "number" ? { certainty: holder.certainty } : {}),
      ...(text(holder.from) ? { from: text(holder.from) } : {}),
      ...(text(holder.until) ? { until: text(holder.until) } : {}),
      ...(text(holder.source) ? { source: text(holder.source) } : {}),
    }));
    const truth = truthOf(item.truth);
    const proposition = newNarrativeProposition({
      ...(text(item.id) ? { id: text(item.id) } : {}),
      statement: text(item.statement) ?? "",
      ...(truth !== undefined ? { truth } : {}),
      ...(text(item.secretRef) ? { secretRef: text(item.secretRef) } : {}),
      ...(item.visibility ? { visibility: item.visibility as KnowledgeVisibility } : {}),
      holders,
    });
    applied.push(`proposition ${proposition.id} added`);
    return proposition;
  });
  if (propositions.length) delta.addPropositions = propositions;
  return { delta, applied };
}

/** The files of the network a delta writes, as the engine read them: `bible/threads.md` for its threads and points, and one file for each other kind of thing it adds. */
function writtenSources(sources: GraphSources, delta: GraphDelta): Array<{ path: string; problems: string[] }> {
  return [
    ...(touchesThreads(delta) ? [sources.threads] : []),
    ...(delta.addArcs?.length ? [sources.arcs] : []),
    ...(delta.addLinks?.length ? [sources.causality] : []),
    ...(delta.addPropositions?.length ? [sources.knowledge] : []),
  ];
}

/** Whether a delta changes threads or points (`bible/threads.md`). */
const touchesThreads = (delta: GraphDelta): boolean => Boolean(delta.addThreads?.length || delta.updateThreads?.length || delta.addPoints?.length || delta.updatePoints?.length || delta.removePoints?.length);
/** Whether a call asks to change threads or points, before its delta is made. */
const asksThreads = (args: Raw): boolean => ["addThreads", "updateThreads", "addPoints", "updatePoints", "removePoints"].some((key) => Array.isArray(args[key]) && (args[key] as unknown[]).length > 0);

/** The network as it is once `bible/threads.md` is converted (`content`): the threads of the converted file, the rest as it was read. */
function withConvertedThreads(network: Network, content: string): Network {
  const reading = readNarrativeThreads(content);
  const path = network.sources.threads.path;
  const sources: GraphSources = {
    ...network.sources,
    threads: { ...network.sources.threads, value: reading.value, problems: reading.problems },
    problems: [...network.sources.problems.filter((entry) => entry.path !== path), ...(reading.problems.length ? [{ path, problems: reading.problems }] : [])],
  };
  return { sources, graph: buildNarrativeGraph(sources), order: graphReadingOrder(sources) };
}

const editNetwork: McpTool = {
  name: "edit_network",
  title: "Edit the narrative network",
  description: "Changes the narrative network as ONE commit: adds threads and points, changes or removes points, changes threads, adds arcs, causal links and propositions (who knows what). The change is the engine's delta: validated against the book (ids that exist, references that name something of it) and written into bible/threads.md, bible/arcs.md, bible/causality.md and bible/knowledge.md, each expecting the file as it was read, keeping every key the engine does not know. A point or a stage you add is `proposed` (it waits for the author) unless you say `approved`, which you do only when the author asked for it; to change or remove what is there, pass the hashes read_network gave (`expectedHashes`). It is refused, and nothing is written, when the engine finds the delta wrong, when a locked decision of the author covers what it changes, or when a file of the network cannot be read as the engine writes it (read_network lists its problems). A bible/threads.md of the old format (one setup and one payoff for each thread) is never changed silently (`migration_needed`): with `migrate: true` (only when the author agrees) it is converted to the multi-point format first, in the same commit, keeping every id, title, note, status and key; `migrate: true` alone only converts it. Read the network first (read_network, secrets: \"author\") so as not to repeat it.",
  scope: "write",
  annotations: EDIT,
  inputSchema: shape({
    addThreads: list("Threads to add, each with its points.", threadShape, 20),
    updateThreads: list("Threads to change: only what is given changes.", threadPatchShape, 30),
    addPoints: list("Points to add to threads that exist.", shape({ thread: string("The thread it is added to (`t-002`).", { minLength: 1, maxLength: 40 }), ...pointFields() }, ["thread", "role", "target"]), 60),
    updatePoints: list("Points to change: only what is given changes.", pointPatchShape, 60),
    removePoints: list("Points to remove, by id: prefer designStatus abandoned (kept with its history). The answer says what the removal touches.", string("The id of a point (`p-…`).", { minLength: 1, maxLength: 40 }), 60),
    addArcs: list("Arcs to add, each with its stages.", arcShape, 10),
    addLinks: list("Causal links to add.", linkShape, 30),
    addPropositions: list("Propositions to add: what is true or false, and who knows it from where.", propositionShape, 30),
    expectedHashes: shape({ threads: nullable(HASH), arcs: nullable(HASH), causality: nullable(HASH), knowledge: nullable(HASH) }, [], "The hashes read_network gave for the files of the network, by file: needed to change or remove what is there."),
    migrate: boolean("bible/threads.md is in the old format (one setup and one payoff for each thread): convert it to the multi-point format first, in the same commit (every id, title, note, status and key is kept). Only when the author agrees."),
  }),
  async run(context, args) {
    const { store } = context.runtime;
    let network = await loadNetwork(context);
    const threadsRead = await store.read(NARRATIVE_THREADS_FILE);
    // Threads of the old format are converted only when the call says so (the author agreed), and then before anything else, in the same commit.
    let conversion: { content: string; report: ThreadsMigrationReport } | undefined;
    if (threadsRead && needsThreadsMigration(threadsRead.content)) {
      if (args.migrate === true) {
        const migration = migrateLegacyThreadsFile(threadsRead.content, { sources: network.sources });
        if (migration.content === undefined || migration.report.outcome !== "migrated") throw new ToolError("migration_refused", `${migration.report.message}.`);
        conversion = { content: migration.content, report: migration.report };
        network = withConvertedThreads(network, migration.content);
      } else if (asksThreads(args)) {
        throw new ToolError("migration_needed", `${network.sources.threads.problems.join("; ")}. Nothing was written: ask the author, then call again with migrate: true to convert it in the same commit.`);
      }
    }
    const { delta, applied } = deltaOf(args, network.sources, context.principal.label);
    if (!applied.length && !conversion) return json({ edited: false, message: args.migrate === true ? `Nothing to change: ${NARRATIVE_THREADS_FILE} is not in the old format, and the call named no thread, point, arc, link or proposition.` : "Nothing to change: the call named no thread, point, arc, link or proposition." });
    // A file the engine cannot read as it writes it (a threads file that is not of version 2 is one) is never rewritten: the change is refused with what is wrong in it.
    const unreadable = writtenSources(network.sources, delta).filter((source) => source.problems.length);
    if (unreadable.length) {
      throw new ToolError("frontmatter_invalid", `${unreadable.map((source) => `${source.path} cannot be rewritten as it is: ${source.problems.slice(0, 5).join("; ")}`).join(". ")}. Nothing was written: read_network lists the problems of the network's files.`);
    }

    const files: GraphDeltaFiles = {};
    for (const [key, path] of DELTA_FILES) {
      const file = path === NARRATIVE_THREADS_FILE ? threadsRead : await store.read(path);
      files[key] = file ? { content: file.content, hash: file.hash } : null;
    }
    const expected = (typeof args.expectedHashes === "object" && args.expectedHashes !== null ? args.expectedHashes : {}) as Partial<Record<DeltaFileKey, unknown>>;
    for (const [key, path] of DELTA_FILES) {
      if (expected[key] === undefined) continue;
      const hash = expected[key] === null ? null : expectedHashOf(expected[key]);
      if ((files[key]?.hash ?? null) !== hash) throw conflictError(path);
    }
    if ((delta.updateThreads?.length || delta.updatePoints?.length || delta.removePoints?.length) && expected.threads === undefined) {
      throw new ToolError("expected_hash_required", `A change or a removal of what the network has is made only by someone who read it: pass the hash that read_network gave for ${NARRATIVE_THREADS_FILE} as expectedHashes.threads, so that a change made meanwhile is never overwritten.`);
    }
    // The delta is written over the converted file, expecting the file as it was read.
    if (conversion && files.threads) {
      files.threads = { content: conversion.content, hash: files.threads.hash };
      applied.unshift(`${NARRATIVE_THREADS_FILE} converted to the multi-point format (${conversion.report.threads} threads, ${conversion.report.points} points from their setups and payoffs)`);
    }

    const validation = validateGraphDelta(network.sources, delta);
    if (!validation.valid) throw new ToolError("invalid_delta", `The change of the network cannot be made: ${validation.problems.slice(0, 20).join("; ")}${validation.problems.length > 20 ? ` (and ${validation.problems.length - 20} more)` : ""}. Nothing was written.`);
    let changes: BookFileChange[];
    try {
      changes = applyGraphDelta(files, delta, new Date());
    } catch (error) {
      if (error instanceof GraphDeltaError) throw new ToolError("invalid_delta", `${error.message} Nothing was written.`);
      throw error;
    }
    if (conversion && threadsRead && !changes.some((change) => change.path === NARRATIVE_THREADS_FILE)) {
      changes = [{ path: NARRATIVE_THREADS_FILE, content: conversion.content, expectedHash: threadsRead.hash }, ...changes];
    }
    if (!changes.length) return json({ edited: false, message: "The network already says that: nothing changed." });

    // The checks of a ChangeSet, the same as for any change of the book the engine applies: every file still the one read, no locked decision touched.
    const validations = await validateChangeSet(store, createChangeSet({ title: "Edit of the narrative network", reason: applied.join("; "), items: changeSetItemsFromChanges(changes), graph_delta: delta }), { language: "en" });
    const blocking = validations.filter((entry) => entry.severity === "blocking");
    const locked = blocking.filter((entry) => entry.code === "locked_decision");
    if (locked.length) throw new ToolError("locked_decision", `${locked.map((entry) => entry.message).join(" ")} Nothing was written: only the author unlocks a decision, in the app. read_bible lists the decisions.`);
    const stale = blocking.find((entry) => entry.code === "stale");
    if (stale) throw conflictError(stale.path ?? NARRATIVE_THREADS_FILE);
    if (blocking.length) throw new ToolError("refused", `${blocking.map((entry) => entry.message).join(" ")} Nothing was written.`);

    const impact = delta.removePoints?.length ? analyzeNarrativeImpact(network.graph, network.sources, { removedPoints: delta.removePoints }, network.order) : undefined;
    context.touch(...changes.map((change) => change.path));
    const commit = await context.commit(changes, `edit network: ${applied.join("; ")}`.slice(0, 200));
    return json({
      edited: true,
      applied,
      files: changes.map((change) => change.path),
      ...(conversion ? { migrated: { threads: conversion.report.threads, points: conversion.report.points, converted: conversion.report.converted, resolved: conversion.report.resolved, kept: conversion.report.kept } } : {}),
      ...(impact && impact.items.length ? { impact: { items: impact.items.slice(0, NETWORK_EDIT_IMPACT_MAX), total: impact.total, affectedChapters: impact.affectedChapters } } : {}),
      ...(commit ? { commit } : {}),
    });
  },
};

export const GRAPH_READ_TOOLS: readonly McpTool[] = [readNetwork, checkNetwork, networkImpact];
export const GRAPH_WRITE_TOOLS: readonly McpTool[] = [editNetwork];
