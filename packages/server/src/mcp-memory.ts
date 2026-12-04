import {
  BOOK_MEMORY_FILE,
  BIBLE_DECISIONS_FILE,
  IDEA_ROLES,
  IDEA_STATUSES,
  IDEAS_ARCHIVE_FILE,
  IDEAS_JOURNAL_FILE,
  IdeasMemoryError,
  emptyIdeasArchive,
  ideasMemoryCompactionChanges,
  isRejectedBefore,
  memoryForTarget,
  memoryLine,
  normalizeIdeaText,
  parseIdeasJournal,
  readBibleDecisions,
  readBookMemory,
  bookMemoryBlock,
  readIdeaMemory,
  readIdeasArchive,
  readRef,
  recordContributionIdeas,
  wildcardStableId,
  type IdeaRole,
  type IdeaStatus,
  type IdeasArchive,
  type IdeasArchiveRecord,
  type IdeasJournal,
  type IdeasJournalEntry,
  type IdeasJournalIdea,
  type MemoryRecord,
  type WildcardSeverity,
  type WildcardTarget,
} from "narrarium-engine";
import { asInteger, asString, json, shorten, ToolError, type McpTool } from "./mcp-kit.js";
import { boolean, choice, integer, list, shape, string } from "./mcp-schema.js";

/**
 * The tools of the editorial memory: what every agent proposed and what was decided of it, kept in the journal of the room (`bible/ideas.yml`), its archive
 * (`editorial/memory/archive.yml`) and the decisions of the Bible. `read_memory` reads it through the engine's retrieval (`memoryForTarget`: the same target
 * first, then the same chapter, then the book; an accepted idea not yet in the text, a rejection with its reason and a locked decision before the rest),
 * each record with who gave it and the history of its status. `propose_idea` records a proposal of the client, through `recordContributionIdeas`, as
 * `proposed` and with its provenance: a client never accepts, adapts or rejects an idea (only the Director and the author decide one), and an idea the
 * author or the Director rejected is not proposed again without new evidence.
 *
 * The memory is the author's working material, which any client of the book may read (as it may read `bible/ideas.yml` with read_file): it may speak of
 * secrets and of the chapters ahead, and the tool says so.
 */

const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const;
/** It adds a proposal: a second call adds a second one. */
const ADD = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false } as const;

/** Records one call gives at most, and the changes of status of each it shows (the latest ones). */
export const MEMORY_READ_MAX_RECORDS = 100;
export const MEMORY_READ_HISTORY_MAX = 20;
/** What a call measures the records against: the engine's budget of characters, set so that the number of records is the limit. */
const MEMORY_SCAN_CHARS = 10_000_000;
/** The roles a client may give a proposal: every agent's but the ones that decide (the author and the Director). */
// The roles a client may propose in, by their names of now: the old `sentinel` and `weaver` (Guardians) are read in the memory, never written (D10).
const PROPOSER_ROLES = IDEA_ROLES.filter((role) => role !== "author" && role !== "director" && role !== "sentinel" && role !== "weaver");

const MEMORY_NOTICE = "The memory is the author's working material: it may speak of secrets and of chapters ahead. Never reveal a secret in prose before its known_from / reveal_in chapter; do not propose again what was rejected unless you bring new evidence.";

/** Why the journal cannot be read, as the engine says it (`null`: it can, or it is empty): its writers refuse it, and a reader must not take it for an empty memory. */
function journalProblem(raw: string | undefined): string | null {
  if (!raw?.trim()) return null;
  try {
    // The engine's own check of the journal, which every writer of the memory makes: a compaction that reads it and writes nothing here.
    ideasMemoryCompactionChanges({ journal: { content: raw, hash: "" }, archive: null }, new Date(0));
    return null;
  } catch (error) {
    if (error instanceof IdeasMemoryError && error.code === "unreadable") return `${error.message.replace(/: correct it first, nothing was written\.$/, "")}: its ideas are not read (correct the file)`;
    throw error;
  }
}

