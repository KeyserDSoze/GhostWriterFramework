import { z } from "zod";
import { budgetLines, type BudgetLine } from "@/costs/budgets";
import { inMonth, summarize, summarizeBy, totalTokens, type UsageSummary } from "@/costs/usageViews";
import { keyCurrency } from "@/costs/money";
import type { UsageRow } from "@/costs/ledger";
import { toolData, type ScopedToolOutcome } from "@/assistant/scopedTools";
import { ROUTE_CHANGE_ARGS, ROUTE_CHANGE_DESCRIPTION, routeChangeSchema, runRouteChange, type RouteArgs } from "@/assistant/pages/routeChanges";
import type { PageCapability, PageEnv, PageTool } from "@/assistant/pages/types";
import type { AppSettings, BookEntry, RoutingTarget } from "@/types/settings";

/**
 * The pages of the app that hold keys, money and sync (Settings, AI integrations, AI router, Costs, GitHub and repository) with the Copilot, read only: what is configured (which
 * integrations and models exist, which task has a route, the limits, which tools of the Copilot are off), what the AI spent and why (by source, task, model, book and day, against the
 * budgets), and the state of the book's repository (branch, what is not published, when it was last checked). The only thing it changes is the route of one task of the router, to a model the author
 * configured already, on the author's confirmation (`routeChanges.ts`); it never sees a secret: every
 * text here is built from a list of the fields that are safe to say, so a key, a token, a password or the address of a server with credentials in it cannot reach a state string,
 * a tool result or a proposal (`appStateRedaction.test.mjs` fills every secret field of the settings with a marker and looks for it).
 */

const PROMPT = [
  "The author is on a page of the app that holds settings, AI integrations, the AI router, costs or the GitHub and repository sync.",
  "You read and explain it. You can only propose (propose_route_change) the route of ONE router task to a model of an integration the author already configured; they see the price difference and confirm. Never change any other setting, budget, limit, integration or sync, never turn a Copilot tool on, never ask for, read, repeat or guess a key, token, password or credential: for the rest say which Settings tab does it.",
  "To explain a cost, call read_costs and answer from its figures (what was spent, by which task and model, in which days) and say what you cannot tell (calls whose price is unknown, estimated amounts). The money is the author's: never suggest a change in their budget limits as if you had made it.",
].join(" ");

const say = (italian: boolean, en: string, it: string): string => (italian ? it : en);

const TOP = 8;

// ─── Settings ───────────────────────────────────────────────────────────────

/** Only where an address points (its host), never what it carries: a key in the path, the query or the user part of an endpoint stays out. */
export function hostOf(endpoint: string | undefined): string {
  if (!endpoint) return "";
  try {
    return new URL(endpoint).host;
  } catch {
    return "";
  }
}

function targetName(settings: AppSettings, target: RoutingTarget | undefined): string {
  if (!target) return "";
  const integration = settings.aiIntegrations.find((entry) => entry.id === target.integrationId);
  return `${integration?.name ?? "?"} / ${target.model}`;
}

