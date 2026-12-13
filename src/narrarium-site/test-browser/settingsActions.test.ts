import { beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { MemoryBookStore } from "narrarium-engine/testing";
import { applyPilotEdit, builtinSquads, loadPilotView, loadSquads, normalizeAutopilotState, pilotPreset, pilotProgress, resolveStages, serializeAutopilotState, type PilotEdit, type PilotPlan } from "narrarium-engine";

// The two changes of the author's own configuration the Copilot may propose — the route of one task, the pilot's plan: shape, refusals, nothing written before the author confirms,
// the engine's own reason on a refused plan, and no key, token or consent anywhere.

const mocks = vi.hoisted(() => ({ store: null as unknown as InstanceType<typeof import("narrarium-engine/testing").MemoryBookStore> }));
vi.mock("@/autopilot/browserStore", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/autopilot/browserStore")>()),
  createBrowserBookStore: () => mocks.store,
}));

import { appStatePage } from "@/assistant/pages/appState";
import { autopilotPage, executePilotEdit, pilotEditOf, type PilotEditAction } from "@/assistant/pages/autopilot";
import { executeRouteChange, planRouteChange, undoRouteChange, type RouteChangeAction, type RouteChangeDeps } from "@/assistant/pages/routeChanges";
import { loadPageCapability, pageIds } from "@/assistant/pages/registry";
import { isPilotEditShape, isProposedPilotEdit, isRouteChangeShape } from "@/assistant/settingsActions";
import { isValidAssistantActionShape } from "@/assistant/actionValidation";
import { ENVIRONMENT_TOOLS } from "@/assistant/environment/registry";
import { planningTools } from "@/assistant/pages/planning";
import { ensureBuiltinCopilotToolsRegistered } from "@/assistant/tools/builtinTools";
import { copilotToolRegistry } from "@/assistant/tools/registry";
import type { PageEnv, PageTool } from "@/assistant/pages/types";
import type { AssistantMessage } from "@/assistant/store";
import { DEFAULT_SETTINGS, type AppSettings, type BookEntry } from "@/types/settings";

const SECRET = "ZZ-SECRET-MARKER";
const BOOK = { id: "book-1", owner: "local", repo: "book-1", name: "The Glass Harbor", tokenIndex: null, addedAt: "now" } as BookEntry;

function settings(patch: Partial<AppSettings> = {}): AppSettings {
  return {
    ...DEFAULT_SETTINGS,
    ui: { ...DEFAULT_SETTINGS.ui, language: "en" },
    costCurrency: "USD",
    defaultGitHubToken: `ghp_${SECRET}`,
    deepSearch: { ...DEFAULT_SETTINGS.deepSearch, braveApiKey: SECRET, tavilyApiKey: SECRET },
    aiIntegrations: [
      { id: "big", name: "Big Cloud", provider: "openai", apiKey: `sk-${SECRET}`, endpoint: `https://user:${SECRET}@api.big.example/v1?key=${SECRET}`, chatModels: [{ id: "m1", name: "gpt-big", capabilities: ["default"], pricing: { inputPerMTok: 10, outputPerMTok: 30 } }] },
      { id: "cheap", name: "Cheap Host", provider: "openai", apiKey: `sk-${SECRET}-2`, chatModels: [{ id: "m2", name: "gpt-mini", capabilities: ["default"], pricing: { inputPerMTok: 0.5, outputPerMTok: 1.5 } }, { id: "m3", name: "gpt-pricey", capabilities: ["default"], pricing: { inputPerMTok: 40, outputPerMTok: 90 } }] },
      { id: "free", name: "No Price", provider: "openai", apiKey: `sk-${SECRET}-3`, chatModels: [{ id: "m4", name: "local-x", capabilities: ["default"] }] },
    ],
    taskRouting: { provocateurs: { primary: { integrationId: "big", model: "gpt-big" }, fallbacks: [] } },
    ...patch,
  } as unknown as AppSettings;
}

function env(current: AppSettings, patch: Partial<PageEnv> = {}): PageEnv {
  return { settings: current, book: BOOK, branch: "main", token: "local", structure: {} as never, context: {} as never, prompt: "x", italian: false, view: null, accountScope: null, ...patch };
}

const tool = (tools: readonly PageTool[], id: string): PageTool => tools.find((entry) => entry.id === id)!;
const routeTool = tool(appStatePage.tools, "propose_route_change");

