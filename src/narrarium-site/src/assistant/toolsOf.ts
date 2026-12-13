import { z } from "zod";
import i18n from "@/i18n";
import type { PageCapability, PageId, PageTool } from "@/assistant/pages/types";
import { packsNamedBy } from "@/assistant/pages/registry";
import { indexToolLines, scopedToolLines, toolData, toolRefused, type ScopedToolOutcome } from "@/assistant/scopedTools";

/**
 * `tools_of`, the one tool that tells what exists. The prompt of a request lists only the tools of the page the author is on; the tools of every other page, of the
 * three environments and of the catalogue stay callable but are not described until the model asks, which it does for a request that crosses pages («from this
 * chapter, change the director's profile»). Without arguments it answers with a minimal index of everything (id and a few words, by page); with `page` (a page of the
 * Copilot, `environments` or `catalogue`) or `ids` it answers with the whole description and the arguments of those tools, which the model calls in the next round.
 * «What can I do?» is not for this tool: it is answered without a model, from the scope of the page.
 */

export const TOOLS_OF_ID = "tools_of";
export const TOOLS_OF_ARGS = '{"about"?:"what you want to do, in a few words","page"?:"page id, environments or catalogue","ids"?:["tool id"]}';
export const TOOLS_OF_LINE = `- ${TOOLS_OF_ID} ${TOOLS_OF_ARGS}: finds the tools of other pages. "about" gives the best matches for what you want to do; no arguments, an index of every tool; "page" or "ids", the arguments of those tools. Call it when no tool above fits; then call the tool in the next round.`;

const schema = z.object({ about: z.string().trim().min(1).max(300).optional(), page: z.string().trim().min(1).max(60).optional(), ids: z.array(z.string().trim().min(1).max(80)).max(20).optional() }).strict();

export interface CatalogueEntry {
  id: string;
  name: string;
  description: string;
  /** The words (English and Italian) that name what it does. */
  keywords?: readonly string[];
  /** Its arguments as the model reads them, when it takes some (the others run with the author's own words). */
  args?: string;
}

/** How many tools «about» answers with. */
export const ABOUT_LIMIT = 5;

/** What the tool can tell of: the packs (loaded when asked), the tools of the environments and the catalogue that can run now. */
export interface ToolDirectory {
  packs(): Promise<ReadonlyArray<PageCapability & { id: PageId }>>;
  environment: readonly PageTool[];
  catalogue: readonly CatalogueEntry[];
}

const english = () => i18n.getFixedT("en");

function pageTitle(id: string): string {
  return english()(`pageCopilot.pages.${id}`, { defaultValue: id }) as string;
}

const ENVIRONMENTS = "environments";
const CATALOGUE = "catalogue";

async function fullLines(directory: ToolDirectory, wanted: { page?: string; ids?: readonly string[] }): Promise<{ lines: string[]; missing: string[] }> {
  const packs = await directory.packs();
  const lines: string[] = [];
  const missing: string[] = [];
  const catalogueLine = (tool: CatalogueEntry) => `- ${tool.id}${tool.args ? ` ${tool.args}` : ""}: ${tool.name}. ${tool.description} (${tool.args ? "the arguments only say which chapter or paragraph and what to focus on; " : "call it with no args: "}it runs with the author's own words and its result answers the author)`;
  if (wanted.ids?.length) {
    for (const id of wanted.ids) {
      const pack = packs.flatMap((entry) => entry.tools).find((tool) => tool.id === id);
      const environment = directory.environment.find((tool) => tool.id === id);
      const entry = directory.catalogue.find((tool) => tool.id === id);
      if (pack) lines.push(...scopedToolLines([pack]));
      else if (environment) lines.push(...scopedToolLines([environment]));
      else if (entry) lines.push(catalogueLine(entry));
      else missing.push(id);
    }
  }
  if (wanted.page) {
    const key = wanted.page.toLowerCase();
    if (key === CATALOGUE) lines.push(...directory.catalogue.map(catalogueLine));
    else if (key === ENVIRONMENTS) lines.push(...scopedToolLines(directory.environment));
    else {
      const pack = packs.find((entry) => entry.id === key);
      if (pack) lines.push(...scopedToolLines(pack.tools));
      else missing.push(wanted.page);
    }
  }
  return { lines, missing };
}

const STOP = new Set(["the", "and", "for", "with", "from", "this", "that", "into", "per", "con", "che", "del", "della", "dei", "delle", "una", "uno", "gli", "nel", "nella", "sul", "sui", "mio", "mia", "voglio", "vorrei", "please", "want", "make", "fammi", "fai", "can", "you", "mi", "ti", "tutti", "tutte", "all", "any"]);

