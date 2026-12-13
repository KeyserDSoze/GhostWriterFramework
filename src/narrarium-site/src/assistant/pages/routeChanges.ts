import { z } from "zod";
import i18n from "@/i18n";
import "@/i18n/settingsCopilot";
import { formatMoney } from "@/autopilot/runEstimateFormat";
import { moneyContextOf } from "@/costs/useMoney";
import { integrationChatModels } from "@/assistant/llm";
import { toolRefused, type ScopedToolOutcome } from "@/assistant/scopedTools";
import { fingerprint, isRouteChangeShape, type RouteShape, type RouteTargetShape, type SettingsActionOutcome, type SettingsActionPreview } from "@/assistant/settingsActions";
import { pageEditsRefusal } from "@/assistant/pages/proposal";
import { PAGE_TOOL } from "@/assistant/pages/registry";
import type { PageEnv } from "@/assistant/pages/types";
import type { AssistantAction } from "@/assistant/store";
import { ensureBuiltinCopilotToolsRegistered } from "@/assistant/tools/builtinTools";
import { isCopilotToolIdEnabled } from "@/assistant/tools/registry";
import { applyBulkChange, modelChoicesFor, putRoute, targetAt, taskIntegrationChoices, type SkipReason } from "@/router/routerTableModel";
import { CHAT_CAPABILITIES, type AIIntegration, type AIPricing, type AppSettings, type RoutingTarget, type RoutingTaskKind, type TaskRoute } from "@/types/settings";

/**
 * The route of ONE task of the AI router, changed by the Copilot to a model of an integration the author already configured, on the author's confirmation. What it cannot do, in code:
 * name an integration or a model that is not configured, add or edit an integration, read or write a key, raise a routing limit (a route longer than the limit is refused), or touch any
 * other setting — the only thing written is `taskRouting` of that task, through the store of the settings and the save the AI Router page uses. The card shows the price difference per
 * million tokens with the money functions of the app, and can put the previous route back (the Undo of the AI Router page).
 */

export type RouteChangeAction = Extract<AssistantAction, { kind: "confirm-route-change" }>;

const t = (italian: boolean) => {
  const fixed = i18n.getFixedT(italian ? "it" : "en");
  return (key: string, options?: Record<string, unknown>): string => fixed(key, options ?? {}) as string;
};

const CHAT_TASKS = CHAT_CAPABILITIES as readonly RoutingTaskKind[];

export const routeChangeSchema = z.object({
  task: z.string().refine((value) => CHAT_TASKS.includes(value as RoutingTaskKind), { message: "a task of the AI router that takes a chat model" }),
  integration: z.string().trim().min(1).max(200),
  model: z.string().trim().min(1).max(300),
  /** 0 (default): the primary; 1…: that fallback. */
  position: z.number().int().min(0).max(5).optional(),
}).strict();

export type RouteArgs = z.infer<typeof routeChangeSchema>;

/** The names of the integrations the author configured, for a refusal: names only, never an endpoint or a key. */
const configuredNames = (integrations: readonly AIIntegration[]): string => integrations.map((entry) => entry.name || entry.provider).join(", ");

function resolveIntegration(integrations: readonly AIIntegration[], wanted: string): AIIntegration | null {
  const exact = integrations.find((entry) => entry.id === wanted);
  if (exact) return exact;
  const lower = wanted.trim().toLowerCase();
  const named = integrations.filter((entry) => (entry.name || entry.provider).trim().toLowerCase() === lower);
  return named.length === 1 ? named[0] : null;
}

function nameOf(settings: Pick<AppSettings, "aiIntegrations">, target: Pick<RoutingTarget, "integrationId" | "model"> | undefined): string {
  if (!target) return "";
  const integration = (settings.aiIntegrations ?? []).find((entry) => entry.id === target.integrationId);
  return `${integration?.name || integration?.provider || "?"} / ${target.model}`;
}

function priceOf(settings: Pick<AppSettings, "aiIntegrations">, target: Pick<RoutingTarget, "integrationId" | "model"> | undefined): AIPricing | undefined {
  const integration = (settings.aiIntegrations ?? []).find((entry) => entry.id === target?.integrationId);
  if (!integration || !target) return undefined;
  return integrationChatModels(integration).find((model) => model.name === target.model)?.pricing ?? integration.pricing;
}

