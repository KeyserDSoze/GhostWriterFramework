import { z } from "zod";
import i18n from "@/i18n";
import type { PageCapability, PageId, PageTool } from "@/assistant/pages/types";
import { indexToolLines, scopedToolLines, toolData, toolRefused, type ScopedToolOutcome } from "@/assistant/scopedTools";

/**
 * `tools_of`, the one tool that tells what exists. The prompt of a request lists only the tools of the page the author is on; the tools of every other page, of the
 * three environments and of the catalogue stay callable but are not described until the model asks, which it does for a request that crosses pages («from this
 * chapter, change the director's profile»). Without arguments it answers with a minimal index of everything (id and a few words, by page); with `page` (a page of the
 * Copilot, `environments` or `catalogue`) or `ids` it answers with the whole description and the arguments of those tools, which the model calls in the next round.
 * «What can I do?» is not for this tool: it is answered without a model, from the scope of the page.
 */

export const TOOLS_OF_ID = "tools_of";
export const TOOLS_OF_ARGS = '{"page"?:"page id, environments or catalogue","ids"?:["tool id"]}';
export const TOOLS_OF_LINE = `- ${TOOLS_OF_ID} ${TOOLS_OF_ARGS}: the tools of the other pages. With no arguments, an index of every tool by page; with "page" or "ids", the arguments of those tools. Call it for a request about another page, or when unsure what exists; then call the tool in the next round.`;

const schema = z.object({ page: z.string().trim().min(1).max(60).optional(), ids: z.array(z.string().trim().min(1).max(80)).max(20).optional() }).strict();

export interface CatalogueEntry { id: string; name: string; description: string }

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
  const catalogueLine = (tool: CatalogueEntry) => `- ${tool.id}: ${tool.name}. ${tool.description} (call it with no args: it runs with the author's own words and its result answers the author)`;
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
  const { page, ids } = parsed.data;
  if (!page && !ids?.length) return toolData(TOOLS_OF_ID, await toolsIndex(directory));
  const { lines, missing } = await fullLines(directory, { page, ids });
  const unknown = missing.length ? `\nNot found: ${missing.join(", ")}. Call ${TOOLS_OF_ID} with no arguments for the index.` : "";
  if (!lines.length) return toolRefused(TOOLS_OF_ID, `Nothing of that exists.${unknown}`);
  return toolData(TOOLS_OF_ID, `${lines.join("\n")}${unknown}`);
}