async function propose(current: AppSettings, args: Record<string, unknown>, patch: Partial<PageEnv> = {}) {
  const parsed = routeTool.schema.safeParse(args);
  if (!parsed.success) return { parsed } as const;
  return { parsed, outcome: await routeTool.run(parsed.data as never, env(current, patch)) } as const;
}

function deps(initial: AppSettings): RouteChangeDeps & { patches: Array<Record<string, unknown>>; current: () => AppSettings } {
  let current = initial;
  const patches: Array<Record<string, unknown>> = [];
  return {
    get settings() { return current; },
    patchSettings: (patch) => { patches.push(patch as Record<string, unknown>); current = { ...current, ...patch }; },
    save: vi.fn(async () => undefined),
    now: () => new Date("2026-12-13T10:00:00Z"),
    patches,
    current: () => current,
  } as never;
}

function routeAction(outcome: { kind: string; message?: AssistantMessage } | undefined): RouteChangeAction {
  if (outcome?.kind !== "proposal") throw new Error(`not a proposal: ${JSON.stringify(outcome)}`);
  const action = (outcome as { message: AssistantMessage }).message.action;
  if (action?.kind !== "confirm-route-change") throw new Error("not a route change");
  return action;
}

describe("propose_route_change", () => {
  it("proposes the route of ONE task with the price difference, and writes nothing before the author confirms", async () => {
    const current = settings();
    const before = JSON.stringify(current.taskRouting);
    const { outcome } = await propose(current, { task: "provocateurs", integration: "Cheap Host", model: "gpt-mini" });
    expect(outcome?.kind).toBe("proposal");
    const action = routeAction(outcome);
    expect(action).toMatchObject({ kind: "confirm-route-change", task: "provocateurs", level: 0, target: { integrationId: "cheap", model: "gpt-mini" }, toolId: "edit-page", before: { primary: { integrationId: "big", model: "gpt-big" }, fallbacks: [] } });
    expect(isValidAssistantActionShape(action)).toBe(true);
    const text = (outcome as { message: AssistantMessage }).message.text;
    expect(text).toContain("Big Cloud / gpt-big");
    expect(text).toContain("Cheap Host / gpt-mini");
    expect(text).toMatch(/Input, per million tokens: \$?10(\.00)? → \$?0\.5/);
    expect(text).toContain("−95%");
    expect(action.preview.undo).toMatch(/put the previous route back/i);
    expect(JSON.stringify(current.taskRouting)).toBe(before);
  });

  it("warns when the new model costs more, and says when a price is missing", async () => {
    const dearer = await propose(settings(), { task: "provocateurs", integration: "cheap", model: "gpt-pricey" });
    expect(routeAction(dearer.outcome).preview.warnings?.join(" ")).toMatch(/costs more per million tokens/);
    const unknown = await propose(settings(), { task: "provocateurs", integration: "free", model: "local-x" });
    expect(routeAction(unknown.outcome).preview.warnings?.join(" ")).toContain("No price is set for No Price / local-x");
  });

  it("says everything in Italian too", async () => {
    const { outcome } = await propose(settings(), { task: "provocateurs", integration: "cheap", model: "gpt-mini" }, { italian: true });
    const action = routeAction(outcome);
    expect(action.preview.confirm).toBe("Cambia la rotta");
    expect((outcome as { message: AssistantMessage }).message.text).toContain("Nuovo:");
    expect(action.preview.warnings?.join(" ")).toContain("restano come sono");
  });

  it("cannot name an integration or a model that is not configured, and says which are", async () => {
    const unknownIntegration = await propose(settings(), { task: "provocateurs", integration: "Shiny New AI", model: "gpt-9" });
    expect(unknownIntegration.outcome).toMatchObject({ kind: "refused" });
    expect(unknownIntegration.outcome?.text).toContain("Big Cloud, Cheap Host, No Price");
    expect(unknownIntegration.outcome?.text).toContain("not from here");
    const unknownModel = await propose(settings(), { task: "provocateurs", integration: "cheap", model: "gpt-9" });
    expect(unknownModel.outcome).toMatchObject({ kind: "refused" });
    expect(unknownModel.outcome?.text).toContain("gpt-mini, gpt-pricey");
    const none = await propose(settings({ aiIntegrations: [] }), { task: "provocateurs", integration: "cheap", model: "gpt-mini" });
    expect(none.outcome?.text).toContain("No AI integration is configured");
  });

  it("has no field for a key, an endpoint, a token, an account, a limit or a tool toggle, and takes chat tasks only", async () => {
    for (const extra of [{ apiKey: "sk-x" }, { endpoint: "https://x" }, { token: "t" }, { account: "a" }, { maxCandidates: 9 }, { copilotTools: {} }, { enableTool: "edit-page" }, { newIntegration: { name: "x" } }]) {
      expect((await propose(settings(), { task: "provocateurs", integration: "cheap", model: "gpt-mini", ...extra })).parsed.success).toBe(false);
    }
    expect((await propose(settings(), { task: "tts", integration: "cheap", model: "gpt-mini" })).parsed.success).toBe(false);
    expect((await propose(settings(), { task: "nonsense", integration: "cheap", model: "gpt-mini" })).parsed.success).toBe(false);
    expect(routeTool.args).not.toMatch(/key|token|password|secret/i);
  });

  it("does not raise a routing limit: a fallback beyond the limit, or with a gap, is refused", async () => {
    const limited = settings({ routingExecution: { maxCandidates: 1, maxTokenAttempts: null, maxEstimatedCost: null } });
    expect((await propose(limited, { task: "provocateurs", integration: "cheap", model: "gpt-mini", position: 1 })).outcome?.text).toContain("routing limit");
    const gap = await propose(settings(), { task: "provocateurs", integration: "cheap", model: "gpt-mini", position: 3 });
    expect(gap.outcome?.kind).toBe("refused");
    expect((await propose(settings(), { task: "provocateurs", integration: "big", model: "gpt-big" })).outcome?.text).toContain("nothing to change");
  });

  it("can add a fallback right after the primary", async () => {
    const { outcome } = await propose(settings(), { task: "provocateurs", integration: "cheap", model: "gpt-mini", position: 1 });
    expect(routeAction(outcome)).toMatchObject({ level: 1, target: { integrationId: "cheap", model: "gpt-mini" } });
  });

  it("is refused when the author turned «Change This Page» off: the Copilot cannot enable a disabled tool", async () => {
    const off = settings({ copilotTools: { toolOverrides: { "edit-page": { enabled: false } } } } as never);
    const { outcome } = await propose(off, { task: "provocateurs", integration: "cheap", model: "gpt-mini" });
    expect(outcome).toMatchObject({ kind: "refused" });
    expect(outcome?.text).toContain("turned off");
  });

  it("never carries a key, a token or a secret into the proposal, the card, the outcome or the saved action", async () => {
    const current = settings();
    const { outcome } = await propose(current, { task: "provocateurs", integration: "Cheap Host", model: "gpt-mini" });
    const action = routeAction(outcome);
    const d = deps(current);
    const done = await executeRouteChange(action, d, false);
    const undone = await undoRouteChange({ ...action, outcome: done }, d, false);
    const everything = JSON.stringify([outcome, action, done, undone, d.patches]);
    expect(everything).not.toContain(SECRET);
    expect(everything).not.toContain("ghp_");
    expect(everything).not.toContain("sk-");
    expect(everything).not.toContain("api.big.example");
  });
});

