import { describe, expect, it } from "vitest";
import fixtures from "./fixtures/copilotDiscovery.json";
import { instructionFor, listedTools, namedTools, MAX_NAMED_PACKS, type CatalogueTool } from "@/assistant/copilotLoop";
import { loadPageCapability, packsNamedBy, pageIds } from "@/assistant/pages/registry";
import type { PageCapability, PageId } from "@/assistant/pages/types";
import { ENVIRONMENT_TOOLS } from "@/assistant/environment/registry";
import { isEnvironmentToolId } from "@/assistant/environment/ids";
import { catalogueArgsLine } from "@/assistant/catalogueArgs";
import { scopeById } from "@/assistant/scopes";
import type { ScopeId } from "@/assistant/scopes/types";
import { ensureBuiltinCopilotToolsRegistered } from "@/assistant/tools/builtinTools";
import { copilotToolRegistry } from "@/assistant/tools/registry";
import { findTools, runToolsOf, type ToolDirectory } from "@/assistant/toolsOf";

/**
 * The discovery eval, without a model: for ~60 requests (English and Italian, from a page that is not the one that owns the tool, or from its own), where does the tool
 * the request needs show up? «listed»: in the prompt of the page; «named»: pre-selected because the request names its page (`packsNamedBy`); «about»: found by
 * `tools_of {about}` in a second round; «miss»: only the index would show it. The first-round rate is what the pre-selection earns; each fixture says the latest path it
 * accepts, so a change that moves a tool further away fails. `scripts/eval-copilot-discovery.mjs` runs the same fixtures against a real model, on demand.
 */

interface Fixture { prompt: string; scope: string; expect: string; via: "listed" | "named" | "about" }
const FIXTURES = fixtures as Fixture[];
const RANK = { listed: 0, named: 1, about: 2, miss: 3 } as const;
type Path = keyof typeof RANK;

function catalogue(): CatalogueTool[] {
  ensureBuiltinCopilotToolsRegistered();
  return copilotToolRegistry.list().filter((tool) => tool.handlerId && tool.id !== "answer-from-context" && tool.id !== "edit-page" && !isEnvironmentToolId(tool.id)).map((tool) => ({ id: tool.id, name: tool.name, description: tool.description, keywords: tool.keywords, args: catalogueArgsLine(tool.id) ?? undefined }));
}

const loaded = new Map<PageId, Promise<PageCapability & { id: PageId }>>();
const pack = (id: PageId) => loaded.get(id) ?? loaded.set(id, loadPageCapability(id).then((capability) => ({ ...capability, id }))).get(id)!;

async function pathOf(fixture: Fixture): Promise<Path> {
  const scope = scopeById(fixture.scope as ScopeId)!;
  const pageId = scope.pack && pageIds().includes(scope.pack) ? scope.pack : null;
  const pageTools = pageId ? (await pack(pageId)).tools : [];
  const listed = listedTools(scope, pageTools, ENVIRONMENT_TOOLS as never, catalogue());
  const inListed = [...listed.page, ...listed.environment, ...listed.catalogue].some((tool) => tool.id === fixture.expect);
  if (inListed) return "listed";
  const named = await namedTools({ prompt: fixture.prompt, pageId, hasBook: true, bookTools: ENVIRONMENT_TOOLS as never }, pack, listed);
  if ([...named.packs.flatMap((entry) => entry.tools), ...named.environment].some((tool) => tool.id === fixture.expect)) return "named";
  const directory: ToolDirectory = { packs: async () => Promise.all(pageIds().filter((id) => id !== pageId).map(pack)), environment: ENVIRONMENT_TOOLS as never, catalogue: catalogue() };
  const found = await findTools(fixture.prompt, directory);
  return found.some((match) => match.id === fixture.expect) ? "about" : "miss";
}

