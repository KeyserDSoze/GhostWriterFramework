import { z } from "zod";
import { toolData, toolRefused, type ScopedToolOutcome } from "@/assistant/scopedTools";
import { unescapePromptDataDeep } from "narrarium-engine";
import { isValidAssistantActionShape } from "@/assistant/actionValidation";
import { pageEditsRefusal, pageProposal, proposalHead, readPageFiles, shortValue } from "@/assistant/pages/proposal";
import { readMarkdownDoc, writeMarkdownDoc } from "@/assistant/pages/markdownDoc";
import { PAGE_TOOL, pageChangeRule } from "@/assistant/pages/registry";
import type { AssistantFileUpdate, PageChangeRow } from "@/assistant/store";
import type { PageCapability, PageEnv, PageTool } from "@/assistant/pages/types";

/**
 * The Research pages with the Copilot: it sees the research files of the book (`research/**`, with the Wikipedia snapshots) and reads one whole, the open one by
 * default, and proposes one batch of changes to them — a title or a text edited, a file removed (a `removed` row of the review) — reviewed, applied and undone as every
 * proposal is. A snapshot of Wikipedia (`research/wikipedia/`) is a record of a source: it can be removed, never edited. Searching the web (Deep Research) and creating
 * an entry from a file are the catalogue's own tools, each with its confirmation.
 */

const PROMPT = [
  "The author is on the Research pages of the book: the research notes and the snapshots of Wikipedia and other sources it saved in research/, which inform canon.",
  "Answer from the files. To look something up on the web use the Deep Research tool, which saves a new research file; to make a character, location, faction or item from a file use Create From Research; both ask before they spend or write. A factual or historical request starts from research (a snapshot goes to research/wikipedia/).",
  "To edit a research file (its title, its text) or remove one call propose_research_changes once with every change of the request: the author reviews it (a removed file is a row of the review) and applies it, and can undo it. Read the file first (read_research) so an edit keeps what it should. A snapshot of Wikipedia is never edited, only removed.",
  "Write canon names as plain text in anything you propose, never as links.",
].join(" ");

const MAX_BODY = 8000;
const MAX_LIST = 60;

interface ResearchEntry {
  path: string;
  slug: string;
  title: string;
}

const norm = (text: string): string => text.trim().toLowerCase();

/** A research file named by the author's words: its slug, its path or its title (the whole, else the one that contains it). */
export function findResearch(files: readonly ResearchEntry[], name: string): ResearchEntry | null {
  const wanted = norm(name);
  if (!wanted) return null;
  const exact = files.find((file) => [file.slug, file.path, file.title].some((value) => norm(value) === wanted));
  if (exact) return exact;
  const partial = files.filter((file) => norm(file.title).includes(wanted) || norm(file.slug).includes(wanted) || norm(file.path).includes(wanted));
  return partial.length === 1 ? partial[0] : null;
}

/** What the Copilot sees of the research: the files with their titles and paths, and the one that is open. */
export function researchStateText(files: readonly ResearchEntry[], open: ResearchEntry | null): string {
  const shown = files.slice(0, MAX_LIST);
  return [
    files.length ? `Research files (${files.length}):` : "The book has no research file yet.",
    ...shown.map((file) => `- ${file.title} · ${file.path}`),
    files.length > shown.length ? `… and ${files.length - shown.length} more (read_research lists them all).` : "",
    open ? `Open on the page now: ${open.title} (${open.path}).` : "",
  ].filter(Boolean).join("\n");
}

function openFile(env: PageEnv): ResearchEntry | null {
  const route = env.context.route;
  if (route?.kind !== "research-detail") return null;
  return findResearch(env.structure.researchFiles, route.researchSlug);
}