const matchesAll = (words: readonly string[], ...texts: string[]): boolean => {
  if (!words.length) return true;
  const haystack = normalizeIdeaText(texts.join(" "));
  return words.every((word) => haystack.includes(word));
};

interface Located {
  entry: IdeasJournalEntry;
  idea: IdeasJournalIdea;
}

function recordView(record: MemoryRecord, ideas: ReadonlyMap<string, Located>, archived: ReadonlyMap<string, IdeasArchiveRecord>): Record<string, unknown> {
  const base: Record<string, unknown> = {
    source: record.source,
    id: record.id,
    title: record.title,
    summary: record.summary,
    status: record.status,
    reason: record.reason,
    by: record.by,
    at: record.at,
    kind: record.kind,
    ...(record.role ? { role: record.role } : {}),
    ...(record.voice ? { voice: record.voice } : {}),
    target_refs: record.target_refs,
    chapters: record.chapters,
    ...(record.cluster ? { cluster: record.cluster } : {}),
    ...(record.adaptation ? { adaptation: record.adaptation } : {}),
    ...(record.reopened ? { reopened: true } : {}),
    ...(record.locked ? { locked: true } : {}),
  };
  if (record.source === "journal") {
    const found = ideas.get(record.id);
    if (!found) return base;
    const memo = readIdeaMemory(found.idea).value;
    const { entry, idea } = found;
    return {
      ...base,
      provenance: {
        consultation: entry.id,
        askedBy: entry.by,
        at: entry.at,
        target: entry.target,
        ...(entry.run ? { run: entry.run } : {}),
        ...(entry.round ? { round: entry.round } : {}),
        ...(entry.preset ? { preset: entry.preset } : {}),
        persona: { name: idea.persona.name, slug: idea.persona.slug, group: idea.persona.group },
        authors: memo.authors,
      },
      ...(idea.why ? { why: idea.why } : {}),
      ...(idea.evidence ? { evidence: idea.evidence } : {}),
      history: memo.history.slice(-MEMORY_READ_HISTORY_MAX),
      ...(memo.history.length > MEMORY_READ_HISTORY_MAX ? { historyTotal: memo.history.length } : {}),
      ...(memo.reopened.length ? { reopenings: memo.reopened } : {}),
      ...(memo.implemented_by ? { implementedBy: memo.implemented_by } : {}),
      ...(memo.verified_by ? { verifiedBy: memo.verified_by } : {}),
    };
  }
  if (record.source === "archive") {
    const kept = archived.get(record.id);
    return { ...base, provenance: { ...(record.entry ? { consultation: record.entry } : {}), ...(kept ? { archivedAt: kept.archived_at } : {}) } };
  }
  return { ...base, provenance: { capturedBy: record.by, date: record.at } };
}