const copyRoute = (route: TaskRoute | undefined): RouteShape | null => (route ? structuredClone({ ...(route.primary ? { primary: route.primary } : {}), fallbacks: route.fallbacks ?? [] }) as RouteShape : null);

const skipKey = (reason: SkipReason): string => `settingsCopilot.route.refusal.${reason}`;

/** The price lines of a change, with the money functions of the app (`formatMoney`, the currency of the settings): the difference per million tokens, or why there is none. */
function priceLines(settings: AppSettings, from: RoutingTarget | undefined, to: RoutingTarget, italian: boolean): { lines: string[]; warnings: string[] } {
  const say = t(italian);
  const display = moneyContextOf(settings).display;
  const locale = italian ? "it" : "en";
  const before = from ? priceOf(settings, from) : undefined;
  const after = priceOf(settings, to);
  const lines: string[] = [];
  const warnings: string[] = [];
  const unknown: string[] = [];
  if (from && !(before?.inputPerMTok !== undefined && before?.outputPerMTok !== undefined)) unknown.push(nameOf(settings, from));
  if (!(after?.inputPerMTok !== undefined && after?.outputPerMTok !== undefined)) unknown.push(nameOf(settings, to));
  if (unknown.length) {
    warnings.push(say("settingsCopilot.route.priceUnknown", { names: unknown.join(", ") }));
    return { lines, warnings };
  }
  if (!from || !before || !after) return { lines, warnings };
  const change = (a: number, b: number): string => (a > 0 && a !== b ? ` (${b > a ? "+" : "−"}${Math.round(Math.abs(b - a) / a * 100)}%)` : "");
  const input = before.inputPerMTok as number;
  const output = before.outputPerMTok as number;
  lines.push(say("settingsCopilot.route.priceInput", { from: formatMoney(input, display, locale), to: formatMoney(after.inputPerMTok as number, display, locale), change: change(input, after.inputPerMTok as number) }));
  lines.push(say("settingsCopilot.route.priceOutput", { from: formatMoney(output, display, locale), to: formatMoney(after.outputPerMTok as number, display, locale), change: change(output, after.outputPerMTok as number) }));
  const dearer = (after.inputPerMTok as number) > input || (after.outputPerMTok as number) > output;
  const cheaper = (after.inputPerMTok as number) < input || (after.outputPerMTok as number) < output;
  if (dearer) warnings.push(say("settingsCopilot.route.dearer"));
  else if (cheaper) lines.push(say("settingsCopilot.route.cheaper"));
  return { lines, warnings };
}

const taskLabel = (task: string, italian: boolean): string => {
  const label = i18n.getFixedT(italian ? "it" : "en")(`routing.task.${task}`, { defaultValue: task }) as string;
  return label || task;
};

/** Checks a route change against the settings as they are and answers what it would store, or the reason it cannot be done (every reason in the author's language). */
export function planRouteChange(settings: AppSettings, args: { task: string; integration: string; model: string; level: number }, italian: boolean): { ok: true; target: RoutingTarget; routing: NonNullable<AppSettings["taskRouting"]>; before: TaskRoute | undefined; after: TaskRoute | undefined } | { ok: false; text: string } {
  const say = t(italian);
  const task = args.task as RoutingTaskKind;
  const integrations = (settings.aiIntegrations ?? []).filter((entry) => taskIntegrationChoices([entry], task, "").length > 0);
  if (!integrations.length) return { ok: false, text: say("settingsCopilot.route.refusal.noIntegrations") };
  const integration = resolveIntegration(integrations, args.integration);
  if (!integration) return { ok: false, text: say("settingsCopilot.route.refusal.unknownIntegration", { name: args.integration, list: configuredNames(integrations) }) };
  const choices = modelChoicesFor(integrations as AIIntegration[], integration.id, task);
  if (!choices.length) return { ok: false, text: say("settingsCopilot.route.refusal.noModels", { integration: integration.name || integration.provider, task: taskLabel(task, italian) }) };
  if (!choices.includes(args.model)) return { ok: false, text: say("settingsCopilot.route.refusal.unknownModel", { integration: integration.name || integration.provider, model: args.model, task: taskLabel(task, italian), list: choices.join(", ") }) };
  const before = settings.taskRouting?.[task];
  const outcome = applyBulkChange({ routing: settings.taskRouting, integrations: settings.aiIntegrations ?? [], tasks: [task], level: args.level, change: { endpointId: integration.id, model: args.model }, maxCandidates: settings.routingExecution?.maxCandidates ?? null });
  if (!outcome.changed.includes(task)) {
    const reason = outcome.skipped.find((entry) => entry.task === task)?.reason;
    return { ok: false, text: outcome.unchanged.includes(task) ? say("settingsCopilot.route.refusal.unchanged", { task: taskLabel(task, italian) }) : say(reason ? skipKey(reason) : "settingsCopilot.route.refusal.other", { task: taskLabel(task, italian) }) };
  }
  const after = outcome.routing[task];
  const target = targetAt(after, args.level);
  if (!target) return { ok: false, text: say("settingsCopilot.route.refusal.other") };
  return { ok: true, target, routing: outcome.routing, before, after };
}