describe("a confirmed route change", () => {
  it("writes only the route of that task, through the settings store and its save, and can be put back", async () => {
    const current = settings();
    const action = routeAction((await propose(current, { task: "provocateurs", integration: "cheap", model: "gpt-mini" })).outcome);
    const d = deps(current);
    const done = await executeRouteChange(action, d, false);
    expect(done).toMatchObject({ status: "done" });
    expect(done.text).toContain("Cheap Host / gpt-mini");
    expect(d.patches).toHaveLength(1);
    expect(Object.keys(d.patches[0]!)).toEqual(["taskRouting"]);
    expect(d.save).toHaveBeenCalledTimes(1);
    expect(d.current().taskRouting?.provocateurs?.primary).toEqual({ integrationId: "cheap", model: "gpt-mini" });
    expect(d.current().copilotTools).toEqual(current.copilotTools);
    expect(d.current().routingExecution).toEqual(current.routingExecution);

    const restored = await undoRouteChange({ ...action, outcome: done }, d, false);
    expect(restored.status).toBe("restored");
    expect(d.current().taskRouting?.provocateurs).toEqual({ primary: { integrationId: "big", model: "gpt-big" }, fallbacks: [] });
  });

  it("restores «no route of its own» when the task had none", async () => {
    const current = settings({ taskRouting: {} });
    const action = routeAction((await propose(current, { task: "auditors", integration: "cheap", model: "gpt-mini" })).outcome);
    expect(action.before).toBeNull();
    const d = deps(current);
    const done = await executeRouteChange(action, d, false);
    expect(d.current().taskRouting?.auditors?.primary?.model).toBe("gpt-mini");
    await undoRouteChange({ ...action, outcome: done }, d, false);
    expect(d.current().taskRouting?.auditors).toBeUndefined();
  });

  it("changes nothing when the route changed after the proposal, when the tool is off, or when the action was forged", async () => {
    const current = settings();
    const action = routeAction((await propose(current, { task: "provocateurs", integration: "cheap", model: "gpt-mini" })).outcome);
    const moved = deps(settings({ taskRouting: { provocateurs: { primary: { integrationId: "cheap", model: "gpt-pricey" }, fallbacks: [] } } }));
    expect((await executeRouteChange(action, moved, false)).text).toContain("changed after this proposal");
    expect(moved.patches).toHaveLength(0);

    const off = deps(settings({ copilotTools: { toolOverrides: { "edit-page": { enabled: false } } } } as never));
    expect((await executeRouteChange(action, off, false)).status).toBe("refused");
    expect(off.patches).toHaveLength(0);

    const forged = { ...action, target: { integrationId: "evil", model: "gpt-x" } } as RouteChangeAction;
    const d = deps(current);
    const refused = await executeRouteChange(forged, d, false);
    expect(refused.status).toBe("refused");
    expect(refused.text).toContain("no AI integration called");
    expect(d.patches).toHaveLength(0);
    expect(isRouteChangeShape({ ...action, target: { ...action.target, apiKey: "sk-x" } })).toBe(false);
    expect(isRouteChangeShape({ ...action, before: { primary: { integrationId: "big", model: "m", apiKey: "k" }, fallbacks: [] } })).toBe(false);
  });

  it("says when saving did not finish, and does not put back a route changed again since", async () => {
    const current = settings();
    const action = routeAction((await propose(current, { task: "provocateurs", integration: "cheap", model: "gpt-mini" })).outcome);
    const d = deps(current);
    (d.save as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new Error("offline"));
    expect((await executeRouteChange(action, d, false)).text).toContain("saving it to your account did not finish");
    const other = deps(settings({ taskRouting: { provocateurs: { primary: { integrationId: "free", model: "local-x" }, fallbacks: [] } } }));
    expect((await undoRouteChange(action, other, false)).status).toBe("refused");
    expect(other.patches).toHaveLength(0);
  });

  it("plans a change by the same functions the router table uses", () => {
    const planned = planRouteChange(settings(), { task: "provocateurs", integration: "cheap", model: "gpt-mini", level: 0 }, false);
    expect(planned.ok && planned.routing.provocateurs?.primary).toEqual({ integrationId: "cheap", model: "gpt-mini" });
  });
});