function words(text: string): string[] {
  return [...new Set(text.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").split(/[^a-z0-9]+/).filter((word) => word.length >= 3 && !STOP.has(word)))];
}

const stem = (word: string) => word.replace(/(?:ing|ed|es|s|are|ere|ire|ato|ata|ati|ate|o|a|i|e)$/, "");

/** A tool found by `about`: the line it is told with, and the score that put it there. */
export interface ToolMatch { id: string; where: "page" | "environments" | "catalogue"; pack?: string; score: number; line: string }

/**
 * The tools that best fit a few words about what the author wants (`tools_of {about}`): each word of the request is looked for in the id, the name and
 * the description of every tool, and in the words the catalogue names its tools by (English and Italian); the pack a request names by its subject
 * (`packsNamedBy`) counts for all of its tools. Pure and offline: the same words always give the same tools, which is what the discovery eval measures.
 */
export async function findTools(about: string, directory: ToolDirectory, limit = ABOUT_LIMIT): Promise<ToolMatch[]> {
  const packs = await directory.packs();
  const named = new Set<string>(packsNamedBy(about));
  const asked = words(about).map(stem).filter((word) => word.length >= 3);
  const score = (haystacks: ReadonlyArray<{ text: string; weight: number }>, boost: number) => {
    let total = boost;
    for (const word of asked) for (const { text, weight } of haystacks) if (text.includes(word)) total += weight;
    return total;
  };
  const matches: ToolMatch[] = [];
  for (const pack of packs) {
    const boost = named.has(pack.id) ? 2 : 0;
    for (const tool of pack.tools) matches.push({ id: tool.id, where: "page", pack: pack.id, score: score([{ text: tool.id.toLowerCase().replace(/[_-]/g, " "), weight: 3 }, { text: tool.description.toLowerCase(), weight: 1 }], boost), line: scopedToolLines([tool])[0] });
  }
  const environmentBoost = named.has("environments") ? 2 : 0;
  for (const tool of directory.environment) matches.push({ id: tool.id, where: "environments", score: score([{ text: tool.id.toLowerCase().replace(/[_-]/g, " "), weight: 3 }, { text: tool.description.toLowerCase(), weight: 1 }], environmentBoost), line: scopedToolLines([tool])[0] });
  for (const tool of directory.catalogue) {
    const keywords = (tool.keywords ?? []).join(" ").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    matches.push({ id: tool.id, where: "catalogue", score: score([{ text: tool.id.toLowerCase().replace(/[_-]/g, " "), weight: 3 }, { text: keywords, weight: 2 }, { text: `${tool.name} ${tool.description}`.toLowerCase(), weight: 1 }], 0), line: `- ${tool.id}${tool.args ? ` ${tool.args}` : ""}: ${tool.name}. ${tool.description}` });
  }
  // Only the pack and the words together make a match: a boost alone (a pack named, no word of the request in any of its tools) still brings that pack's first tools.
  return matches.filter((match) => match.score > 0).sort((left, right) => right.score - left.score || left.id.localeCompare(right.id)).slice(0, limit);
}

/** The minimal index of everything that exists: by page, each tool as its id and a few words. */
export async function toolsIndex(directory: ToolDirectory): Promise<string> {
  const packs = await directory.packs();
  const sections = [
    ...packs.filter((pack) => pack.tools.length).map((pack) => `## ${pageTitle(pack.id)} (page: ${pack.id})\n${indexToolLines(pack.tools).join("\n")}`),
    directory.environment.length ? `## Design, Scripting and Writing (page: ${ENVIRONMENTS})\n${indexToolLines(directory.environment).join("\n")}` : "",
    directory.catalogue.length ? `## The catalogue, run with the author's words (page: ${CATALOGUE})\n${directory.catalogue.map((tool) => `- ${tool.id} — ${tool.name}`).join("\n")}` : "",
  ].filter(Boolean);
  return `Every tool that exists. Call the one you need; to see the arguments of some, call ${TOOLS_OF_ID} with "page" or "ids".\n\n${sections.join("\n\n")}`;
}

/** Runs `tools_of`: the index, or the whole lines of a page or of some tools. */
export async function runToolsOf(raw: unknown, directory: ToolDirectory): Promise<ScopedToolOutcome> {
  const parsed = schema.safeParse(raw ?? {});
  if (!parsed.success) return toolRefused(TOOLS_OF_ID, `${TOOLS_OF_ID}: the arguments are not valid, so nothing was run. It takes ${TOOLS_OF_ARGS}.`);
  const { about, page, ids } = parsed.data;
  if (about && !page && !ids?.length) {
    const found = await findTools(about, directory);
    if (!found.length) return toolData(TOOLS_OF_ID, `Nothing matches «${about}». Call ${TOOLS_OF_ID} with no arguments for the index of every tool.`);
    return toolData(TOOLS_OF_ID, `The tools that fit «${about}», best first (call the one you need in the next round; ${TOOLS_OF_ID} with "ids" shows the arguments of others):\n${found.map((match) => match.line).join("\n")}`);
  }
  if (!page && !ids?.length) return toolData(TOOLS_OF_ID, await toolsIndex(directory));
  const { lines, missing } = await fullLines(directory, { page, ids });
  const unknown = missing.length ? `\nNot found: ${missing.join(", ")}. Call ${TOOLS_OF_ID} with no arguments for the index.` : "";
  if (!lines.length) return toolRefused(TOOLS_OF_ID, `Nothing of that exists.${unknown}`);
  return toolData(TOOLS_OF_ID, `${lines.join("\n")}${unknown}`);
}
