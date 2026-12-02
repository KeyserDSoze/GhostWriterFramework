import { z } from "zod";
import {
  BIBLE_DECISIONS_FILE,
  IDEAS_ARCHIVE_FILE,
  IDEAS_JOURNAL_FILE,
  buildNarrativeGraph,
  canonicalChapterRef,
  canonicalGraphRef,
  chapterThreads,
  graphReadingOrder,
  incomingOutgoing,
  loadGraphSources,
  memoryForTarget,
  memoryRecordLine,
  normalizeIdeaText,
  parseIdeasJournal,
  projectGraph,
  projectGraphText,
  readBibleDecisions,
  readIdeasArchive,
  readRef,
  type GraphEdge,
  type GraphViewer,
  type NarrativeGraph,
} from "narrarium-engine";
import { toolData, toolRefused } from "@/assistant/scopedTools";
import { openEnvironmentBook } from "@/assistant/environment/book";
import { memorySchema, networkSchema, readFailure, toolGate, translator, type EnvironmentTool } from "@/assistant/environment/shared";

/**
 * Reading the narrative network and the editorial memory from the chat (read only), with the engine's own queries — the same as the MCP's `read_network` and
 * `read_memory`: the network as an agent at the threshold sees it (a reader at the last written chapter: no secret before its reveal, nothing ahead), the
 * memory ranked for the chapter asked about, a rejection with its reason and a locked decision first.
 */

/** The most edges and records an answer lists, and the longest text of the whole network it gives. */
const EDGES_MAX = 40;
const RECORDS_MAX = 50;
const NETWORK_TEXT_MAX = 12_000;

function edgeLine(edge: GraphEdge, labels: ReadonlyMap<string, string>): string {
  const name = (id: string) => labels.get(id) ?? id;
  return `${name(edge.source)} —${edge.kind}${edge.role ? `/${edge.role}` : ""}→ ${name(edge.target)}${edge.label ? ` (${edge.label})` : ""}`;
}

export const queryNetwork: EnvironmentTool = {
  id: "query-network",
  description: "Reads the narrative network (threads with their setups and payoffs, arcs, who knows what, what causes what): around a chapter (what leads to it, what it plants or pays off, what depends on it), around a reference (`focus`: thread:t-001, character:mira), or the whole network as text. As a reader at the last written chapter knows it: no secret before its reveal, nothing ahead",
  args: '{"chapter"?:3,"focus"?:"thread:t-001"}',
  schema: networkSchema as unknown as z.ZodType<never>,
  async run(raw, env) {
    const args = raw as z.infer<typeof networkSchema>;
    const gate = toolGate("query-network", env);
    if (gate) return toolRefused("query-network", gate);
    const t = translator(env);
    try {
      const book = await openEnvironmentBook(env.book, env.branch);
      const sources = await loadGraphSources(book.store, book.snapshot);
      const graph = buildNarrativeGraph(sources);
      const order = graphReadingOrder(sources);
      const writtenChapters = sources.uidIndex.chapters.filter((chapter) => chapter.written).sort((left, right) => left.number - right.number);
      const written = writtenChapters[writtenChapters.length - 1];
      const viewer: GraphViewer = { kind: "agent", secrets: "threshold", ...(written ? { position: canonicalChapterRef(written) } : {}), order };
      const projected: NarrativeGraph = projectGraph(graph, sources, viewer);
      const labels = new Map(projected.nodes.map((node) => [node.id, node.label]));
      const lines: string[] = [t("environmentCopilot.network.threshold")];
      if (args.focus) {
        if (!readRef(args.focus).ref) return toolRefused("query-network", t("environmentCopilot.network.badFocus", { focus: args.focus }));
        const around = incomingOutgoing(projected, canonicalGraphRef(sources, args.focus), { depth: 1, page: { limit: EDGES_MAX } });
        lines.push(t("environmentCopilot.network.around", { ref: around.ref }), ...[...around.incoming.items, ...around.outgoing.items].map((edge) => `- ${edgeLine(edge, labels)}`));
      }
      if (args.chapter !== undefined) {
        const chapter = sources.uidIndex.chapterByNumber.get(args.chapter);
        if (!chapter) return toolRefused("query-network", t("environmentCopilot.network.noChapter", { number: args.chapter }));
        const threads = chapterThreads(projected, canonicalChapterRef(chapter), order, { limit: EDGES_MAX });
        lines.push(
          t("environmentCopilot.network.incoming", { number: args.chapter }), ...threads.incoming.items.map((edge) => `- ${edgeLine(edge, labels)}`),
          t("environmentCopilot.network.here", { number: args.chapter }), ...threads.here.items.map((edge) => `- ${edgeLine(edge, labels)}`),
          t("environmentCopilot.network.outgoing", { number: args.chapter }), ...threads.outgoing.items.map((edge) => `- ${edgeLine(edge, labels)}`),
        );
      }
      if (!args.focus && args.chapter === undefined) lines.push(projectGraphText(graph, sources, viewer, { maxChars: NETWORK_TEXT_MAX }));
      return toolData("query-network", lines.join("\n"));
    } catch (error) {
      return readFailure("query-network", env, error);
    }
  },
};