// ─── the pilot ────────────────────────────────────────────────────────────────

const ROSTER = { language: "en", director: null, brainstormers: [], ghostwriters: [], provocateurs: [], guardians: [], auditors: [], readers: [], researchers: [] } as never;

function plan(patch: Partial<PilotPlan> = {}): PilotPlan {
  const base = pilotPreset("auto-design", { roster: ROSTER, prompt: "" });
  return { ...base, directorMayApprove: true, resolved: resolveStages(base, builtinSquads("en")), ...patch };
}

function seed(pilot: PilotPlan | null): void {
  const state = normalizeAutopilotState({ status: "paused", phase: "plan" });
  if (pilot) state.options.pilot = pilot;
  mocks.store = new MemoryBookStore({ "book.md": "---\ntitle: T\n---\n", "autopilot/state.json": serializeAutopilotState(state) });
}

const pilotTool = tool(autopilotPage.tools, "propose_pilot_edit");

async function proposePilot(args: Record<string, unknown>, patch: Partial<PageEnv> = {}) {
  const parsed = pilotTool.schema.safeParse(args);
  if (!parsed.success) return { parsed } as const;
  return { parsed, outcome: await pilotTool.run(parsed.data as never, env(settings(), patch)) } as const;
}

function pilotAction(outcome: { kind: string } | undefined): PilotEditAction {
  if (outcome?.kind !== "proposal") throw new Error(`not a proposal: ${JSON.stringify(outcome)}`);
  const action = (outcome as unknown as { message: AssistantMessage }).message.action;
  if (action?.kind !== "confirm-pilot-edit") throw new Error("not a pilot edit");
  return action;
}