const routeFingerprint = (settings: Pick<AppSettings, "taskRouting">, task: string): string => fingerprint(settings.taskRouting?.[task as RoutingTaskKind] ?? null);

/** What the tool says of itself to the model; the tool is declared in the pack of the app's pages (`appState.ts`), which calls `runRouteChange`. */
export const ROUTE_CHANGE_DESCRIPTION = "propose that ONE task of the AI router uses another model, among the integrations and models the author already configured (never a new integration, a key, a limit or a tool toggle): the card shows the price difference per million tokens and the author confirms it; it can be put back. `position` 0 is the primary, 1 the first fallback";
export const ROUTE_CHANGE_ARGS = '{ task: "provocateurs"|"copilot"|"ghostwriter"|…, integration: "its name or id", model: "its model", position?: 0 }';

export async function runRouteChange(raw: RouteArgs, env: PageEnv): Promise<ScopedToolOutcome> {
  const refused = pageEditsRefusal(env.settings);
  if (refused) return toolRefused("propose_route_change", refused);
  const say = t(env.italian);
  const level = raw.position ?? 0;
  const plan = planRouteChange(env.settings, { task: raw.task, integration: raw.integration, model: raw.model, level }, env.italian);
  if ("text" in plan) return toolRefused("propose_route_change", plan.text);
  const from = targetAt(plan.before, level);
  const slot = level === 0 ? say("settingsCopilot.route.slot.primary") : say("settingsCopilot.route.slot.fallback", { n: level });
  const prices = priceLines(env.settings, from, plan.target, env.italian);
  const preview: SettingsActionPreview = {
    title: say("settingsCopilot.route.title", { task: taskLabel(raw.task, env.italian), slot, target: nameOf(env.settings, plan.target) }),
    lines: [from ? say("settingsCopilot.route.now", { target: nameOf(env.settings, from) }) : say("settingsCopilot.route.noneNow"), say("settingsCopilot.route.next", { target: nameOf(env.settings, plan.target) }), ...prices.lines],
    warnings: [...prices.warnings, say("settingsCopilot.route.scope")],
    undo: say("settingsCopilot.route.undo"),
    confirm: say("settingsCopilot.route.confirm"),
  };
  const target: RouteTargetShape = { integrationId: plan.target.integrationId, model: plan.target.model, ...(plan.target.thinking ? { thinking: plan.target.thinking } : {}) };
  const message = {
    id: crypto.randomUUID(),
    role: "assistant" as const,
    text: [`**${preview.title}**`, preview.lines.map((line) => `- ${line}`).join("\n"), ...(preview.warnings ?? []).map((line) => `- ${line}`)].filter(Boolean).join("\n\n"),
    action: {
      kind: "confirm-route-change" as const,
      bookId: env.book.id,
      task: raw.task,
      level,
      target,
      before: copyRoute(plan.before),
      preview,
      toolId: PAGE_TOOL,
      owner: env.book.owner,
      repo: env.book.repo,
      branch: env.branch,
      sourceRevision: routeFingerprint(env.settings, raw.task),
      sourceRevisions: {},
      generatedAt: new Date().toISOString(),
    },
  };
  return { tool: "propose_route_change", kind: "proposal", message, text: `${preview.title}: ${preview.lines.join("; ")}. Shown to the author, who confirms it or not: nothing is changed before.` };
}

