import type { BookStore } from "../book/store.js";
import { parseMarkdown } from "../markdown/frontmatter.js";
import { readSagaManifest, SAGA_FILE } from "../saga/manifest.js";
import { loadSagaScopeFiles, resolveSagaScope } from "../saga/scope.js";
import { sagaContextBlock } from "../saga/context.js";
import { BIBLE_VISION_FILE, composeAuthorVision, visionBlock } from "../vision/constitution.js";
import { buildNarrativeGraph, loadGraphSources } from "../graph/build.js";
import type { GraphEdge } from "../graph/model.js";
import { chapterThreads } from "../graph/queries.js";
import { canonicalChapterRef, graphReadingOrder } from "../graph/resolve.js";
import { projectGraph, projectGraphText } from "../graph/visibility.js";
import type { EditorialContextProviders } from "./material.js";
import type { EditorialRole } from "./types.js";

/**
 * The context a book's editorial run receives from its saga: the saga's Constitution and shared canon with provenance, the volume's place in
 * the saga, and what the role may know of the other volumes. The host lends the saga's store (it knows where the saga is and whether the caller
 * may open it); a book without a saga, or whose saga the host cannot open, gets nothing — never a guess. Readers of a first reading never get
 * the saga's plan: they read the text.
 */

export const EDITORIAL_SAGA_CONTEXT_MAX_CHARS = 8000;

/** The roles that may know the saga's plan (the agents of the design and the review); the readers of a first reading do not. */
export function roleKnowsSaga(role: EditorialRole): boolean {
  return role !== "reader" && role !== "reader-ideas";
}

export function sagaContextProvider(input: {
  /** The saga's store for a book (`saga:<uid>` of its book.md), or null when the host cannot open it. */
  sagaStore: (sagaRef: string) => Promise<BookStore | null>;
  /** The books the caller may open, by uid (the host's permissions). */
  allowedBooks: () => ReadonlySet<string>;
  bookStore: BookStore;
}): NonNullable<EditorialContextProviders["saga"]> {
  return async ({ snapshot, role }) => {
    if (!roleKnowsSaga(role) || !snapshot.book.saga) return "";
    const store = await input.sagaStore(snapshot.book.saga);
    if (!store) return "";
    const files = await loadSagaScopeFiles(store);
    const manifestText = files.get(SAGA_FILE);
    if (!manifestText) return "";
    const manifest = readSagaManifest(manifestText).value;
    const bookFiles = await loadSagaScopeFiles(input.bookStore);
    const scope = resolveSagaScope({ saga: { manifest, files }, book: { uid: snapshot.book.uid ?? null, files: bookFiles } });
    if (scope.legacy) return "";
    // The saga's Constitution binds every volume: its locked items are told as locked.
    const vision = (await store.read(BIBLE_VISION_FILE))?.content;
    const visionText = vision ? visionBlock(composeAuthorVision({ sagaVision: vision }), { language: snapshot.book.language }) : "";
    return sagaContextBlock(
      { scope, manifest, ...(visionText ? { vision: visionText } : {}) },
      { viewer: { kind: "agent", allowedBooks: input.allowedBooks(), ...(snapshot.book.uid ? { position: { book: snapshot.book.uid } } : {}) }, maxChars: EDITORIAL_SAGA_CONTEXT_MAX_CHARS, language: snapshot.book.language },
    );
  };
}

/** The saga a book belongs to, as its book.md says it (`saga: saga:<uid>`), or null. */
export function bookSagaRef(bookMd: string | null | undefined): string | null {
  const value = parseMarkdown(bookMd ?? "").frontmatter.saga;
  return typeof value === "string" && /^saga:sg-[0-9a-z]{6,32}$/.test(value.trim()) ? value.trim() : null;
}

export const EDITORIAL_GRAPH_CONTEXT_MAX_CHARS = 6000;

/**
 * What a role may know of the narrative network: the agents of the plan know the secrets; a voice of the team as its profile may (`access`: the Plot
 * weaver as the author); the other voices and the auditors only up to the scope.
 */
function graphViewerOf(role: EditorialRole, access?: "author" | "threshold"): "author" | "threshold" | null {
  if (role === "reader" || role === "reader-ideas") return null;
  if (role === "provocateur") return "threshold";
  if (role === "guardian") return access === "author" ? "author" : "threshold";
  return role === "director" || role === "brainstormer" || role === "ghostwriter" ? "author" : "threshold";
}

/**
 * The narrative network for the agents of a run (D5): for a chapter, the points of the threads that lead to it, the ones it must plant or pay off
 * and the ones that depend on it; then the network as the role may see it (projected: a role that may not know the secrets sees only what is
 * revealed up to the scope). Empty for a book without a network, and for the readers of a first reading, who read only the text.
 */
export function graphContextProvider(store: BookStore): NonNullable<EditorialContextProviders["graph"]> {
  return async ({ state, snapshot, role, access }) => {
    const secrets = graphViewerOf(role, access);
    if (!secrets) return "";
    const sources = await loadGraphSources(store, snapshot);
    const graph = buildNarrativeGraph(sources);
    if (!graph.edges.length) return "";
    const order = graphReadingOrder(sources);
    const number = state.config.scope.chapter;
    const chapter = number !== undefined ? snapshot.chapters.find((entry) => entry.number === number) : undefined;
    const chapterRef = chapter ? canonicalChapterRef({ uid: chapter.uid, number: chapter.number, slug: chapter.slug }) : number !== undefined ? `chapter:${number}` : undefined;
    const viewer = { kind: "agent" as const, secrets, ...(chapterRef ? { position: chapterRef } : {}), order };
    const visible = projectGraph(graph, sources, viewer);
    const lines: string[] = [];
    if (chapterRef) {
      const threads = chapterThreads(visible, chapterRef, order, { limit: 30 });
      const edgeLine = (edge: GraphEdge) => `- ${edge.role ?? edge.kind} (${edge.via ?? edge.source}) at ${edge.target}${edge.label ? `: ${edge.label}` : ""}${edge.designStatus ? ` [${edge.designStatus}${edge.proseStatus ? `, ${edge.proseStatus}` : ""}]` : ""}`;
      if (threads.here.items.length) lines.push(`WHAT THIS CHAPTER MUST PLANT, RECALL OR PAY OFF (the network's obligations: keep them, or say why not):\n${threads.here.items.map(edgeLine).join("\n")}`);
      if (threads.incoming.items.length) lines.push(`WHAT LEADS HERE (earlier points of the same threads):\n${threads.incoming.items.map(edgeLine).join("\n")}`);
      if (threads.outgoing.items.length) lines.push(`WHAT DEPENDS ON THIS CHAPTER (later points: do not break them):\n${threads.outgoing.items.map(edgeLine).join("\n")}`);
    }
    const whole = projectGraphText(graph, sources, viewer, { maxChars: EDITORIAL_GRAPH_CONTEXT_MAX_CHARS });
    if (whole) lines.push(`THE NARRATIVE NETWORK (threads, arcs, knowledge and causes, in reading order):\n${whole}`);
    return lines.join("\n\n");
  };
}