const readResearch: PageTool = {
  id: "read_research",
  description: "the research files of the book: without `file` the list, with a slug, path or title the file whole (the open one when `file` is \"open\")",
  args: '{"file"?:string}',
  schema: z.object({ file: z.string().max(300).optional() }).strict() as never,
  async run(args: { file?: string }, env: PageEnv): Promise<ScopedToolOutcome> {
    const files = env.structure.researchFiles;
    if (!args.file) return toolData("read_research", researchStateText(files, openFile(env)));
    const entry = norm(args.file) === "open" ? openFile(env) : findResearch(files, args.file);
    if (!entry) return toolRefused("read_research", `There is no single research file called «${args.file}». The files are: ${files.slice(0, MAX_LIST).map((file) => file.title).join("; ") || "none"}.`);
    const read = await readPageFiles(env, [entry.path]);
    const body = read.get(entry.path)?.content;
    if (body === undefined) return toolRefused("read_research", `${entry.path} could not be read.`);
    return toolData("read_research", `${entry.title} (${entry.path}):\n${body.length > MAX_BODY ? `${body.slice(0, MAX_BODY)}\n… (cut: ${body.length - MAX_BODY} more characters)` : body}`);
  },
};

const MAX_CHANGES = 20;
const SNAPSHOT = /^research\/wikipedia\//;
const reference = z.string().trim().min(1).max(300);

export const researchChangesSchema = z.object({
  summary: z.string().max(2_000).optional(),
  edit: z.array(z.object({
    file: reference,
    set: z.object({ title: z.string().trim().min(1).max(300).refine((value) => !/[\r\n]/.test(value), { message: "the title is one line" }).optional(), body: z.string().max(200_000).optional(), append: z.string().min(1).max(100_000).optional() }).strict()
      .refine((set) => Object.keys(set).length > 0 && !(set.body !== undefined && set.append !== undefined), { message: "set a title, a body, or an append (not body and append)" }),
  }).strict()).max(MAX_CHANGES).optional(),
  remove: z.array(reference).max(MAX_CHANGES).optional(),
}).strict();
export type ResearchChangesArgs = z.infer<typeof researchChangesSchema>;

export interface ResearchPlan {
  updates: AssistantFileUpdate[];
  rows: PageChangeRow[];
  problems: string[];
}

/** The files of the research as the author asked to change them: a row for each, and the files as they should be written (`content: null` removes one). */
export function planResearchChanges(input: { files: readonly ResearchEntry[]; current: ReadonlyMap<string, string | null>; args: ResearchChangesArgs; italian: boolean }): ResearchPlan {
  const problems: string[] = [];
  const updates: AssistantFileUpdate[] = [];
  const rows: PageChangeRow[] = [];
  const seen = new Set<string>();
  const resolve = (name: string): ResearchEntry | null => {
    const entry = findResearch(input.files, name);
    if (!entry) problems.push(input.italian ? `Nessun file di ricerca unico si chiama «${name}».` : `No single research file is called «${name}».`);
    else if (seen.has(entry.path)) { problems.push(input.italian ? `${entry.path} è già nella proposta.` : `${entry.path} is already in the proposal.`); return null; }
    return entry;
  };
  for (const change of input.args.edit ?? []) {
    const entry = resolve(change.file);
    if (!entry) continue;
    if (SNAPSHOT.test(entry.path)) { problems.push(input.italian ? `${entry.path} è un'istantanea di una fonte: si può togliere, non modificare.` : `${entry.path} is a snapshot of a source: it can be removed, not edited.`); continue; }
    const raw = input.current.get(entry.path);
    if (raw === null || raw === undefined) { problems.push(input.italian ? `${entry.path} non si legge.` : `${entry.path} could not be read.`); continue; }
    const doc = readMarkdownDoc(raw);
    if (doc.unreadable) { problems.push(input.italian ? `${entry.path} ha un frontmatter che non si legge: non è toccato.` : `${entry.path} has a frontmatter that cannot be read: it is left alone.`); continue; }
    const body = change.set.body !== undefined ? change.set.body.trim() : change.set.append !== undefined ? `${doc.body.trimEnd()}\n\n${change.set.append.trim()}` : doc.body;
    const title = change.set.title ?? null;
    const content = writeMarkdownDoc(raw, title !== null ? { title } : {}, body);
    if (content === raw || content.trim() === raw.trim()) continue;
    seen.add(entry.path);
    const fields = [...(title !== null && title !== String(doc.frontmatter.title ?? "") ? ["title"] : []), ...(body.trim() !== doc.body.trim() ? ["body"] : [])];
    if (!fields.length) continue;
    updates.push({ path: entry.path, content, reason: entry.path });
    rows.push({ id: entry.path, name: title ?? entry.title, kind: "research", change: "edited", fields, from: fields.includes("title") ? shortValue(doc.frontmatter.title ?? entry.title, 80) : `${doc.body.trim().length} ${input.italian ? "caratteri" : "characters"}`, to: fields.includes("title") ? shortValue(title, 80) : `${body.trim().length} ${input.italian ? "caratteri" : "characters"}` });
  }
  for (const name of input.args.remove ?? []) {
    const entry = resolve(name);
    if (!entry) continue;
    seen.add(entry.path);
    updates.push({ path: entry.path, content: null, reason: entry.path });
    rows.push({ id: entry.path, name: entry.title, kind: SNAPSHOT.test(entry.path) ? "snapshot" : "research", change: "removed" });
  }
  return { updates, rows, problems };
}

