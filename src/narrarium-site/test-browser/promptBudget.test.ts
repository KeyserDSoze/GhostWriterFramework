import { describe, expect, it } from "vitest";
import i18n from "@/i18n";
import "@/i18n/copilotScopes";
import { instructionFor, listedTools } from "@/assistant/copilotLoop";
import { loadPageCapability, pageInstruction, pageIds } from "@/assistant/pages/registry";
import type { LoadedPage } from "@/assistant/pages/types";
import { scopeById } from "@/assistant/scopes";
import type { ScopeId } from "@/assistant/scopes/types";
import { ENVIRONMENT_TOOLS } from "@/assistant/environment/registry";
import { isEnvironmentToolId } from "@/assistant/environment/ids";
import { ensureBuiltinCopilotToolsRegistered } from "@/assistant/tools/builtinTools";
import { copilotToolRegistry } from "@/assistant/tools/registry";
import { brainstormSystemPrompt } from "@/assistant/brainstorm/prompts";
import { designEnvironmentTools } from "@/assistant/brainstorm/environment";
import { compactToolLines, scopedToolLines } from "@/assistant/scopedTools";
import { scopeInstruction } from "@/assistant/scopes/describe";
import { scopeBrief, toolsOfScope } from "@/assistant/scopes/describe";
import { runToolsOf, toolsIndex, type ToolDirectory } from "@/assistant/toolsOf";
import { DEFAULT_SETTINGS } from "@/types/settings";

/**
 * The budget of what every request of the Copilot carries before the conversation: the instruction (the tools of the page the author is on, nothing of the other pages)
 * and the paragraph of the page. A page that adds a tool, or a tool whose description grows, shows here: the limits are what the pages measured with a margin, and
 * what does not fit is found with `tools_of`, not added to every request.
 */

// Brainstorm: 12 500 -> 13 500 (measured 13 265) for the nine read-only tools of the book it now runs (search, reads, navigate): about 1 000 chars, once per request.
// The saga pack (the library, a project's page, a saga's page): 7 200 each (measured 6 533 / 6 497 / 6 486; new in WP8: the projects' tools, 10 tools with their arguments and the page's paragraph that says what a project, a saga and a volume are).
const BUDGET: Record<string, number> = { chapter: 4_500, squads: 5_200, "planning-studio": 4_700, settings: 3_000, brainstorm: 13_500, saga: 7_200, project: 7_200, books: 7_200 };

function catalogue() {
  ensureBuiltinCopilotToolsRegistered();
  return copilotToolRegistry.list().filter((tool) => tool.handlerId && tool.id !== "answer-from-context" && tool.id !== "edit-page" && !isEnvironmentToolId(tool.id)).map((tool) => ({ id: tool.id, name: tool.name, description: tool.description }));
}

async function systemOf(id: ScopeId): Promise<string> {
  const scope = scopeById(id)!;
  const capability = scope.pack && pageIds().includes(scope.pack) ? await loadPageCapability(scope.pack) : null;
  const page = capability ? ({ id: scope.pack!, capability, env: {} as never, state: "", instruction: pageInstruction(capability) } as LoadedPage) : null;
  const listed = listedTools(scope, capability?.tools ?? [], ENVIRONMENT_TOOLS as never, catalogue());
  return `${instructionFor(page, listed, scope)}${page ? `\n\n${page.instruction}` : ""}`;
}

async function directory(): Promise<ToolDirectory> {
  const packs = await Promise.all(pageIds().map(async (id) => ({ ...(await loadPageCapability(id)), id })));
  return { packs: async () => packs, environment: ENVIRONMENT_TOOLS as never, catalogue: catalogue() };
}

