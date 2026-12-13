import { z } from "zod";
import {
  NARRATIVE_DESIGN_STATUSES,
  NARRATIVE_THREADS_FILE,
  THREAD_POINT_ROLES,
  canonicalChapterRef,
  loadGraphSources,
  narrativeThreadProblems,
  newThreadPoint,
  readNarrativeThreads,
  serializeNarrativeThreads,
  threadPointProblems,
  unescapePromptDataDeep,
  type NarrativeThread,
  type NarrativeThreadPoint,
  type ThreadPointRole,
} from "narrarium-engine";
import { toolData, toolRefused, type ScopedToolOutcome } from "@/assistant/scopedTools";
import { isValidAssistantActionShape } from "@/assistant/actionValidation";
import { openEnvironmentBook } from "@/assistant/environment/book";
import { pageEditsRefusal, pageProposal, proposalHead, readPageFiles, shortValue } from "@/assistant/pages/proposal";
import { PAGE_TOOL, pageChangeRule } from "@/assistant/pages/registry";
import type { AssistantFileUpdate, PageChangeRow } from "@/assistant/store";
import type { PageCapability, PageEnv, PageTool } from "@/assistant/pages/types";

/**
 * The Network of the Planning pages with the Copilot: it reads the threads of the book (`bible/threads.md`: each thread with its points, where they are, what they do
 * and where they stand) and proposes one batch of changes to the POINTS of its threads — approve or abandon one (its design status), say where the prose stands, change
 * what it must do, its role, its place (a chapter) or its evidence (a quote), and add a point — reviewed, applied and undone like every proposal of a page. A thread's
 * own fields, giving stable ids and upgrading the old format are the Network page's. Nothing is written before the author applies the proposal.
 */

const PROMPT = [
  "The author is looking at the narrative network of the book: the threads of bible/threads.md (mysteries, promises, subplots, setups…), each with its points — a setup, a clue, a payoff — placed on chapters, with their design status (proposed, approved, abandoned, obsolete) and where the prose stands.",
  "Answer from what read_threads gives. To change the points call propose_thread_points once with every change of the request: the author reviews each point as it is now and as it would be, applies it and can undo it.",
  "Approving or abandoning a point is its design status; say that «abandoned» keeps the point in the file. You never mark a point «verified» (the prose is checked against the text by the network itself), never write a thread's own fields, and never give stable ids or upgrade the format: for those the author uses the Network page.",
  "Write canon names as plain text in anything you propose, never as links.",
].join(" ");

const MAX_CHANGES = 30;
const MAX_LINES = 80;
const reference = z.string().trim().min(1).max(300);

/** What the Copilot may say of a point's prose: never `verified` (the engine checks the quote against the text). */
const PROSE_STATUSES = ["not_written", "implemented", "to_verify", "stale"] as const;

const roleEnum = z.enum(THREAD_POINT_ROLES as unknown as [ThreadPointRole, ...ThreadPointRole[]]);
const designEnum = z.enum(NARRATIVE_DESIGN_STATUSES as unknown as [string, ...string[]]);

const setSchema = z.object({
  role: roleEnum.optional(),
  designStatus: designEnum.optional(),
  proseStatus: z.enum(PROSE_STATUSES).optional(),
  instruction: z.string().trim().max(2_000).optional(),
  /** A quote of the text that shows the point (an empty one takes the evidence away). */
  quote: z.string().max(2_000).optional(),
  /** The chapter (its number) the point moves to. */
  chapter: z.number().int().min(1).max(100_000).optional(),
}).strict().refine((set) => Object.keys(set).length > 0, { message: "set something" });

export const threadPointsSchema = z.object({
  summary: z.string().max(2_000).optional(),
  edit: z.array(z.object({ thread: reference, point: reference, set: setSchema }).strict()).max(MAX_CHANGES).optional(),
  add: z.array(z.object({ thread: reference, role: roleEnum, chapter: z.number().int().min(1).max(100_000), instruction: z.string().trim().max(2_000).optional() }).strict()).max(MAX_CHANGES).optional(),
}).strict();
export type ThreadPointsArgs = z.infer<typeof threadPointsSchema>;

const norm = (text: string): string => text.trim().toLowerCase();