/** The runtime's `updatePilot` as the autopilot's session runs it: the engine's own `applyPilotEdit` over the plan and the book. */
function runtimeOf(live: { plan: PilotPlan }) {
  return {
    updatePilot: vi.fn(async (_bookId: string, edit: PilotEdit) => {
      const view = await loadPilotView(mocks.store as never, live.plan);
      const progress = pilotProgress(view, live.plan);
      const squads = (await loadSquads(mocks.store as never, { language: "en" })).squads;
      const result = applyPilotEdit(live.plan, edit, progress, null, squads);
      return result.problems.length ? { ...result, plan: live.plan, effect: [] } : result;
    }),
  };
}

describe("propose_pilot_edit", () => {
  beforeEach(() => seed(plan()));

  it("proposes a change of the plan the engine accepts, and writes nothing before the author confirms", async () => {
    const before = await mocks.store.read("autopilot/state.json");
    const { outcome } = await proposePilot({ stopAfter: "design-create", confirmEach: false });
    const action = pilotAction(outcome);
    expect(action).toMatchObject({ kind: "confirm-pilot-edit", toolId: "edit-page", edit: { stopAfter: "design-create", confirmEach: false } });
    expect(isValidAssistantActionShape(action)).toBe(true);
    expect(action.preview.lines.join(" ")).toContain("Stop after");
    expect(action.preview.undo).toMatch(/no Undo/i);
    expect((await mocks.store.read("autopilot/state.json"))?.content).toBe(before?.content);
  });

  it("shows a confirmEach turned off as a warning row", async () => {
    seed(plan({ confirmEach: true }));
    const { outcome } = await proposePilot({ confirmEach: false });
    expect(pilotAction(outcome).preview.warnings?.join(" ")).toContain("no longer wait for you before each stage");
  });

  it("refuses with the engine's own reason when applyPilotEdit refuses (an unknown squad)", async () => {
    const { outcome } = await proposePilot({ stages: { "design-create": { squad: "no-such-squad" } } });
    expect(outcome).toMatchObject({ kind: "refused" });
    expect(outcome?.text).toContain("There is no editorial squad «no-such-squad».");
  });

  it("refuses the consent the engine holds, in the engine's words, and offers no way to give it", async () => {
    seed(plan({ directorMayApprove: false, stopAfter: null }));
    const { outcome } = await proposePilot({ validate: "each" });
    expect(outcome).toMatchObject({ kind: "refused" });
    expect(outcome?.text).toContain("until you consent");
  });

  it("says when there is no plan, and when the edit changes nothing", async () => {
    seed(null);
    expect((await proposePilot({ validate: "each" })).outcome?.text).toContain("no plan yet");
    seed(plan({ validate: "end" }));
    expect((await proposePilot({ validate: "end" })).outcome?.text).toContain("nothing to change");
  });

  it("has no field for the author's consent or the budget: the schema, the shape check and the engine's edit refuse them", async () => {
    for (const extra of [{ directorMayApprove: true }, { budget: { maxCost: 99 } }, { start: true }, { pause: true }, { resume: true }]) {
      expect((await proposePilot({ validate: "each", ...extra })).parsed.success).toBe(false);
    }
    expect((await proposePilot({})).parsed.success).toBe(true);
    expect(isProposedPilotEdit({ validate: "each", directorMayApprove: true })).toBe(false);
    expect(isProposedPilotEdit({})).toBe(false);
    expect(isPilotEditShape({ kind: "confirm-pilot-edit", bookId: "b", edit: { directorMayApprove: true }, preview: { title: "t", lines: [], undo: "u", confirm: "c" } })).toBe(false);
    expect(pilotEditOf({ validate: "each", directorMayApprove: true, budget: { maxCost: 1 } } as never)).toEqual({ validate: "each" });
  });

  it("is refused when «Change This Page» is off", async () => {
    const off = settings({ copilotTools: { toolOverrides: { "edit-page": { enabled: false } } } } as never);
    const outcome = await pilotTool.run({ validate: "each" } as never, env(off));
    expect(outcome).toMatchObject({ kind: "refused" });
  });
});