export interface RouteChangeDeps {
  settings: AppSettings;
  patchSettings: (patch: Pick<AppSettings, "taskRouting">) => void;
  /** The save the AI Router page's settings use (`saveSettingsNow`): resolves when saved, rejects when it could not be. */
  save: () => Promise<unknown>;
  now?: () => Date;
}

/** The store of the settings and its save, as the AI Router page and the routing limit's raise use them (loaded when a change is confirmed). */
export async function liveRouteChangeDeps(): Promise<RouteChangeDeps> {
  const [{ useSettingsStore }, { saveSettingsNow }] = await Promise.all([import("@/store/settingsStore"), import("@/drive/useSettings")]);
  const state = useSettingsStore.getState();
  return { settings: state.settings, patchSettings: state.patchSettings as RouteChangeDeps["patchSettings"], save: saveSettingsNow };
}

const stamp = (deps: Pick<RouteChangeDeps, "now">): string => (deps.now?.() ?? new Date()).toISOString();

/** Why a confirmed route change may not run now, or `null`: the shape, the switch of «Change This Page», and that the task's route is the one the proposal was made on. */
function refusalOf(action: RouteChangeAction, deps: RouteChangeDeps, italian: boolean): string | null {
  const say = t(italian);
  ensureBuiltinCopilotToolsRegistered();
  if (!isRouteChangeShape(action)) return say("settingsCopilot.route.refusal.other");
  if (!isCopilotToolIdEnabled(deps.settings, PAGE_TOOL)) return say("settingsCopilot.route.result.disabled");
  return null;
}

/** Applies a confirmed route change: checked again against the settings now (a forged or stale proposal changes nothing), then the route of that one task is stored and saved. */
export async function executeRouteChange(action: RouteChangeAction, deps: RouteChangeDeps, italian: boolean): Promise<SettingsActionOutcome> {
  const say = t(italian);
  const outcome = (status: SettingsActionOutcome["status"], text: string): SettingsActionOutcome => ({ status, text, at: stamp(deps) });
  const no = refusalOf(action, deps, italian);
  if (no) return outcome("refused", no);
  if (routeFingerprint(deps.settings, action.task) !== action.sourceRevision) return outcome("refused", say("settingsCopilot.route.result.changedMeanwhile", { task: taskLabel(action.task, italian) }));
  const plan = planRouteChange(deps.settings, { task: action.task, integration: action.target.integrationId, model: action.target.model, level: action.level }, italian);
  if ("text" in plan) return outcome("refused", plan.text);
  deps.patchSettings({ taskRouting: plan.routing });
  let saved = true;
  try {
    await deps.save();
  } catch {
    saved = false;
  }
  const done = say("settingsCopilot.route.result.done", { task: taskLabel(action.task, italian), target: nameOf(deps.settings, plan.target) });
  return outcome("done", saved ? done : `${done} ${say("settingsCopilot.route.result.notSaved")}`);
}

/** Puts the previous route of the task back, as the Undo of the AI Router page does (its routing before), while the route is still the one the change made. */
export async function undoRouteChange(action: RouteChangeAction, deps: RouteChangeDeps, italian: boolean): Promise<SettingsActionOutcome> {
  const say = t(italian);
  const outcome = (status: SettingsActionOutcome["status"], text: string): SettingsActionOutcome => ({ status, text, at: stamp(deps) });
  const no = refusalOf(action, deps, italian);
  if (no) return outcome("refused", no);
  const task = action.task as RoutingTaskKind;
  const current = targetAt(deps.settings.taskRouting?.[task], action.level);
  if (!current || current.integrationId !== action.target.integrationId || current.model !== action.target.model) return outcome("refused", say("settingsCopilot.route.result.restoreRefused", { task: taskLabel(action.task, italian) }));
  const restored = action.before ? ({ ...(action.before.primary ? { primary: action.before.primary } : {}), fallbacks: action.before.fallbacks } as TaskRoute) : undefined;
  deps.patchSettings({ taskRouting: putRoute(deps.settings.taskRouting, task, restored) });
  try {
    await deps.save();
  } catch {
    return outcome("restored", `${say("settingsCopilot.route.result.restored", { task: taskLabel(action.task, italian) })} ${say("settingsCopilot.route.result.notSaved")}`);
  }
  return outcome("restored", say("settingsCopilot.route.result.restored", { task: taskLabel(action.task, italian) }));
}
