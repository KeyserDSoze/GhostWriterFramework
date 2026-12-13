import { z } from "zod";
import { toolData, toolRefused, type ScopedToolOutcome } from "@/assistant/scopedTools";
import { readPageFiles } from "@/assistant/pages/proposal";
import type { PageCapability, PageEnv, PageTool } from "@/assistant/pages/types";

/**
 * The Research pages with the Copilot, read only: it sees the research files of the book (`research/**`, with the Wikipedia snapshots) and reads one whole, the open one by
 * default. Searching the web (Deep Research) and creating an entry from a file are the catalogue's own tools, each with its confirmation; the Copilot does not write research
 * files itself.
 */

const PROMPT = [
  "The author is on the Research pages of the book: the research notes and the snapshots of Wikipedia and other sources it saved in research/, which inform canon.",
  "Answer from the files. To look something up on the web use the Deep Research tool, which saves a new research file; to make a character, location, faction or item from a file use Create From Research; both ask before they spend or write. A factual or historical request starts from research (a snapshot goes to research/wikipedia/).",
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

export const researchPage: PageCapability = {
  id: "research",
  prompt: PROMPT,
  state: async (env) => researchStateText(env.structure.researchFiles, openFile(env)),
  tools: [readResearch],
};