export const queryMemory: EnvironmentTool = {
  id: "query-memory",
  description: "Reads the editorial memory: every idea and finding the agents proposed with what was decided of it (accepted, adapted, rejected, implemented, verified) and why, ranked for a chapter; `query` keeps the records whose title and text have all its words. Read it before proposing: a rejected idea is not proposed again without new evidence",
  args: '{"chapter"?:3,"query"?:"words","limit"?:20}',
  schema: memorySchema as unknown as z.ZodType<never>,
  async run(raw, env) {
    const args = raw as z.infer<typeof memorySchema>;
    const gate = toolGate("query-memory", env);
    if (gate) return toolRefused("query-memory", gate);
    const t = translator(env);
    try {
      const book = await openEnvironmentBook(env.book, env.branch);
      const [journalFile, archiveFile, decisionsFile] = await Promise.all([book.store.read(IDEAS_JOURNAL_FILE), book.store.read(IDEAS_ARCHIVE_FILE), book.store.read(BIBLE_DECISIONS_FILE)]);
      const words = normalizeIdeaText(args.query ?? "").split(" ").filter(Boolean);
      const has = (...texts: Array<string | undefined>) => !words.length || words.every((word) => normalizeIdeaText(texts.filter(Boolean).join(" ")).includes(word));
      const journal = parseIdeasJournal(journalFile?.content);
      const archive = readIdeasArchive(archiveFile?.content).value;
      const decisions = readBibleDecisions(decisionsFile?.content).value;
      const selection = memoryForTarget({
        journal: { entries: journal.entries.map((entry) => ({ ...entry, ideas: entry.ideas.filter((idea) => has(idea.title, idea.idea)) })).filter((entry) => entry.ideas.length) },
        archive: { ...archive, records: archive.records.filter((record) => has(record.title, record.summary)) },
        decisions: { decisions: decisions.decisions.filter((decision) => has(decision.id, decision.decision)) },
      }, { ...(args.chapter !== undefined ? { chapters: [args.chapter] } : {}), limit: Math.min(args.limit ?? 20, RECORDS_MAX), maxChars: 200_000 });
      // Each record as every agent reads it (the engine's line): what it says, where it stands (a locked decision said as one), who decided it and why.
      const lines = selection.records.map((record) => memoryRecordLine(record, env.italian ? "it" : "en"));
      return toolData("query-memory", [t("environmentCopilot.memory.title", { count: lines.length }), ...(lines.length ? lines : [t("environmentCopilot.memory.none")])].join("\n"));
    } catch (error) {
      return readFailure("query-memory", env, error);
    }
  },
};