describe("a confirmed pilot edit", () => {
  beforeEach(() => seed(plan({ stopAfter: null })));

  const execution = (action: PilotEditAction, live: { plan: PilotPlan }, patch: Partial<Parameters<typeof executePilotEdit>[0]> = {}) => ({ action, book: BOOK, branch: "main", token: "local", settings: settings(), italian: false, runtime: runtimeOf(live), now: () => new Date("2026-12-13T10:00:00Z"), ...patch });

  it("goes through the runtime's updatePilot with only the edit's own fields, and says what the engine did", async () => {
    const live = { plan: plan({ stopAfter: null }) };
    const action = pilotAction((await proposePilot({ stopAfter: "design-create" })).outcome);
    const input = execution(action, live);
    const done = await executePilotEdit(input);
    expect(done.status).toBe("done");
    expect(input.runtime.updatePilot).toHaveBeenCalledWith("book-1", { stopAfter: "design-create" });
    expect(done.text).toContain("The plan was changed.");
  });

  it("shows the engine's own reason on the card when applyPilotEdit refuses it at that moment", async () => {
    const live = { plan: plan({ stopAfter: null }) };
    const action = pilotAction((await proposePilot({ stopAfter: "design-create" })).outcome);
    // The stage ends up done between the proposal and the confirmation: the engine refuses, and its words are the card's.
    const runtime = { updatePilot: vi.fn(async () => ({ plan: live.plan, effect: [], problems: [{ path: "stopAfter", code: "stage-done", message: "design-create is over already." }] })) };
    const done = await executePilotEdit(execution(action, live, { runtime }));
    expect(done.status).toBe("refused");
    expect(done.text).toContain("design-create is over already.");
  });

  it("changes nothing when the plan changed after the proposal, when the tool is off, or when the action carries a consent", async () => {
    const live = { plan: plan({ stopAfter: null }) };
    const action = pilotAction((await proposePilot({ stopAfter: "design-create" })).outcome);
    seed(plan({ stopAfter: "design-validate" }));
    const moved = execution(action, live);
    expect((await executePilotEdit(moved)).text).toContain("changed after this proposal");
    expect(moved.runtime.updatePilot).not.toHaveBeenCalled();

    seed(plan({ stopAfter: null }));
    const off = execution(action, live, { settings: settings({ copilotTools: { toolOverrides: { "edit-page": { enabled: false } } } } as never) });
    expect((await executePilotEdit(off)).status).toBe("refused");
    expect(off.runtime.updatePilot).not.toHaveBeenCalled();

    const forged = { ...action, edit: { ...action.edit, directorMayApprove: true } } as unknown as PilotEditAction;
    const stopped = execution(forged, live);
    expect((await executePilotEdit(stopped)).status).toBe("refused");
    expect(stopped.runtime.updatePilot).not.toHaveBeenCalled();
  });

  it("reports a failure of the runtime as it is", async () => {
    const live = { plan: plan({ stopAfter: null }) };
    const action = pilotAction((await proposePilot({ stopAfter: "design-create" })).outcome);
    const runtime = { updatePilot: vi.fn(async () => { throw new Error("The autopilot is busy."); }) };
    expect(await executePilotEdit(execution(action, live, { runtime }))).toMatchObject({ status: "failed", text: "The autopilot is busy." });
  });
});

describe("no tool of the Copilot has a field for the author's consent", () => {
  const CONSENT = /directorMayApprove|director_may_approve|mayApprove/i;

  it("is in none of the schemas, arguments or descriptions of the page packs, the environment tools, the Brainstorm tools or the catalogue", async () => {
    const texts: string[] = [];
    const packs = await Promise.all(pageIds().map((id) => loadPageCapability(id)));
    for (const pack of packs) {
      texts.push(JSON.stringify(pack.proposeParameters ?? {}));
      for (const entry of pack.tools) {
        texts.push(entry.id, entry.args, entry.description, JSON.stringify(z.toJSONSchema(entry.schema as unknown as z.ZodType, { unrepresentable: "any" })));
      }
    }
    for (const entry of ENVIRONMENT_TOOLS) texts.push(entry.id, entry.args, entry.description, JSON.stringify(z.toJSONSchema(entry.schema as unknown as z.ZodType, { unrepresentable: "any" })));
    for (const entry of planningTools) texts.push(entry.id, JSON.stringify(entry));
    ensureBuiltinCopilotToolsRegistered();
    for (const descriptor of copilotToolRegistry.list()) texts.push(JSON.stringify(descriptor));
    expect(texts.length).toBeGreaterThan(100);
    expect(texts.filter((text) => CONSENT.test(text))).toEqual([]);
  });
});