const readMemory: McpTool = {
  name: "read_memory",
  title: "Read the editorial memory",
  description: "Reads the editorial memory of the book: every idea and finding the agents (and the clients) proposed, with what was decided of it (accepted, adapted, rejected, implemented, verified…) and why, from the journal of the ideas (bible/ideas.yml), its archive and the decisions of the Bible. The records are ranked for what you work on (`refs`, then `chapter`, then the book; what was accepted and is not yet in the text, a rejection with its reason and a locked decision first), each with who gave it, its consultation and the history of its status. `query` keeps the records whose title and text have all its words. Read it before proposing: an idea that was rejected is not proposed again without new evidence.",
  scope: "read",
  annotations: READ_ONLY,
  inputSchema: shape({
    chapter: integer("The chapter you work on: its records come before the book's.", 1, 1_000_000),
    refs: list("What you work on, as references (`thread:t-002`, `scene:sc-…`, `character:mira`): their records come first.", string("A reference.", { minLength: 1, maxLength: 300 }), 40),
    roles: list("Only the records of these roles (the agent that gave them; a voice of the team is a provocateur or a guardian — the old sentinel and weaver are read as guardian).", choice("A role.", IDEA_ROLES), IDEA_ROLES.length),
    statuses: list("Only the records in these statuses.", choice("A status.", IDEA_STATUSES), IDEA_STATUSES.length),
    query: string("Words the title and the text must all have (case and accents do not matter).", { maxLength: 300 }),
    archive: boolean("Also the archive of decisions the journal no longer keeps (default true)."),
    limit: integer(`How many records to return (default 30, at most ${MEMORY_READ_MAX_RECORDS}).`, 1, MEMORY_READ_MAX_RECORDS),
  }),
  async run(context, args) {
    const { store } = context.runtime;
    context.touch(IDEAS_JOURNAL_FILE, IDEAS_ARCHIVE_FILE, BIBLE_DECISIONS_FILE);
    const [journalFile, archiveFile, decisionsFile] = await Promise.all([store.read(IDEAS_JOURNAL_FILE), store.read(IDEAS_ARCHIVE_FILE), store.read(BIBLE_DECISIONS_FILE)]);
    const problems: string[] = [];
    const unreadable = journalProblem(journalFile?.content);
    if (unreadable) problems.push(unreadable);
    const journal: IdeasJournal = unreadable ? { entries: [] } : parseIdeasJournal(journalFile?.content);
    const archiveReading = args.archive === false ? { value: emptyIdeasArchive(), problems: [] } : readIdeasArchive(archiveFile?.content);
    problems.push(...archiveReading.problems);
    const decisionsReading = readBibleDecisions(decisionsFile?.content);
    problems.push(...decisionsReading.problems.map((problem) => `${BIBLE_DECISIONS_FILE}: ${problem}`));

    const words = normalizeIdeaText(asString(args.query) ?? "").split(" ").filter(Boolean);
    const archive: IdeasArchive = { ...archiveReading.value, records: archiveReading.value.records.filter((record) => matchesAll(words, record.title, record.summary)) };
    const selection = memoryForTarget({
      journal: { entries: journal.entries.map((entry) => ({ ...entry, ideas: entry.ideas.filter((idea) => matchesAll(words, idea.title, idea.idea)) })).filter((entry) => entry.ideas.length) },
      archive,
      decisions: { decisions: decisionsReading.value.decisions.filter((decision) => matchesAll(words, decision.id, decision.decision)) },
    }, {
      ...(Array.isArray(args.refs) ? { targetRefs: args.refs.map(String) } : {}),
      ...(typeof args.chapter === "number" ? { chapters: [args.chapter] } : {}),
      ...(Array.isArray(args.roles) ? { roles: args.roles.map(String) } : {}),
      ...(Array.isArray(args.statuses) ? { statuses: args.statuses.map(String) as IdeaStatus[] } : {}),
      limit: asInteger(args.limit, 30),
      maxChars: MEMORY_SCAN_CHARS,
    });
    const ideas = new Map<string, Located>();
    for (const entry of journal.entries) for (const idea of entry.ideas) ideas.set(idea.id, { entry, idea });
    const archived = new Map<string, IdeasArchiveRecord>();
    for (const record of archive.records) if (!archived.has(record.id) || record.at > archived.get(record.id)!.at) archived.set(record.id, record);
    return json({
      notice: MEMORY_NOTICE,
      records: selection.records.map((record) => recordView(record, ideas, archived)),
      omitted: selection.omitted,
      ...(problems.length ? { problems } : {}),
    });
  },
};