describe("what every request of the Copilot carries", () => {
  const sizes: Record<string, number> = {};

  it.each(["chapter", "squads", "planning-studio", "settings", "saga", "project", "books"] as const)("stays within its budget on %s", async (id) => {
    const system = await systemOf(id);
    sizes[id] = system.length;
    expect(system.length, system).toBeLessThanOrEqual(BUDGET[id]);
    expect(system).toContain("- tools_of ");
    // The tools of the other pages are not described: a few ids that belong to pages other than this one are nowhere in it.
    for (const other of ["propose_reader_changes", "propose_ghostwriter_changes", "propose_director_profile"]) if (!system.includes(`${other} {`)) expect(system).not.toContain(`- ${other} `);
  });

  it("stays within its budget in Brainstorm, with the Design tools of the Studio and the read-only tools of the book", async () => {
    const scope = scopeById("planning-studio")!;
    const design = designEnvironmentTools(toolsOfScope(scope).catalogue, DEFAULT_SETTINGS);
    const { brainstormReadToolLines, brainstormReadTools } = await import("@/assistant/brainstorm/readTools");
    const readTools = brainstormReadToolLines(brainstormReadTools(toolsOfScope(scope).catalogue, DEFAULT_SETTINGS));
    expect(readTools.length).toBeGreaterThan(0);
    const text = `${brainstormSystemPrompt("en", compactToolLines(design), { readTools })}\n\n${scopeBrief(scope, i18n.getFixedT("en"))}`;
    sizes.brainstorm = text.length;
    expect(text.length).toBeLessThanOrEqual(BUDGET.brainstorm);
  });

  it("lists no other page's tools on a chapter, and names only the tools of the scope in the environments and the catalogue", async () => {
    const system = await systemOf("chapter");
    expect(system).toContain("- read_chapter ");
    expect(system).not.toContain("propose_squad_changes");
    expect(system).not.toContain("start-editorial-run");
    expect(system).toMatch(/- generate-prose-proposal /);
  });

  it("reports the sizes", async () => {
    const rows: string[] = [];
    for (const id of ["chapter", "squads", "planning-studio", "settings", "saga", "project", "books"] as const) rows.push(`${id}: ${(await systemOf(id)).length}`);
    const studio = scopeById("planning-studio")!;
    const design = designEnvironmentTools(toolsOfScope(studio).catalogue, DEFAULT_SETTINGS);
    rows.push(`brainstorm now: ${brainstormSystemPrompt("en", compactToolLines(design)).length + scopeBrief(studio, i18n.getFixedT("en")).length}; before: ${brainstormSystemPrompt("en", scopedToolLines(design)).length + scopeInstruction(studio, i18n.getFixedT("en")).length}`);
    const index = await toolsIndex(await directory());
    rows.push(`tools_of index: ${index.length}`);
    expect(rows.length).toBeGreaterThan(4);
    expect(index).toContain("read_director —");
  });

  it("answers `tools_of` with the minimal index, then with the detailed lines of a page or of some ids, and says what it cannot find", async () => {
    const dir = await directory();
    const index = await runToolsOf({}, dir);
    expect(index.kind).toBe("data");
    const text = (index as { text: string }).text;
    expect(text).toContain("(page: director)");
    expect(text).toMatch(/- propose_squad_changes — \S+( \S+){0,8}…?\n/);
    expect(text).toContain("(page: environments)");
    expect(text).toContain("- search-book — Search Book");
    for (const line of text.split("\n").filter((entry) => entry.startsWith("- ") && entry.includes(" — ") && !entry.includes("catalogue"))) expect(line.split(" — ")[1].replace("…", "").split(/\s+/).length).toBeLessThanOrEqual(8);
    const page = (await runToolsOf({ page: "director" }, dir)) as { text: string };
    expect(page.text).toMatch(/- propose_director_profile \{"summary"\?/);
    expect(page.text.length).toBeGreaterThan(1_500);
    const ids = (await runToolsOf({ ids: ["read_squads", "start-editorial-run", "search-book", "nope"] }, dir)) as { text: string };
    expect(ids.text).toContain("- read_squads ");
    expect(ids.text).toContain("- start-editorial-run ");
    expect(ids.text).toContain("- search-book: Search Book.");
    expect(ids.text).toContain("Not found: nope.");
    expect((await runToolsOf({ page: "nowhere" }, dir)).kind).toBe("refused");
    expect((await runToolsOf({ extra: 1 }, dir)).kind).toBe("refused");
  });
});