describe("discovery of the tools of other pages, measured without a model", () => {
  it("has sixty requests, in both languages, each naming a tool that exists", async () => {
    expect(FIXTURES.length).toBeGreaterThanOrEqual(60);
    ensureBuiltinCopilotToolsRegistered();
    const everything = new Set<string>([...copilotToolRegistry.list().map((tool) => tool.id), ...(await Promise.all(pageIds().map(pack))).flatMap((entry) => entry.tools.map((tool) => tool.id))]);
    for (const fixture of FIXTURES) expect(everything.has(fixture.expect), `${fixture.prompt} → ${fixture.expect}`).toBe(true);
    expect(FIXTURES.filter((fixture) => /[àèéìòù]|\b(?:il|lo|la|cambia|crea|aggiungi|spegni|mostrami|quanto|cerca|chiedi)\b/i.test(fixture.prompt)).length).toBeGreaterThanOrEqual(10);
  });

  it("finds each tool no later than its fixture says, and measures the rate of each path", async () => {
    const results = await Promise.all(FIXTURES.map(async (fixture) => ({ fixture, path: await pathOf(fixture) })));
    const late = results.filter(({ fixture, path }) => RANK[path] > RANK[fixture.via]).map(({ fixture, path }) => `«${fixture.prompt}» → ${fixture.expect}: ${path} (wanted ${fixture.via})`);
    expect(late, late.join("\n")).toEqual([]);
    const count = (path: Path) => results.filter((result) => result.path === path).length;
    const firstRound = count("listed") + count("named");
    // The pre-selection's gain: the first round has the tool for most requests, and `tools_of {about}` for nearly all the rest; only the index is left for few.
    expect(firstRound / results.length, `listed ${count("listed")}, named ${count("named")}, about ${count("about")}, miss ${count("miss")}`).toBeGreaterThanOrEqual(0.8);
    expect((firstRound + count("about")) / results.length).toBeGreaterThanOrEqual(0.95);
  });

  it("names, for a request about another page, that page and no other: the packs are pre-selected by the words the request uses", () => {
    expect(packsNamedBy("Change the director's profile")).toContain("director");
    expect(packsNamedBy("Spegni i lettori")).toContain("readers");
    expect(packsNamedBy("What is the weather")).toEqual([]);
  });

  it("answers `tools_of {about}` with at most five tools, best first, and says when nothing matches", async () => {
    const directory: ToolDirectory = { packs: async () => Promise.all(pageIds().map(pack)), environment: ENVIRONMENT_TOOLS as never, catalogue: catalogue() };
    const found = (await runToolsOf({ about: "turn off the fantasy readers" }, directory)) as { kind: string; text: string };
    expect(found.kind).toBe("data");
    expect(found.text.split("\n").filter((line) => line.startsWith("- ")).length).toBeLessThanOrEqual(5);
    expect(found.text).toContain("- propose_reader_changes ");
    const none = (await runToolsOf({ about: "zzzqqq xxxyyy" }, directory)) as { text: string };
    expect(none.text).toContain("Nothing matches");
    expect((await runToolsOf({ about: "readers", ids: ["read_readers"] }, directory)).kind).toBe("data");
  });

  it("adds lines to the prompt only when a request names a pack, and at most three packs of them", async () => {
    const scope = scopeById("chapter")!;
    const page = await pack("chapter");
    const listed = listedTools(scope, page.tools, ENVIRONMENT_TOOLS as never, catalogue());
    const none = instructionFor({ id: "chapter", capability: page } as never, listed, scope, await namedTools({ prompt: "What happens in this chapter?", pageId: "chapter", hasBook: true, bookTools: ENVIRONMENT_TOOLS as never }, pack, listed));
    expect(none).toBe(instructionFor({ id: "chapter", capability: page } as never, listed, scope));
    const prompt = "Change the director, the readers, the squads and the ghostwriters";
    const many = await namedTools({ prompt, pageId: "chapter", hasBook: true, bookTools: ENVIRONMENT_TOOLS as never }, pack, listed);
    expect(many.packs).toHaveLength(MAX_NAMED_PACKS);
    const grown = instructionFor({ id: "chapter", capability: page } as never, listed, scope, many).length - none.length;
    expect(grown, `three packs add ${grown} characters`).toBeLessThanOrEqual(3_200);
    expect(await namedTools({ prompt, pageId: "chapter", hasBook: false, bookTools: [] }, pack, listed)).toEqual({ packs: [], environment: [] });
  });
});