/** What the Copilot sees of the settings: the shape of the configuration and its non-secret values; the secrets only as «set» or «not set». */
export function settingsStateText(settings: AppSettings, italian: boolean): string {
  const lines: string[] = [];
  lines.push(say(italian, `Interface: ${settings.ui.language}, theme ${settings.ui.theme}. Currency of the costs: ${settings.costCurrency}.`, `Interfaccia: ${settings.ui.language}, tema ${settings.ui.theme}. Valuta dei costi: ${settings.costCurrency}.`));
  const integrations = settings.aiIntegrations ?? [];
  lines.push(say(italian, `AI integrations (${integrations.length}):`, `Integrazioni AI (${integrations.length}):`));
  for (const integration of integrations) {
    const host = hostOf(integration.endpoint);
    const models = (integration.chatModels ?? []).map((model) => `${model.name}${model.capabilities.length ? ` [${model.capabilities.join(", ")}]` : ""}`);
    const priced = integration.pricing ? say(italian, "prices set", "prezzi impostati") : say(italian, "no prices", "nessun prezzo");
    lines.push(`- ${integration.name} (${integration.provider}${host ? `, ${host}` : ""}): ${integration.apiKey ? say(italian, "key set", "chiave impostata") : say(italian, "no key", "nessuna chiave")}; ${priced}${models.length ? `; ${say(italian, "chat models", "modelli chat")}: ${models.join("; ")}` : ""}`);
  }
  const routes = Object.entries(settings.taskRouting ?? {}).filter(([, route]) => route?.primary);
  lines.push(routes.length
    ? say(italian, `AI router (${routes.length} task${routes.length === 1 ? "" : "s"} with a route):`, `Router AI (${routes.length} task con una rotta):`)
    : say(italian, "AI router: no task has a route of its own (the Default route serves them).", "Router AI: nessun task ha una rotta propria (le serve la rotta predefinita)."));
  for (const [task, route] of routes) lines.push(`- ${task}: ${targetName(settings, route?.primary)}${route?.fallbacks.length ? say(italian, `, then ${route.fallbacks.map((target) => targetName(settings, target)).join(", ")}`, `, poi ${route.fallbacks.map((target) => targetName(settings, target)).join(", ")}`) : ""}`);
  const limits = settings.routingExecution;
  lines.push(say(italian, `Routing limits: at most ${limits.maxCandidates ?? "no limit"} models in a route, ${limits.maxTokenAttempts ?? "no limit"} estimated tokens of fallbacks, ${limits.maxEstimatedCost ?? "no limit"} estimated cost of fallbacks.`, `Limiti del router: al massimo ${limits.maxCandidates ?? "nessun limite"} modelli in una rotta, ${limits.maxTokenAttempts ?? "nessun limite"} token stimati di fallback, ${limits.maxEstimatedCost ?? "nessun limite"} costo stimato di fallback.`));
  const off = Object.entries(settings.copilotTools?.toolOverrides ?? {}).filter(([, override]) => override?.enabled === false).map(([id]) => id);
  const on = Object.entries(settings.copilotTools?.toolOverrides ?? {}).filter(([, override]) => override?.enabled === true).map(([id]) => id);
  lines.push(say(italian, `Tools for Copilot: ${off.length ? `turned off by the author: ${off.join(", ")}` : "none turned off by the author"}${on.length ? `; turned on beyond the defaults: ${on.join(", ")}` : ""}.`, `Strumenti per il Copilot: ${off.length ? `spenti dall'autore: ${off.join(", ")}` : "nessuno spento dall'autore"}${on.length ? `; accesi oltre il predefinito: ${on.join(", ")}` : ""}.`));
  const routesOfSearch = Object.entries(settings.deepSearch?.routes ?? {}).map(([intent, route]) => `${intent}: ${route.primary ?? "-"}`);
  lines.push(say(italian, `Deep search: ${routesOfSearch.join("; ")}; Brave key ${settings.deepSearch?.braveApiKey ? "set" : "not set"}, Tavily key ${settings.deepSearch?.tavilyApiKey ? "set" : "not set"}.`, `Ricerca approfondita: ${routesOfSearch.join("; ")}; chiave Brave ${settings.deepSearch?.braveApiKey ? "impostata" : "non impostata"}, chiave Tavily ${settings.deepSearch?.tavilyApiKey ? "impostata" : "non impostata"}.`));
  lines.push(say(italian, `Speech: speech-to-text ${settings.speech.sttProvider}, text-to-speech ${settings.speech.ttsProvider}.`, `Voce: dettatura ${settings.speech.sttProvider}, lettura ${settings.speech.ttsProvider}.`));
  const repository = settings.repository;
  lines.push(say(italian, `Repository sync: cadence ${repository.syncCadence ?? "five-minutes"}, auto-sync ${repository.autoSync ?? "off"}, publish at official checkpoints ${repository.publishOnOfficialCheckpoints === false ? "no" : "yes"}.`, `Sincronizzazione del repository: cadenza ${repository.syncCadence ?? "five-minutes"}, sincronizzazione automatica ${repository.autoSync ?? "off"}, pubblica ai checkpoint ufficiali ${repository.publishOnOfficialCheckpoints === false ? "no" : "sì"}.`));
  lines.push(say(italian, `GitHub: default token ${settings.defaultGitHubToken ? "set" : "not set"}, ${settings.extraGitHubTokens?.length ?? 0} more token(s). Personal server: ${settings.personalServer?.url ? `set (${hostOf(settings.personalServer.url) || "address set"})` : "not set"}.`, `GitHub: token predefinito ${settings.defaultGitHubToken ? "impostato" : "non impostato"}, ${settings.extraGitHubTokens?.length ?? 0} token in più. Server personale: ${settings.personalServer?.url ? `impostato (${hostOf(settings.personalServer.url) || "indirizzo impostato"})` : "non impostato"}.`));
  return lines.join("\n");
}

// ─── Costs ──────────────────────────────────────────────────────────────────

const plain = (value: number): string => (Math.round(value * 100) / 100).toFixed(2);

/** The money of a summary as «12.40 USD», one figure per currency; measured and estimated apart, as the Costs page keeps them. */
function moneyText(summary: Pick<UsageSummary, "money" | "estimated">, italian: boolean): string {
  const merge = (totals: Record<string, number>): string => {
    const byCurrency = new Map<string, number>();
    for (const [key, value] of Object.entries(totals)) {
      const currency = keyCurrency(key).currency || "?";
      byCurrency.set(currency, (byCurrency.get(currency) ?? 0) + value);
    }
    return [...byCurrency].filter(([, value]) => value !== 0).map(([currency, value]) => `${plain(value)} ${currency}`).join(" + ");
  };
  const measured = merge(summary.money);
  const estimated = merge(summary.estimated);
  return [measured || (estimated ? "" : "0"), estimated ? say(italian, `${measured ? "+ " : ""}${estimated} estimated`, `${measured ? "+ " : ""}${estimated} stimati`) : ""].filter(Boolean).join(" ");
}

/** A number to sort by: the money and the estimate of a summary in any currency, so a ranking is by amount; the figures shown stay by currency. */
const weight = (summary: UsageSummary): number => Object.values(summary.money).reduce((sum, value) => sum + value, 0) + Object.values(summary.estimated).reduce((sum, value) => sum + value, 0);

function breakdown(title: string, groups: Map<string, UsageSummary>, label: (key: string) => string, italian: boolean): string[] {
  const rows = [...groups].sort((left, right) => weight(right[1]) - weight(left[1]) || right[1].calls - left[1].calls).slice(0, TOP);
  if (!rows.length) return [];
  return [title, ...rows.map(([key, summary]) => `- ${label(key)}: ${moneyText(summary, italian)}; ${summary.calls} ${say(italian, "calls", "chiamate")}, ${summary.tasks} ${say(italian, "tasks", "attività")}, ${totalTokens(summary)} tokens${summary.unpricedCalls ? say(italian, `, ${summary.unpricedCalls} call(s) on a model with no price`, `, ${summary.unpricedCalls} chiamata/e su un modello senza prezzo`) : ""}`)];
}

export interface CostsInput {
  rows: readonly UsageRow[];
  settings: Pick<AppSettings, "costBudgets" | "costRates" | "costRelabels" | "costCurrency" | "aiIntegrations" | "books">;
  /** The day of today, `YYYY-MM-DD`. */
  today: string;
  period?: "month" | "all";
  italian: boolean;
}

function budgetLine(line: BudgetLine, italian: boolean, bookName: (id: string) => string): string {
  const scope = line.scope === "global" ? say(italian, "all books", "tutti i libri") : bookName(line.bookId);
  const period = line.period === "month" ? say(italian, "per month", "al mese") : say(italian, "in total", "in totale");
  const state = line.state === "over" ? say(italian, "OVER", "SUPERATO") : line.state === "warn" ? say(italian, "close to the limit", "vicino al limite") : "ok";
  return `- ${scope}, ${period}: ${plain(line.spent)} / ${plain(line.limit)} ${line.currency} (${Math.round(line.ratio * 100)}%, ${state})${line.converted ? say(italian, ", partly converted at the rates of the settings", ", in parte convertito ai cambi delle impostazioni") : ""}${Object.keys(line.uncounted).length ? say(italian, "; some spending in other currencies is not counted", "; parte della spesa in altre valute non è contata") : ""}`;
}

/** What the Costs page says, as text: the money by source, task, model, book and day, and the budgets; every figure is the one the page computes from the same ledger. */
export function costsStateText(input: CostsInput): string {
  const { rows, settings, italian } = input;
  const period = input.period ?? "month";
  const month = input.today.slice(0, 7);
  const relabels = settings.costRelabels;
  const keep = (row: UsageRow): boolean => period === "all" || inMonth(row, month);
  const scoped = rows.filter(keep);
  const total = summarize(scoped, () => true, relabels);
  const bookName = (id: string): string => (id ? settings.books.find((book) => book.id === id)?.name ?? id : say(italian, "no book open", "nessun libro aperto"));
  const integrationName = (id: string): string => (id ? settings.aiIntegrations.find((entry) => entry.id === id)?.name ?? id : "—");
  const lines: string[] = [];
  lines.push(say(italian, `Costs ${period === "month" ? `this month (${month})` : "of all time"}: ${moneyText(total, italian)}; ${total.calls} calls, ${total.tasks} tasks, ${totalTokens(total)} tokens.`, `Costi ${period === "month" ? `di questo mese (${month})` : "di sempre"}: ${moneyText(total, italian)}; ${total.calls} chiamate, ${total.tasks} attività, ${totalTokens(total)} token.`));
  if (total.unknownUsageCalls) lines.push(say(italian, `${total.unknownUsageCalls} call(s) did not report their tokens: their amount is an estimate and is kept apart.`, `${total.unknownUsageCalls} chiamata/e non hanno riportato i token: l'importo è una stima e resta a parte.`));
  if (total.cachedTokens) lines.push(say(italian, `The provider's cache served ${total.cachedTokens} input tokens.`, `La cache del provider ha servito ${total.cachedTokens} token di input.`));
  lines.push(...breakdown(say(italian, "By source (what asked for it):", "Per origine (cosa l'ha richiesto):"), summarizeBy(scoped, (row) => row.source || "other", () => true, relabels), (key) => key, italian));
  lines.push(...breakdown(say(italian, "By task of the router:", "Per task del router:"), summarizeBy(scoped, (row) => row.capability || "—", () => true, relabels), (key) => key, italian));
  lines.push(...breakdown(say(italian, "By model:", "Per modello:"), summarizeBy(scoped, (row) => (row.model ? `${integrationName(row.integrationId)} / ${row.model}` : "—"), () => true, relabels), (key) => key, italian));
  lines.push(...breakdown(say(italian, "By book:", "Per libro:"), summarizeBy(scoped, (row) => row.bookId, () => true, relabels), bookName, italian));
  const days = summarizeBy(scoped, (row) => (/^\d{4}-\d{2}-\d{2}$/.test(row.period) ? row.period : null), () => true, relabels);
  lines.push(...breakdown(say(italian, "The most expensive days:", "I giorni più costosi:"), days, (key) => key, italian));
  const budgets = budgetLines(settings.costBudgets, rows, { today: input.today, rates: settings.costRates ?? [], relabels });
  lines.push(budgets.length ? say(italian, "Budgets (the limits are the author's; this is what they say now):", "Budget (i limiti sono dell'autore; ecco cosa dicono ora):") : say(italian, "No budget is set.", "Nessun budget impostato."), ...budgets.map((line) => budgetLine(line, italian, bookName)));
  return lines.join("\n");
}

function today(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

async function costsText(env: PageEnv, period: "month" | "all"): Promise<string> {
  const [{ useCostsStore }, { usageRows }] = await Promise.all([import("@/costs/costsStore"), import("@/costs/legacyCosts")]);
  const file = useCostsStore.getState().file;
  return costsStateText({ rows: usageRows(file, env.settings.costCurrency), settings: env.settings, today: today(), period, italian: env.italian });
}

// ─── Sync ───────────────────────────────────────────────────────────────────

export interface SyncInput {
  book: Pick<BookEntry, "name" | "owner" | "repo" | "autopilotHost">;
  branch: string;
  settings: Pick<AppSettings, "repository">;
  snapshot: {
    meta: { remoteStatus?: string; remoteCheckedAt?: string; lastFetchAt?: string; cloneComplete?: boolean; cloneStatus?: string; remoteChanged?: boolean; pendingBranch?: { base: string } };
    status: { modified: number; new: number; deleted: number; dirty: number; ahead: number };
  } | null;
  italian: boolean;
}

/** The state of the book's working copy on this device against GitHub: never a token, only counts and times. */
export function syncStateText(input: SyncInput): string {
  const { italian, snapshot } = input;
  const head = say(italian, `Book ${input.book.name}, branch ${input.branch}${input.book.owner === "local" ? " (kept on this device only)" : ""}.`, `Libro ${input.book.name}, ramo ${input.branch}${input.book.owner === "local" ? " (solo su questo dispositivo)" : ""}.`);
  if (!snapshot) return [head, say(italian, "There is no working copy of this book on this device yet.", "Su questo dispositivo non c'è ancora una copia di lavoro di questo libro.")].join("\n");
  const { meta, status } = snapshot;
  return [
    head,
    say(italian, `Not published yet: ${status.modified} modified, ${status.new} new, ${status.deleted} deleted files; ${status.ahead} local commit(s) ahead of GitHub.`, `Non ancora pubblicato: ${status.modified} file modificati, ${status.new} nuovi, ${status.deleted} eliminati; ${status.ahead} commit locali avanti rispetto a GitHub.`),
    say(italian, `GitHub check: ${meta.remoteStatus ?? "not checked"}${meta.remoteCheckedAt ? ` at ${meta.remoteCheckedAt}` : ""}${meta.remoteChanged ? "; GitHub has changes this copy does not have yet" : ""}.`, `Controllo di GitHub: ${meta.remoteStatus ?? "non controllato"}${meta.remoteCheckedAt ? ` alle ${meta.remoteCheckedAt}` : ""}${meta.remoteChanged ? "; GitHub ha modifiche che questa copia non ha ancora" : ""}.`),
    meta.lastFetchAt ? say(italian, `Last fetch: ${meta.lastFetchAt}.`, `Ultimo aggiornamento: ${meta.lastFetchAt}.`) : "",
    meta.cloneComplete === false || (meta.cloneStatus && meta.cloneStatus !== "complete") ? say(italian, `The copy is not complete (${meta.cloneStatus ?? "unverified"}).`, `La copia non è completa (${meta.cloneStatus ?? "non verificata"}).`) : "",
    meta.pendingBranch ? say(italian, `The branch exists only on this device (made from ${meta.pendingBranch.base}); publishing creates it on GitHub.`, `Il ramo esiste solo su questo dispositivo (creato da ${meta.pendingBranch.base}); pubblicarlo lo crea su GitHub.`) : "",
    say(italian, `Sync cadence: ${input.settings.repository.syncCadence ?? "five-minutes"}; auto-sync ${input.settings.repository.autoSync ?? "off"}. Conflicts are solved in the Sync dialog of the page, never by me.`, `Cadenza di sincronizzazione: ${input.settings.repository.syncCadence ?? "five-minutes"}; sincronizzazione automatica ${input.settings.repository.autoSync ?? "off"}. I conflitti si risolvono nella finestra Sincronizzazione della pagina, mai da me.`),
  ].filter(Boolean).join("\n");
}

async function syncText(env: PageEnv): Promise<string> {
  let snapshot: SyncInput["snapshot"] = null;
  try {
    const [{ getLocalRepositoryStatusSnapshot }, { localWorkspaceScope }] = await Promise.all([import("@/repository/localRepository"), import("@/account/deviceIdentity")]);
    snapshot = await getLocalRepositoryStatusSnapshot(env.book.owner, env.book.repo, env.branch, env.accountScope ?? localWorkspaceScope());
  } catch {
    snapshot = null;
  }
  return syncStateText({ book: env.book, branch: env.branch, settings: env.settings, snapshot, italian: env.italian });
}

// ─── The page ───────────────────────────────────────────────────────────────

const none = z.object({}).strict();

const readSettings: PageTool = {
  id: "read_app_settings",
  description: "the settings of the app without any secret: the AI integrations and models, which task has a route, the routing limits, the tools of the Copilot turned off, deep search, speech, sync cadence; keys and tokens only as set or not set",
  args: "{}",
  schema: none as never,
  async run(_args: Record<string, never>, env: PageEnv): Promise<ScopedToolOutcome> {
    return toolData("read_app_settings", settingsStateText(env.settings, env.italian));
  },
};

const readCosts: PageTool = {
  id: "read_costs",
  description: "what the AI spent: the money, calls and tokens by source, task, model, book and day, and the budgets against it; `period` is this month (default) or all time",
  args: '{ period?: "month" | "all" }',
  schema: z.object({ period: z.enum(["month", "all"]).optional() }).strict() as never,
  async run(args: { period?: "month" | "all" }, env: PageEnv): Promise<ScopedToolOutcome> {
    return toolData("read_costs", await costsText(env, args.period ?? "month"));
  },
};

const readSync: PageTool = {
  id: "read_sync_state",
  description: "the sync of the open book with GitHub: branch, files and commits not published yet, when GitHub was last checked, whether the copy is complete; never a token",
  args: "{}",
  schema: none as never,
  async run(_args: Record<string, never>, env: PageEnv): Promise<ScopedToolOutcome> {
    return toolData("read_sync_state", await syncText(env));
  },
};

const proposeRoute: PageTool = {
  id: "propose_route_change",
  description: ROUTE_CHANGE_DESCRIPTION,
  args: ROUTE_CHANGE_ARGS,
  schema: routeChangeSchema as never,
  writes: true,
  run: (args: RouteArgs, env: PageEnv): Promise<ScopedToolOutcome> => runRouteChange(args, env),
};

/** The page the author is on shows what the Copilot reads first: the costs on Costs, the repository on its tabs, the rest of the configuration elsewhere. */
async function load(env: PageEnv): Promise<string> {
  const route = env.context.route;
  const page = route?.kind === "app-page" ? route.page : "";
  if (page === "costs" || page === "settings/costs") return costsText(env, "month");
  if (page === "settings/github" || page === "settings/repository") return [settingsStateText(env.settings, env.italian), await syncText(env)].join("\n");
  return settingsStateText(env.settings, env.italian);
}

export const appStatePage: PageCapability = {
  id: "app-state",
  prompt: PROMPT,
  state: load,
  tools: [readSettings, readCosts, readSync, proposeRoute],
};
