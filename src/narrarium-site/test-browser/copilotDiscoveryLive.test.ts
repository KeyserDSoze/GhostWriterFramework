import { describe, expect, it } from "vitest";
import fixtures from "./fixtures/copilotDiscovery.json";
import { COPILOT_TURN_TOOL, copilotTurnTool, instructionFor, listedTools, namedTools, type CatalogueTool } from "@/assistant/copilotLoop";
import { loadPageCapability, pageIds, pageInstruction } from "@/assistant/pages/registry";
import type { PageCapability, PageId } from "@/assistant/pages/types";
import { ENVIRONMENT_TOOLS } from "@/assistant/environment/registry";
import { isEnvironmentToolId } from "@/assistant/environment/ids";
import { catalogueArgsLine } from "@/assistant/catalogueArgs";
import { completeToolRouted } from "@/assistant/router";
import { scopeById } from "@/assistant/scopes";
import type { ScopeId } from "@/assistant/scopes/types";
import { ensureBuiltinCopilotToolsRegistered } from "@/assistant/tools/builtinTools";
import { copilotToolRegistry } from "@/assistant/tools/registry";
import { findTools, TOOLS_OF_ID, type ToolDirectory } from "@/assistant/toolsOf";
import { toolTurnOf } from "@/assistant/toolLoop";
import { DEFAULT_SETTINGS, type AppSettings } from "@/types/settings";

/**
 * The discovery eval against a REAL model, on demand: `node scripts/eval-copilot-discovery.mjs` sets the endpoint and runs this file. Without COPILOT_EVAL_ENDPOINT it is
 * skipped, so it never runs in the checks. Each request of the fixtures is sent as the Copilot sends it (the page's prompt, its tools, the packs the request names, the
 * `tools_of` line) through the app's own AI client (`completeToolRouted`); the first round counts as a hit when the model calls the tool the request needs, or calls
 * `tools_of` in a way that would show it (`about` that finds it, or its page, or its id).
 */

const endpoint = process.env.COPILOT_EVAL_ENDPOINT;
const model = process.env.COPILOT_EVAL_MODEL ?? "";

interface Fixture { prompt: string; scope: string; expect: string }

function settings(): AppSettings {
  return {
    ...DEFAULT_SETTINGS,
    ui: { ...DEFAULT_SETTINGS.ui, language: "en" },
    aiIntegrations: [{ id: "eval", name: "Eval", provider: process.env.COPILOT_EVAL_PROVIDER ?? "openai", endpoint: endpoint!, apiKey: process.env.COPILOT_EVAL_API_KEY ?? "", streamMode: "off", chatModels: [{ id: model, name: model, capabilities: ["default", "copilot"], supportsToolCalls: true }] }],
    taskRouting: { copilot: { primary: { integrationId: "eval", model }, fallbacks: [] } },
  } as AppSettings;
}

function catalogue(): CatalogueTool[] {
  ensureBuiltinCopilotToolsRegistered();
  return copilotToolRegistry.list().filter((tool) => tool.handlerId && tool.id !== "answer-from-context" && tool.id !== "edit-page" && !isEnvironmentToolId(tool.id)).map((tool) => ({ id: tool.id, name: tool.name, description: tool.description, keywords: tool.keywords, args: catalogueArgsLine(tool.id) ?? undefined }));
}

const loaded = new Map<PageId, Promise<PageCapability & { id: PageId }>>();
const pack = (id: PageId) => loaded.get(id) ?? loaded.set(id, loadPageCapability(id).then((capability) => ({ ...capability, id }))).get(id)!;

describe.skipIf(!endpoint)("the discovery eval against a model", () => {
  it("measures the first tool the model calls for each request", { timeout: 1_800_000 }, async () => {
    const rows: string[] = [];
    let hits = 0;
    for (const fixture of fixtures as Fixture[]) {
      const scope = scopeById(fixture.scope as ScopeId)!;
      const pageId = scope.pack && pageIds().includes(scope.pack) ? scope.pack : null;
      const capability = pageId ? await pack(pageId) : null;
      const listed = listedTools(scope, capability?.tools ?? [], ENVIRONMENT_TOOLS as never, catalogue());
      const named = await namedTools({ prompt: fixture.prompt, pageId, hasBook: true, bookTools: ENVIRONMENT_TOOLS as never }, pack, listed);
      const page = capability ? ({ id: pageId!, capability, env: {} as never, state: "", instruction: pageInstruction(capability) }) : null;
      const system = `${instructionFor(page as never, listed, scope, named)}${page ? `\n\n${page.instruction}` : ""}`;
      const response = await completeToolRouted<unknown>(settings(), [{ role: "system", content: system }, { role: "user", content: fixture.prompt }], "copilot", copilotTurnTool(), { accountScope: null, label: "copilot:eval" });
      const calls = toolTurnOf(response.output).calls;
      const directory: ToolDirectory = { packs: async () => Promise.all(pageIds().filter((id) => id !== pageId).map(pack)), environment: ENVIRONMENT_TOOLS as never, catalogue: catalogue() };
      const first = calls[0];
      let hit = calls.some((call) => call.tool === fixture.expect);
      if (!hit && first?.tool === TOOLS_OF_ID) {
        const args = (first.args ?? {}) as { about?: string; page?: string; ids?: string[] };
        const pages = (await directory.packs()).filter((entry) => entry.id === args.page).flatMap((entry) => entry.tools.map((tool) => tool.id));
        hit = Boolean(args.ids?.includes(fixture.expect) || pages.includes(fixture.expect) || (args.about && (await findTools(args.about, directory)).some((match) => match.id === fixture.expect)));
      }
      hits += hit ? 1 : 0;
      rows.push(`${hit ? "ok  " : "MISS"} [${fixture.scope}] ${fixture.prompt} → wanted ${fixture.expect}, called ${calls.map((call) => call.tool).join(", ") || "(none)"}`);
    }
    const rate = hits / rows.length;
    process.stdout.write(`\n${rows.join("\n")}\n\nfirst-round hit rate (${COPILOT_TURN_TOOL}): ${hits}/${rows.length} = ${(rate * 100).toFixed(0)}%\n`);
    expect(rows.length).toBeGreaterThan(0);
  });
});