/** A thread named by the author's words: its id, its title (the whole, else the one that contains it). */
export function findThread(threads: readonly NarrativeThread[], name: string): NarrativeThread | null {
  const wanted = norm(name);
  if (!wanted) return null;
  const exact = threads.find((thread) => norm(thread.id) === wanted || norm(thread.title) === wanted);
  if (exact) return exact;
  const partial = threads.filter((thread) => norm(thread.title).includes(wanted));
  return partial.length === 1 ? partial[0] : null;
}

function pointLine(point: NarrativeThreadPoint): string {
  return `  - ${point.id} · ${point.role} · ${point.target} · design ${point.designStatus} · prose ${point.proseStatus}${point.instruction ? ` · ${shortValue(point.instruction, 120)}` : ""}${point.evidence ? ` · evidence: «${shortValue(point.evidence.quote, 80)}»` : ""}`;
}

/** What the Copilot sees of the threads: each with its points, compact. */
export function threadsStateText(content: string | null | undefined): string {
  const reading = readNarrativeThreads(content);
  if (reading.problems.length) return `The threads file cannot be read whole (${shortValue(reading.problems.slice(0, 3).join("; "), 300)}): it is not proposed over.`;
  const threads = reading.value.threads;
  if (!threads.length) return "The book has no thread yet.";
  const lines: string[] = [`Threads (${threads.length}):`];
  for (const thread of threads) {
    lines.push(`- ${thread.id} · ${thread.title} · ${thread.kind} · ${thread.status} · ${thread.points.length} points`);
    lines.push(...thread.points.slice(0, 12).map(pointLine));
    if (thread.points.length > 12) lines.push(`  … and ${thread.points.length - 12} more points.`);
    if (lines.length > MAX_LINES) {
      lines.push("… (read_threads {thread} gives one whole)");
      break;
    }
  }
  return lines.join("\n");
}

async function readThreadsFile(env: PageEnv): Promise<{ content: string; sha: string } | null> {
  return (await readPageFiles(env, [NARRATIVE_THREADS_FILE])).get(NARRATIVE_THREADS_FILE) ?? null;
}

const readThreads: PageTool = {
  id: "read_threads",
  description: "the threads of the book with their points (id, role, place, design and prose status, what each must do, evidence): all of them, or one by id or title",
  args: '{"thread"?:string}',
  schema: z.object({ thread: z.string().max(300).optional() }).strict() as never,
  async run(args: { thread?: string }, env: PageEnv): Promise<ScopedToolOutcome> {
    const file = await readThreadsFile(env);
    if (!args.thread) return toolData("read_threads", threadsStateText(file?.content));
    const reading = readNarrativeThreads(file?.content);
    if (reading.problems.length) return toolRefused("read_threads", threadsStateText(file?.content));
    const thread = findThread(reading.value.threads, args.thread);
    if (!thread) return toolRefused("read_threads", `There is no single thread called «${args.thread}». The threads are: ${reading.value.threads.map((entry) => `${entry.id} ${entry.title}`).join("; ") || "none"}.`);
    return toolData("read_threads", [`${thread.id} · ${thread.title} · ${thread.kind} · ${thread.priority} · ${thread.status}${thread.description ? `\n${shortValue(thread.description, 600)}` : ""}`, ...thread.points.map(pointLine)].join("\n"));
  },
};

export interface ThreadPointsPlan {
  content: string | null;
  rows: PageChangeRow[];
  problems: string[];
}

/** What a chapter's number is as a place of a point (`canonicalChapterRef`), by the chapters the book has. */
export type ChapterRefOf = (number: number) => string | null;