const proposeResearchChanges: PageTool = {
  id: "propose_research_changes",
  writes: true,
  description: `one batch of changes to the research files, shown to the author as the list of every file it touches and applied, and undone, only if the author confirms: "edit" changes the title, the text ("body", whole) or adds text at the end ("append") of a file named by its title, slug or path (a Wikipedia snapshot is never edited), "remove" deletes files (a removed file shows as a row of the review). At most ${MAX_CHANGES} files`,
  args: '{"summary"?:"one sentence for the author","edit"?:[{"file":"title, slug or path","set":{"title"?:"…","body"?:"…","append"?:"…"}}],"remove"?:["title, slug or path"]}',
  schema: researchChangesSchema as never,
  async run(args: ResearchChangesArgs, env: PageEnv): Promise<ScopedToolOutcome> {
    const off = pageEditsRefusal(env.settings);
    if (off) return toolRefused("propose_research_changes", off);
    const clean = unescapePromptDataDeep(args) as ResearchChangesArgs;
    const files = env.structure.researchFiles;
    const wanted = [...(clean.edit ?? []).map((change) => change.file), ...(clean.remove ?? [])].map((name) => findResearch(files, name)?.path).filter((path): path is string => Boolean(path));
    const current = await readPageFiles(env, wanted);
    const plan = planResearchChanges({ files, current: new Map([...current].map(([path, file]) => [path, file?.content ?? null])), args: clean, italian: env.italian });
    if (!plan.rows.length) return toolRefused("propose_research_changes", plan.problems.length ? `Nothing to propose: ${plan.problems.join(" ")}` : "Nothing would change: the research files are already as asked.");
    const message = pageProposal({ env, toolId: PAGE_TOOL, page: "research", updates: plan.updates, current, rows: plan.rows, text: proposalHead({ en: "Proposed changes to the research files", it: "Modifiche proposte ai file di ricerca" }, plan.rows, env.italian, plan.problems) });
    if (message.action && !isValidAssistantActionShape(message.action)) return toolRefused("propose_research_changes", "This proposal is not valid, so it is not offered: the author changes the research on its page.");
    return { tool: "propose_research_changes", kind: "proposal", message, text: `Proposed to the author: ${plan.rows.map((row) => `${row.change} ${row.name}`).join(", ")}. Nothing is applied until the author confirms.${plan.problems.length ? ` Not done: ${plan.problems.join(" ")}` : ""}` };
  },
};

export const researchPage: PageCapability = {
  id: "research",
  prompt: PROMPT,
  state: async (env) => researchStateText(env.structure.researchFiles, openFile(env)),
  tools: [readResearch, proposeResearchChanges],
  proposeToolId: "propose_research_changes",
  proposeParameters: { type: "object", properties: { summary: { type: "string" }, edit: { type: "array", items: { type: "object", properties: { file: { type: "string" }, set: { type: "object" } } } }, remove: { type: "array", items: { type: "string" } } } },
  fallbackToolId: pageChangeRule("research"),
};