const proposeIdea: McpTool = {
  name: "propose_idea",
  title: "Propose an idea",
  description: "Records an idea (or a finding) of yours in the editorial memory of the book, as a PROPOSAL: its status is `proposed`, with who gave it (this client, by the name the owner gave it, in the role you say) and what it is about. It is never accepted by being recorded: the Director or the author decides it, in a run or in the app, and nothing in the book changes. An idea that was already rejected is refused unless you bring new `evidence`. Read the memory first (read_memory) so as not to propose what is there.",
  scope: "write",
  annotations: ADD,
  inputSchema: shape({
    idea: string("The idea, in a few sentences: what to do, and where.", { minLength: 1, maxLength: 2000 }),
    title: string("A short title (default: the start of the idea).", { maxLength: 140 }),
    why: string("Why it would make the book better.", { maxLength: 2000 }),
    kind: choice("idea (default): something to do; finding: a problem you found.", ["idea", "finding"]),
    severity: choice("For a finding: minor, major or critical.", ["minor", "major", "critical"]),
    evidence: string("What supports it: a quote of the text, a fact of the canon. Needed to propose again an idea that was rejected.", { maxLength: 2000 }),
    chapter: integer("The chapter it is about (the target of the proposal); without it, the book.", 1, 1_000_000),
    chapters: list("Other chapters it touches.", integer("A chapter number.", 1, 1_000_000), 40),
    refs: list("What it is about, as references (`thread:t-002`, `character:mira`, `chapter:3`).", string("A reference.", { minLength: 1, maxLength: 300 }), 40),
    role: choice("The part you play (default brainstormer): never author or director, who decide; a proposal is not a decision.", PROPOSER_ROLES),
  }, ["idea"]),
  async run(context, args) {
    const { store } = context.runtime;
    const idea = memoryLine(asString(args.idea) ?? "", 2000);
    if (!idea) throw new ToolError("invalid_input", "`idea` has no text.");
    const title = memoryLine(asString(args.title) ?? "", 140) || memoryLine(idea, 60);
    const refs = Array.isArray(args.refs) ? args.refs.map((ref) => String(ref).trim()) : [];
    const wrong = refs.find((ref) => !readRef(ref).ref);
    if (wrong !== undefined) throw new ToolError("invalid_input", `"${shorten(wrong, 60)}" is not a reference: write it as \`thread:t-002\`, \`character:mira\`, \`chapter:3\`.`);
    const evidence = memoryLine(asString(args.evidence) ?? "", 2000);
    context.touch(IDEAS_JOURNAL_FILE, IDEAS_ARCHIVE_FILE);
    const [journalFile, archiveFile] = await Promise.all([store.read(IDEAS_JOURNAL_FILE), store.read(IDEAS_ARCHIVE_FILE)]);
    const unreadable = journalProblem(journalFile?.content);
    if (unreadable) throw new ToolError("unreadable", `${unreadable}. Nothing was written.`);

    const rejection = isRejectedBefore({ title, idea }, parseIdeasJournal(journalFile?.content), readIdeasArchive(archiveFile?.content).value);
    const rejectedBefore = rejection.rejected && rejection.record ? { id: rejection.record.id, reason: rejection.reason ?? "", by: rejection.record.by, at: rejection.record.at } : undefined;
    if (rejectedBefore && !evidence) {
      throw new ToolError("rejected_before", `This idea was rejected (${rejectedBefore.id}, by ${rejectedBefore.by} on ${rejectedBefore.at.slice(0, 10)}): ${rejectedBefore.reason || "no reason was given"}. Do not propose it again unless something new supports it: then give it as \`evidence\`. Nothing was written.`);
    }

    const now = new Date();
    const { principal } = context;
    const role = (asString(args.role) ?? "brainstormer") as IdeaRole;
    const chapter = typeof args.chapter === "number" ? args.chapter : undefined;
    const target: WildcardTarget = chapter !== undefined ? { kind: "chapter", label: `Chapter ${chapter}`, chapter } : { kind: "book", label: "The book" };
    const consultation = `mcp-${wildcardStableId(`${now.toISOString()}\n${principal.id}\n${title}\n${idea}`)}`;
    let content: string;
    try {
      content = recordContributionIdeas(journalFile?.content ?? null, {
        id: consultation,
        // The journal knows who asked by a closed list; an assistant of the author is the Copilot's kind. Who it is exactly is the idea's persona.
        by: "copilot",
        target,
        ideas: [{
          role,
          persona: { id: `mcp:${principal.id}`, slug: "mcp", name: principal.label },
          kind: args.kind === "finding" ? "finding" : "idea",
          title,
          idea,
          ...(asString(args.why) ? { why: asString(args.why) } : {}),
          ...(evidence ? { evidence } : {}),
          ...(args.kind === "finding" && asString(args.severity) ? { severity: asString(args.severity) as WildcardSeverity } : {}),
          chapters: [...(chapter !== undefined ? [chapter] : []), ...(Array.isArray(args.chapters) ? args.chapters.filter((value): value is number => typeof value === "number") : [])],
          target_refs: refs,
          status: "proposed",
        }],
      }, now);
    } catch (error) {
      if (error instanceof IdeasMemoryError) throw new ToolError(error.code === "invalid" ? "invalid_input" : error.code, error.message);
      throw error;
    }
    const recorded = parseIdeasJournal(content).entries.find((entry) => entry.id === consultation)?.ideas[0];
    if (!recorded) throw new ToolError("not_recorded", "The journal did not keep the proposal: nothing was written.");
    const commit = await context.commit([{ path: IDEAS_JOURNAL_FILE, content, expectedHash: journalFile?.hash ?? null }], `propose idea: ${title}`.slice(0, 200));
    return json({
      recorded: true,
      id: recorded.id,
      status: readIdeaMemory(recorded).value.status,
      consultation,
      role,
      by: principal.label,
      message: "Recorded as a proposal: the Director or the author decides it. It is not accepted by being recorded, and nothing in the book changed.",
      ...(rejectedBefore ? { rejectedBefore } : {}),
      ...(rejection.similar.length ? { similarRejected: rejection.similar.slice(0, 5).map((record) => ({ id: record.id, title: record.title, reason: record.reason })) } : {}),
      ...(commit ? { commit } : {}),
    });
  },
};