/** The threads file as the author asked to change the points, and a row for each point that changes (`content: null`: nothing changes). */
export function planThreadPoints(input: { raw: string | null; args: ThreadPointsArgs; chapterRef: ChapterRefOf; italian: boolean }): ThreadPointsPlan {
  const { italian } = input;
  const problems: string[] = [];
  const reading = readNarrativeThreads(input.raw);
  if (reading.problems.length) return { content: null, rows: [], problems: [italian ? `bible/threads.md non si legge per intero (${shortValue(reading.problems.slice(0, 2).join("; "), 200)}): non viene toccato.` : `bible/threads.md cannot be read whole (${shortValue(reading.problems.slice(0, 2).join("; "), 200)}): it is left alone.`] };
  const threads = reading.value.threads.map((thread) => ({ ...thread, points: thread.points.map((point) => ({ ...point })) }));
  const rows: PageChangeRow[] = [];
  const touched = new Set<string>();
  const said = (en: string, it: string) => problems.push(italian ? it : en);
  const placeOf = (target: string) => target.replace(/^chapter:/, "chapter ");

  for (const change of input.args.edit ?? []) {
    const thread = findThread(threads, change.thread);
    if (!thread) { said(`No single thread is called «${change.thread}».`, `Nessun filo unico si chiama «${change.thread}».`); continue; }
    const point = thread.points.find((entry) => entry.id === change.point);
    if (!point) { said(`The thread ${thread.id} has no point ${change.point}.`, `Il filo ${thread.id} non ha il punto ${change.point}.`); continue; }
    if (touched.has(point.id)) { said(`The point ${point.id} is already in the proposal.`, `Il punto ${point.id} è già nella proposta.`); continue; }
    const set = change.set;
    const before = { ...point };
    const fields: string[] = [];
    const next: NarrativeThreadPoint = { ...point };
    if (set.role && set.role !== point.role) { next.role = set.role; fields.push("role"); }
    if (set.designStatus && set.designStatus !== point.designStatus) { next.designStatus = set.designStatus as NarrativeThreadPoint["designStatus"]; fields.push("designStatus"); }
    if (set.proseStatus && set.proseStatus !== point.proseStatus) { next.proseStatus = set.proseStatus; fields.push("proseStatus"); }
    if (set.instruction !== undefined && set.instruction !== point.instruction) { next.instruction = set.instruction; fields.push("instruction"); }
    if (set.chapter !== undefined) {
      const target = input.chapterRef(set.chapter);
      if (!target) { said(`The book has no chapter ${set.chapter}.`, `Il libro non ha il capitolo ${set.chapter}.`); continue; }
      if (target !== point.target) { next.target = target; fields.push("target"); }
    }
    if (set.quote !== undefined) {
      if (!set.quote.trim()) {
        if (point.evidence) { delete next.evidence; fields.push("evidence"); }
      } else if (set.quote !== point.evidence?.quote) {
        // A quote changed is a new reading: the fingerprint and the date of the old one no longer say anything about it.
        next.evidence = { quote: set.quote, ref: next.target };
        fields.push("evidence");
      }
    }
    if (!fields.length) continue;
    const problemsOf = threadPointProblems(next, thread.id);
    if (problemsOf.length) { said(`The point ${point.id} would not be valid: ${problemsOf.slice(0, 2).join("; ")}.`, `Il punto ${point.id} non sarebbe valido: ${problemsOf.slice(0, 2).join("; ")}.`); continue; }
    thread.points = thread.points.map((entry) => (entry.id === point.id ? next : entry));
    touched.add(point.id);
    const summary = (value: NarrativeThreadPoint) => [value.role, placeOf(value.target), `design ${value.designStatus}`, `prose ${value.proseStatus}`, ...(value.instruction ? [`«${shortValue(value.instruction, 60)}»`] : [])].join(" · ");
    rows.push({ id: point.id, name: `${thread.title}: ${point.role}`, kind: "thread-point", change: "edited", fields, from: summary(before), to: summary(next) });
  }

  for (const change of input.args.add ?? []) {
    const thread = findThread(threads, change.thread);
    if (!thread) { said(`No single thread is called «${change.thread}».`, `Nessun filo unico si chiama «${change.thread}».`); continue; }
    const target = input.chapterRef(change.chapter);
    if (!target) { said(`The book has no chapter ${change.chapter}.`, `Il libro non ha il capitolo ${change.chapter}.`); continue; }
    const point = newThreadPoint({ role: change.role, target, ...(change.instruction ? { instruction: change.instruction } : {}) });
    const problemsOf = threadPointProblems(point, thread.id);
    if (problemsOf.length) { said(`The new point would not be valid: ${problemsOf.slice(0, 2).join("; ")}.`, `Il nuovo punto non sarebbe valido: ${problemsOf.slice(0, 2).join("; ")}.`); continue; }
    thread.points = [...thread.points, point];
    rows.push({ id: point.id, name: `${thread.title}: ${point.role}`, kind: "thread-point", change: "created", fields: ["role", "target", "instruction"], to: `${point.role} · ${placeOf(point.target)} · design ${point.designStatus}${point.instruction ? ` · «${shortValue(point.instruction, 60)}»` : ""}` });
  }

  const wrong = threads.flatMap((thread) => (rows.some((row) => thread.points.some((point) => point.id === row.id)) ? narrativeThreadProblems({ ...thread, points: [] }) : []));
  if (wrong.length) return { content: null, rows: [], problems: [...problems, ...wrong] };
  if (!rows.length) return { content: null, rows, problems };
  const content = serializeNarrativeThreads({ threads, notes: reading.value.notes }, input.raw);
  return { content: content === (input.raw ?? "") ? null : content, rows: content === (input.raw ?? "") ? [] : rows, problems };
}

const proposeThreadPoints: PageTool = {
  id: "propose_thread_points",
  writes: true,
  description: `one batch of changes to the points of the book's threads, shown to the author as every point as it is now and as it would be, and applied, and undone, only if the author confirms: "edit" changes a point (named by its thread and its id) — "designStatus" approves (approved) or abandons (abandoned) it, "proseStatus" says where the prose stands (never verified), "role", "instruction" (what the prose must do), "chapter" (its number: moves it) and "quote" (the evidence; empty takes it away) — "add" gives a thread a new point (a role and a chapter). At most ${MAX_CHANGES} each`,
  args: '{"summary"?:"one sentence for the author","edit"?:[{"thread":"id or title","point":"p-…","set":{"designStatus"?:"approved"|"abandoned"|"proposed"|"obsolete","proseStatus"?:"not_written"|"implemented"|"to_verify"|"stale","role"?:"payoff","instruction"?:"…","chapter"?:5,"quote"?:"…"}}],"add"?:[{"thread":"id or title","role":"clue","chapter":3,"instruction"?:"…"}]}',
  schema: threadPointsSchema as never,
  async run(args: ThreadPointsArgs, env: PageEnv): Promise<ScopedToolOutcome> {
    const off = pageEditsRefusal(env.settings);
    if (off) return toolRefused("propose_thread_points", off);
    const clean = unescapePromptDataDeep(args) as ThreadPointsArgs;
    const file = await readThreadsFile(env);
    const needsChapters = (clean.add?.length ?? 0) > 0 || (clean.edit ?? []).some((change) => change.set.chapter !== undefined);
    let refs = new Map<number, string>();
    if (needsChapters) {
      const book = await openEnvironmentBook(env.book, env.branch);
      const sources = await loadGraphSources(book.store, book.snapshot);
      refs = new Map(sources.uidIndex.chapters.map((chapter) => [chapter.number, canonicalChapterRef(chapter)] as const));
    }
    const plan = planThreadPoints({ raw: file?.content ?? null, args: clean, chapterRef: (number) => refs.get(number) ?? null, italian: env.italian });
    if (plan.content === null || !plan.rows.length) return toolRefused("propose_thread_points", plan.problems.length ? `Nothing to propose: ${plan.problems.join(" ")}` : "Nothing would change: the points are already as asked.");
    const updates: AssistantFileUpdate[] = [{ path: NARRATIVE_THREADS_FILE, content: plan.content, reason: NARRATIVE_THREADS_FILE }];
    const current = new Map([[NARRATIVE_THREADS_FILE, file]]);
    const message = pageProposal({ env, toolId: PAGE_TOOL, page: "network", updates, current, rows: plan.rows, text: proposalHead({ en: "Proposed changes to the points of the threads", it: "Modifiche proposte ai punti dei fili" }, plan.rows, env.italian, plan.problems) });
    if (message.action && !isValidAssistantActionShape(message.action)) return toolRefused("propose_thread_points", "This proposal is not valid, so it is not offered: the author changes the points on the Network page.");
    return { tool: "propose_thread_points", kind: "proposal", message, text: `Proposed to the author: ${plan.rows.map((row) => `${row.change} ${row.name}`).join(", ")}. Nothing is applied until the author confirms.${plan.problems.length ? ` Not done: ${plan.problems.join(" ")}` : ""}` };
  },
};

export const networkPage: PageCapability = {
  id: "network",
  prompt: PROMPT,
  state: async (env) => threadsStateText((await readThreadsFile(env))?.content),
  tools: [readThreads, proposeThreadPoints],
  proposeToolId: "propose_thread_points",
  proposeParameters: { type: "object", properties: { summary: { type: "string" }, edit: { type: "array", items: { type: "object", properties: { thread: { type: "string" }, point: { type: "string" }, set: { type: "object" } } } }, add: { type: "array", items: { type: "object", properties: { thread: { type: "string" }, role: { type: "string" }, chapter: { type: "number" } } } } } },
  fallbackToolId: pageChangeRule("network"),
};