const bookMemory: McpTool = {
  name: "book_memory",
  title: "Read the book memory",
  description: "Reads the memory of the BOOK: the compact, machine-kept state of its facts (premise, characters as they are now, open threads, established facts, timeline, style rules, locked decisions), each entry with its sources. It is not the description of the book (the author's) nor the register of ideas and decisions (read_memory). Without `chapter` it is the author's view (everything now, secrets included, marked with the chapter from which a reader may know them); with `chapter` it is what a reader knows at the end of that chapter, and no secret before its known_from / reveal_in. `size`: compact (about 2 000 tokens, default) or extended.",
  scope: "read",
  annotations: READ_ONLY,
  inputSchema: shape({
    size: choice("compact (default) or extended.", ["compact", "extended"]),
    chapter: integer("Read the memory as a reader knows it at the end of this chapter.", 1, 1_000_000),
  }),
  async run(context, args) {
    const { store } = context.runtime;
    const size = args.size === "extended" ? "extended" : "compact";
    const chapter = typeof args.chapter === "number" ? args.chapter : undefined;
    const file = await store.read(BOOK_MEMORY_FILE);
    const reading = readBookMemory(file?.content);
    if (reading.unreadable) throw new ToolError("unreadable", `${BOOK_MEMORY_FILE} cannot be read: ${reading.unreadable}. Correct it first.`);
    if (!file || !reading.memory.entries.length) {
      return json({ memory: "", entries: 0, message: "The book has no memory yet: it is made after the first chapters are approved, or from the Book memory page of the app." });
    }
    const text = await bookMemoryBlock(store, { view: chapter === undefined ? "author" : { threshold: chapter }, size });
    return json({
      view: chapter === undefined ? "author" : `chapter ${chapter}`,
      size,
      updatedAt: reading.memory.updatedAt ?? null,
      coveredChapters: reading.memory.covered,
      ...(reading.memory.behind ? { behind: reading.memory.behind } : {}),
      memory: text,
      ...(chapter === undefined ? { notice: MEMORY_NOTICE } : {}),
    });
  },
};

export const MEMORY_READ_TOOLS: readonly McpTool[] = [readMemory, bookMemory];
export const MEMORY_WRITE_TOOLS: readonly McpTool[] = [proposeIdea];
