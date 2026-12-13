import { z } from "zod";
import { applyPilotEdit, environmentSelectionPending, environmentStageInProgress, estimatePilot, loadPilotView, loadSquads, parseAutopilotState, pendingPlanningGate, pilotNext, pilotProgress, type AutopilotState, type BookStore, type PilotEdit, type PilotInput, type PilotPlan, type PilotStageId, type PilotSummary, type StageProgress } from "narrarium-engine";
import i18n from "@/i18n";
import "@/i18n/settingsCopilot";
import { pilotEffect, pilotText, pilotWaitsOnAuthor, PILOT_STAGE_ORDER } from "@/autopilot/pilotModel";
import { toolData, toolRefused, type ScopedToolOutcome } from "@/assistant/scopedTools";
import { fingerprint, isPilotEditShape, PILOT_STAGE_IDS, type ProposedPilotEdit, type SettingsActionOutcome, type SettingsActionPreview } from "@/assistant/settingsActions";
import { pageEditsRefusal, readPageFiles } from "@/assistant/pages/proposal";
import { PAGE_TOOL } from "@/assistant/pages/registry";
import type { PageCapability, PageEnv, PageTool } from "@/assistant/pages/types";
import type { AssistantAction } from "@/assistant/store";
import { ensureBuiltinCopilotToolsRegistered } from "@/assistant/tools/builtinTools";
import { isCopilotToolIdEnabled } from "@/assistant/tools/registry";
import type { AppSettings, BookEntry } from "@/types/settings";

/**
 * The pilot of the book with the Copilot: what the autopilot is doing (its status, the six stages with their progress, the squad of each, the plan's limits, the budget, what waits
 * for the author) and what it does next (the engine's `pilotNext`, the same words as the primary button). The Copilot never starts, resumes, stops it, never answers its questions and
 * never writes `autopilot/*`. The one thing it changes is the pilot's plan (`propose_pilot_edit`): a card the author confirms, applied by the engine's own `applyPilotEdit` through the
 * runtime's `updatePilot`, with every refusal of the engine said as it is. The author's consent that the Director's approvals stand for theirs is not part of anything it sees, says or
 * proposes: it is the author's alone, set only in the plan dialog, and no schema of the Copilot has a field for it.
 */

const STATE_FILE = "autopilot/state.json";

const PROMPT = [
  "The author is looking at the pilot of the book's autopilot: its six stages (Design, Scripts and Writing, each created and then validated), the squad each uses, its progress, its budget and what it does next.",
  "You read and explain it, and you can propose a change of its plan with propose_pilot_edit (a stage on or off, a stage's squad, where it stops, validating each unit or all at the end, asking before each stage, the chapters): the author sees the change and confirms it, and the engine may refuse it, with its reason. You never start, resume, pause or stop the autopilot, never answer its questions for the author and never edit its files: for those say which button of the page does it (the primary button says what comes next).",
  "Do not say, guess or change whether the author allowed the Director to approve alone; that is the author's own setting in the plan dialog, and you have no way to set it. The budget is not changed from here.",
].join(" ");

const say = (italian: boolean, en: string, it: string): string => (italian ? it : en);

/** The state of the book's autopilot, as the saved file says it: the working copy of this device first (where the autopilot commits), else the repository. `null`: never started. */
async function readState(env: Pick<PageEnv, "book" | "branch" | "token">): Promise<AutopilotState | null> {
  try {
    const { createBrowserBookStore } = await import("@/autopilot/browserStore");
    const file = await createBrowserBookStore(env.book, env.branch).read(STATE_FILE);
    return file ? parseAutopilotState(file.content) : null;
  } catch {
    const files = await readPageFiles(env, [STATE_FILE]);
    const raw = files.get(STATE_FILE)?.content ?? null;
    return raw ? parseAutopilotState(raw) : null;
  }
}

/** The pilot as the engine reads it over the book as it is: the same `pilotProgress` and `pilotNext` the page shows. `null` when the book cannot be read. */
export async function pilotSummaryOf(store: BookStore, state: AutopilotState | null, where: "browser" | "server" = "browser"): Promise<PilotSummary | null> {
  try {
    const plan = state?.options.pilot ?? null;
    const view = await loadPilotView(store, plan);
    const progress = pilotProgress(view, plan);
    const selection = state?.editorial?.selection;
    const hold = selection?.hold;
    const editorialReady = Boolean(state?.editorial && !state.editorial.runs.length && !environmentSelectionPending(selection));
    const pausedBy: PilotInput["autopilot"]["pausedBy"] = state?.status !== "paused" ? null
      : state.stoppedBy === "server-shutdown" ? "server"
        : hold ? (hold.kind === "stage-end" ? "stage-end" : "gate")
          : state.limitReached ? (state.limitReached.kind === "review-rounds" ? "limit" : "budget")
            : "author";
    const input: PilotInput = {
      plan,
      progress,
      autopilot: {
        status: state?.status ?? "idle",
        editorialReady,
        question: Boolean(state?.question),
        error: state?.status === "error",
        planGate: state ? pendingPlanningGate(state)?.kind ?? null : null,
        running: state?.status === "running",
        pausedBy,
      },
      where,
    };
    return { next: pilotNext(input), progress, plan };
  } catch {
    return null;
  }
}

async function loadSummary(env: PageEnv, state: AutopilotState | null): Promise<PilotSummary | null> {
  try {
    const { createBrowserBookStore } = await import("@/autopilot/browserStore");
    return await pilotSummaryOf(createBrowserBookStore(env.book, env.branch), state, env.book.autopilotHost === "server" ? "server" : "browser");
  } catch {
    return null;
  }
}

const STAGE_STATE_WORDS: Record<StageProgress["state"], { en: string; it: string }> = {
  off: { en: "off", it: "spenta" },
  blocked: { en: "blocked", it: "bloccata" },
  todo: { en: "not started", it: "da iniziare" },
  working: { en: "working", it: "in corso" },
  "waiting-decision": { en: "waiting for a decision", it: "in attesa di una decisione" },
  partial: { en: "partly done", it: "a metà" },
  done: { en: "done", it: "finita" },
};

const STAGE_NAMES: Record<PilotStageId, { en: string; it: string }> = {
  "design-create": { en: "Design · create", it: "Progetto · crea" },
  "design-validate": { en: "Design · validate", it: "Progetto · valida" },
  "scripting-create": { en: "Scripts · create", it: "Script · crea" },
  "scripting-validate": { en: "Scripts · validate", it: "Script · valida" },
  "writing-create": { en: "Writing · create", it: "Scrittura · crea" },
  "writing-validate": { en: "Writing · validate", it: "Scrittura · valida" },
};

const clip = (text: string, max = 280): string => {
  const clean = text.replace(/\s+/g, " ").trim();
  return clean.length > max ? `${clean.slice(0, max - 1).trimEnd()}…` : clean;
};

function stageLines(summary: PilotSummary, italian: boolean): string[] {
  const language = italian ? "it" : "en";
  return PILOT_STAGE_ORDER.map((stage) => {
    const progress = summary.progress[stage];
    const entry = summary.plan?.stages[stage];
    const resolved = summary.plan?.resolved[stage];
    const on = entry ? entry.on : progress.state !== "off";
    const parts = [
      `${pilotText(STAGE_NAMES[stage], language)}: ${pilotText(on ? STAGE_STATE_WORDS[progress.state] : STAGE_STATE_WORDS.off, language)}`,
      on ? `${progress.done}/${progress.total}` : "",
      on && progress.proposals > 0 ? say(italian, `${progress.proposals} proposal${progress.proposals === 1 ? "" : "s"} to choose`, `${progress.proposals} propost${progress.proposals === 1 ? "a" : "e"} da scegliere`) : "",
      on && entry ? say(italian, `squad ${resolved?.squadName ?? entry.squad}`, `squadra ${resolved?.squadName ?? entry.squad}`) : "",
      on && progress.reason ? `(${progress.reason})` : "",
    ].filter(Boolean);
    return `- ${parts.join("; ")}`;
  });
}

function planLines(summary: PilotSummary, italian: boolean): string[] {
  const plan = summary.plan;
  if (!plan) return [say(italian, "No plan is saved yet: every stage is on, with the book's default squads.", "Nessun piano salvato: ogni fase è attiva, con le squadre predefinite del libro.")];
  const language = italian ? "it" : "en";
  const budget = plan.budget;
  const money = budget.maxCost !== undefined ? `${budget.maxCost}${budget.currency ? ` ${budget.currency}` : ""}` : "";
  const cap = [money, budget.maxTokens ? `${budget.maxTokens} tokens` : ""].filter(Boolean).join(" / ");
  return [
    plan.preset ? `Preset: ${plan.preset}.` : "",
    say(italian, `Validation: ${plan.validate === "each" ? "each unit as it is created" : "all units after they are created"}.`, `Validazione: ${plan.validate === "each" ? "ogni unità appena creata" : "tutte le unità dopo la creazione"}.`),
    plan.stopAfter ? say(italian, `It stops after: ${pilotText(STAGE_NAMES[plan.stopAfter], language)}.`, `Si ferma dopo: ${pilotText(STAGE_NAMES[plan.stopAfter], language)}.`) : say(italian, "It does not stop between stages.", "Non si ferma tra una fase e l'altra."),
    plan.confirmEach ? say(italian, "It asks before each stage.", "Chiede conferma prima di ogni fase.") : "",
    say(italian, `Chapters: ${plan.chapters === "all" ? "all" : plan.chapters.join(", ")}.`, `Capitoli: ${plan.chapters === "all" ? "tutti" : plan.chapters.join(", ")}.`),
    cap ? say(italian, `Budget of the pilot: ${cap}.`, `Budget del pilota: ${cap}.`) : say(italian, "No budget cap on the pilot itself.", "Nessun tetto di budget sul pilota stesso."),
  ].filter(Boolean);
}

function estimateLine(summary: PilotSummary, italian: boolean): string {
  if (!summary.plan) return "";
  try {
    const { calls, cost, minutes } = estimatePilot(summary.plan, summary.progress, { language: italian ? "it" : "en" }).total;
    if (calls.max === 0) return "";
    const money = cost ? `, ${cost.min.toFixed(2)}–${cost.max.toFixed(2)} ${cost.currency}` : say(italian, ", price unknown", ", prezzo non noto");
    const time = minutes ? say(italian, `, ${minutes.min}–${minutes.max} minutes`, `, ${minutes.min}–${minutes.max} minuti`) : "";
    return say(italian, `Estimate of what is left: ${calls.min}–${calls.max} calls${money}${time}.`, `Stima di ciò che resta: ${calls.min}–${calls.max} chiamate${money}${time}.`);
  } catch {
    return "";
  }
}

/** What the Copilot sees of the pilot, as text: never the plan's roster, the author's objective, the concept's secrets or the author's consent. */
export function pilotReadText(state: AutopilotState | null, summary: PilotSummary | null, italian: boolean): string {
  const language = italian ? "it" : "en";
  const lines: string[] = [];
  if (!state) lines.push(say(italian, "The autopilot of this book was never started.", "L'autopilot di questo libro non è mai stato avviato."));
  else {
    lines.push(say(italian, `Autopilot: ${state.status}, phase ${state.phase}.`, `Autopilot: ${state.status}, fase ${state.phase}.`));
    const limit = state.limitReached;
    if (limit) lines.push(say(italian, `A limit stopped it: ${limit.kind} (${limit.used} of ${limit.limit}${limit.currency ? ` ${limit.currency}` : ""}).`, `L'ha fermato un limite: ${limit.kind} (${limit.used} su ${limit.limit}${limit.currency ? ` ${limit.currency}` : ""}).`));
    if (state.question) lines.push(say(italian, `The Director asks the author (${state.question.kind}): ${clip(state.question.question)}`, `Il Direttore chiede all'autore (${state.question.kind}): ${clip(state.question.question)}`));
    if (state.stats && typeof state.stats.cost === "number") lines.push(say(italian, `Spent by the autopilot so far: ${state.stats.cost.toFixed(2)}${state.stats.currency ? ` ${state.stats.currency}` : ""}.`, `Speso finora dall'autopilot: ${state.stats.cost.toFixed(2)}${state.stats.currency ? ` ${state.stats.currency}` : ""}.`));
    const rules = state.constraints?.length ?? 0;
    if (rules) lines.push(say(italian, `${rules} permanent rule${rules === 1 ? "" : "s"} of the author.`, `${rules} regol${rules === 1 ? "a permanente" : "e permanenti"} dell'autore.`));
  }
  if (!summary) {
    lines.push(say(italian, "The progress of the stages could not be read from this device's copy of the book (open the book once so Narrarium prepares it).", "Non riesco a leggere l'avanzamento delle fasi dalla copia del libro su questo dispositivo (apri il libro una volta, così Narrarium la prepara)."));
    return lines.join("\n");
  }
  lines.push(say(italian, "Stages:", "Fasi:"), ...stageLines(summary, italian), ...planLines(summary, italian));
  const estimate = estimateLine(summary, italian);
  if (estimate) lines.push(estimate);
  const { next } = summary;
  const waits = pilotWaitsOnAuthor(next, summary);
  lines.push(say(italian, `Next: ${pilotText(next.headline, language)} — button «${pilotText(next.primary.label, language)}»${waits ? " (it waits on the author)" : ""}.`, `Dopo: ${pilotText(next.headline, language)} — pulsante «${pilotText(next.primary.label, language)}»${waits ? " (aspetta l'autore)" : ""}.`));
  return lines.join("\n");
}

/** What the primary button of the pilot does, in words: the engine's label and hint, and whether it opens something or runs the autopilot (which only the author's click does). */
export function explainNextText(summary: PilotSummary | null, bookId: string, italian: boolean): string {
  if (!summary) return say(italian, "The pilot cannot be read here, so I cannot say what comes next.", "Qui non riesco a leggere il pilota, quindi non posso dire cosa viene dopo.");
  const language = italian ? "it" : "en";
  const { next } = summary;
  const effect = pilotEffect(next.primary, bookId);
  const does = effect.kind === "command"
    ? say(italian, `Clicking it ${effect.command === "pause" ? "pauses the autopilot" : effect.command === "run-chapter" ? "runs one chapter" : "starts or resumes the autopilot"}; only the author's click does that, I never press it.`, `Cliccandolo ${effect.command === "pause" ? "metti in pausa l'autopilot" : effect.command === "run-chapter" ? "esegui un capitolo" : "avvii o riprendi l'autopilot"}; lo fa solo il clic dell'autore, io non lo premo mai.`)
    : effect.kind === "link"
      ? say(italian, `Clicking it opens ${effect.to}; nothing runs by opening it.`, `Cliccandolo si apre ${effect.to}; aprirlo non avvia nulla.`)
      : say(italian, "Clicking it opens a dialog on the page where the author confirms before anything runs.", "Cliccandolo si apre una finestra nella pagina dove l'autore conferma prima che parta qualcosa.");
  const secondary = next.secondary.map((action) => `«${pilotText(action.label, language)}»`).join(", ");
  return [
    pilotText(next.headline, language),
    say(italian, `Primary button: «${pilotText(next.primary.label, language)}» — ${pilotText(next.primary.hint, language)}`, `Pulsante principale: «${pilotText(next.primary.label, language)}» — ${pilotText(next.primary.hint, language)}`),
    does,
    secondary ? say(italian, `Also on the card: ${secondary}.`, `Sulla scheda ci sono anche: ${secondary}.`) : "",
    pilotWaitsOnAuthor(next, summary) ? say(italian, "It waits on the author.", "Aspetta l'autore.") : say(italian, "It does not wait on the author now.", "Ora non aspetta l'autore."),
  ].filter(Boolean).join("\n");
}

async function load(env: PageEnv): Promise<string> {
  const state = await readState(env);
  return pilotReadText(state, await loadSummary(env, state), env.italian);
}

const none = z.object({}).strict();

const readPilot: PageTool = {
  id: "read_pilot",
  description: "the pilot of the book's autopilot: its status, the six stages with their progress and squads, the plan's limits, the estimate of what is left, the question that waits and the next step",
  args: "{}",
  schema: none as never,
  async run(_args: Record<string, never>, env: PageEnv): Promise<ScopedToolOutcome> {
    return toolData("read_pilot", await load(env));
  },
};

const readPilotNext: PageTool = {
  id: "read_pilot_next",
  description: "what the autopilot does next: the primary button of the pilot's card, what its click does and what waits on the author",
  args: "{}",
  schema: none as never,
  async run(_args: Record<string, never>, env: PageEnv): Promise<ScopedToolOutcome> {
    const state = await readState(env);
    return toolData("read_pilot_next", explainNextText(await loadSummary(env, state), env.book.id, env.italian));
  },
};

// ─── A change of the plan ───────────────────────────────────────────────────

const stageEdit = z.object({ on: z.boolean().optional(), squad: z.string().trim().min(1).max(80).optional() }).strict();
const stagesEdit = z.object(Object.fromEntries(PILOT_STAGE_IDS.map((stage) => [stage, stageEdit.optional()]))).strict();

/** The plan edit the Copilot may propose: no consent and no budget field exists (`z.strict` refuses any other key). */
const pilotEditSchema = z.object({
  stages: stagesEdit.optional(),
  stopAfter: z.enum(PILOT_STAGE_IDS).nullable().optional(),
  validate: z.enum(["end", "each"]).optional(),
  confirmEach: z.boolean().optional(),
  chapters: z.union([z.literal("all"), z.array(z.number().int().min(1)).max(1000)]).optional(),
}).strict();

export type PilotEditArgs = z.infer<typeof pilotEditSchema>;

const t = (italian: boolean) => {
  const fixed = i18n.getFixedT(italian ? "it" : "en");
  return (key: string, options?: Record<string, unknown>): string => fixed(key, options ?? {}) as string;
};

/** The engine's edit from what the Copilot proposed: only the fields the Copilot may propose, copied one by one (a consent or a budget never gets through). */
export function pilotEditOf(edit: ProposedPilotEdit): PilotEdit {
  return {
    ...(edit.stages ? { stages: Object.fromEntries(Object.entries(edit.stages).map(([stage, change]) => [stage, { ...(change?.on !== undefined ? { on: change.on } : {}), ...(change?.squad !== undefined ? { squad: change.squad } : {}) }])) } : {}),
    ...(edit.stopAfter !== undefined ? { stopAfter: edit.stopAfter } : {}),
    ...(edit.validate !== undefined ? { validate: edit.validate } : {}),
    ...(edit.confirmEach !== undefined ? { confirmEach: edit.confirmEach } : {}),
    ...(edit.chapters !== undefined ? { chapters: edit.chapters } : {}),
  } as PilotEdit;
}

interface PilotDryRun { plan: PilotPlan; result: ReturnType<typeof applyPilotEdit> }

/** What the engine's `applyPilotEdit` says of an edit over the plan and the book as they are now: the same call the autopilot's session makes when the edit is applied. */
async function dryRun(env: Pick<PageEnv, "book" | "branch">, state: AutopilotState, edit: PilotEdit): Promise<PilotDryRun | null> {
  const plan = state.options.pilot;
  if (!plan) return null;
  const { createBrowserBookStore } = await import("@/autopilot/browserStore");
  const store = createBrowserBookStore(env.book, env.branch);
  const running = state.status === "running" ? environmentStageInProgress(state.editorial?.selection) ?? null : null;
  const view = await loadPilotView(store, plan);
  const progress = pilotProgress(view, plan, { running });
  const squads = (await loadSquads(store, { language: plan.roster.language })).squads;
  return { plan, result: applyPilotEdit(plan, edit, progress, running, squads) };
}

const withoutPreset = (plan: PilotPlan): string => JSON.stringify({ ...plan, preset: undefined });

const problemsText = (problems: ReadonlyArray<{ message: string }>): string => problems.map((problem) => problem.message).join(" ");

function editLines(edit: ProposedPilotEdit, italian: boolean): string[] {
  const say = t(italian);
  const language = italian ? "it" : "en";
  const lines: string[] = [];
  for (const [stage, change] of Object.entries(edit.stages ?? {})) {
    const name = pilotText(STAGE_NAMES[stage as PilotStageId], language);
    if (change?.on !== undefined) lines.push(say(change.on ? "settingsCopilot.pilot.stageOn" : "settingsCopilot.pilot.stageOff", { stage: name }));
    if (change?.squad !== undefined) lines.push(say("settingsCopilot.pilot.stageSquad", { stage: name, squad: change.squad }));
  }
  if (edit.stopAfter !== undefined) lines.push(edit.stopAfter === null ? say("settingsCopilot.pilot.stopNever") : say("settingsCopilot.pilot.stopAfter", { stage: pilotText(STAGE_NAMES[edit.stopAfter], language) }));
  if (edit.validate !== undefined) lines.push(say(edit.validate === "each" ? "settingsCopilot.pilot.validateEach" : "settingsCopilot.pilot.validateEnd"));
  if (edit.confirmEach !== undefined) lines.push(say(edit.confirmEach ? "settingsCopilot.pilot.confirmEachOn" : "settingsCopilot.pilot.confirmEachOff"));
  if (edit.chapters !== undefined) lines.push(edit.chapters === "all" ? say("settingsCopilot.pilot.chaptersAll") : say("settingsCopilot.pilot.chapters", { list: edit.chapters.join(", ") }));
  return lines;
}

const proposePilotEdit: PageTool = {
  id: "propose_pilot_edit",
  description: "propose a change of the autopilot's pilot plan: a stage on or off, a stage's squad, where it stops, validating each unit or all at the end, asking before each stage, the chapters. The engine checks it first (a stage that is done or running cannot change) and the author confirms it; the budget and the author's consent are not part of it",
  args: '{ stages?: { "design-create"|"design-validate"|"scripting-create"|"scripting-validate"|"writing-create"|"writing-validate": { on?: boolean, squad?: "squad id" } }, stopAfter?: "stage"|null, validate?: "end"|"each", confirmEach?: boolean, chapters?: "all"|[3,4] }',
  schema: pilotEditSchema as never,
  writes: true,
  async run(raw: PilotEditArgs, env: PageEnv): Promise<ScopedToolOutcome> {
    const say = t(env.italian);
    const refused = pageEditsRefusal(env.settings);
    if (refused) return toolRefused("propose_pilot_edit", refused);
    const edit = raw as ProposedPilotEdit;
    const state = await readState(env);
    if (!state?.options.pilot) return toolRefused("propose_pilot_edit", say("settingsCopilot.pilot.refusal.noPlan"));
    let run: PilotDryRun | null;
    try {
      run = await dryRun(env, state, pilotEditOf(edit));
    } catch {
      return toolRefused("propose_pilot_edit", say("settingsCopilot.pilot.refusal.unreadable"));
    }
    if (!run) return toolRefused("propose_pilot_edit", say("settingsCopilot.pilot.refusal.noPlan"));
    if (run.result.problems.length) return toolRefused("propose_pilot_edit", say("settingsCopilot.pilot.refusal.engine", { problems: problemsText(run.result.problems) }));
    if (withoutPreset(run.result.plan) === withoutPreset(run.plan)) return toolRefused("propose_pilot_edit", say("settingsCopilot.pilot.refusal.nothing"));
    const language = env.italian ? "it" : "en";
    const lines = editLines(edit, env.italian);
    const warnings = [
      ...(edit.confirmEach === false && run.plan.confirmEach ? [say("settingsCopilot.pilot.warnConfirmEachOff")] : []),
      ...run.result.effect.map((entry) => say("settingsCopilot.pilot.effect", { stage: pilotText(STAGE_NAMES[entry.stage], language), when: say(`settingsCopilot.pilot.when.${entry.from}`) })),
    ];
    const preview: SettingsActionPreview = {
      title: say("settingsCopilot.pilot.title", { count: lines.length }),
      lines,
      ...(warnings.length ? { warnings } : {}),
      undo: say("settingsCopilot.pilot.undo"),
      confirm: say("settingsCopilot.pilot.confirm"),
    };
    const message = {
      id: crypto.randomUUID(),
      role: "assistant" as const,
      text: [`**${preview.title}**`, lines.map((line) => `- ${line}`).join("\n"), ...warnings.map((line) => `- ${line}`)].filter(Boolean).join("\n\n"),
      action: {
        kind: "confirm-pilot-edit" as const,
        bookId: env.book.id,
        edit,
        preview,
        toolId: PAGE_TOOL,
        owner: env.book.owner,
        repo: env.book.repo,
        branch: env.branch,
        sourceRevision: fingerprint(run.plan),
        sourceRevisions: {},
        generatedAt: new Date().toISOString(),
      },
    };
    return { tool: "propose_pilot_edit", kind: "proposal", message, text: `${preview.title}: ${lines.join("; ")}. Shown to the author, who confirms it or not: nothing is changed before.` };
  },
};

export type PilotEditAction = Extract<AssistantAction, { kind: "confirm-pilot-edit" }>;

export interface PilotEditExecution {
  action: PilotEditAction;
  book: BookEntry | undefined;
  branch: string;
  token: string;
  settings: AppSettings;
  italian: boolean;
  /** The autopilot's runtime (`loadAutopilotRuntime()`): its `updatePilot` is the engine's `applyPilotEdit` plus the saving of the plan. */
  runtime: { updatePilot(bookId: string, edit: PilotEdit): Promise<{ plan: PilotPlan; problems: Array<{ message: string }>; effect: Array<{ stage: PilotStageId; from: string }> }> };
  now?: () => Date;
}

/** Applies a confirmed pilot edit: checked again (shape, the switch of «Change This Page», the plan as it was proposed on), then the runtime's `updatePilot`, whose refusals are said as the engine says them. */
export async function executePilotEdit(input: PilotEditExecution): Promise<SettingsActionOutcome> {
  const { action, italian } = input;
  const say = t(italian);
  const outcome = (status: SettingsActionOutcome["status"], text: string): SettingsActionOutcome => ({ status, text, at: (input.now?.() ?? new Date()).toISOString() });
  ensureBuiltinCopilotToolsRegistered();
  if (!isPilotEditShape(action)) return outcome("refused", say("settingsCopilot.route.refusal.other"));
  if (!isCopilotToolIdEnabled(input.settings, PAGE_TOOL)) return outcome("refused", say("settingsCopilot.pilot.result.disabled"));
  if (!input.book) return outcome("refused", say("settingsCopilot.pilot.result.noBook"));
  try {
    const state = await readState({ book: input.book, branch: input.branch, token: input.token });
    if (!state?.options.pilot || fingerprint(state.options.pilot) !== action.sourceRevision) return outcome("refused", say("settingsCopilot.pilot.result.changedMeanwhile"));
    const result = await input.runtime.updatePilot(input.book.id, pilotEditOf(action.edit));
    if (result.problems.length) return outcome("refused", say("settingsCopilot.pilot.result.refused", { problems: problemsText(result.problems) }));
    const language = italian ? "it" : "en";
    const effects = result.effect.map((entry) => say("settingsCopilot.pilot.effect", { stage: pilotText(STAGE_NAMES[entry.stage], language), when: say(`settingsCopilot.pilot.when.${entry.from}`) }));
    return outcome("done", [say("settingsCopilot.pilot.result.done"), ...effects].join(" "));
  } catch (error) {
    return outcome("failed", error instanceof Error ? error.message : String(error));
  }
}

export const autopilotPage: PageCapability = {
  id: "autopilot",
  prompt: PROMPT,
  state: load,
  tools: [readPilot, readPilotNext, proposePilotEdit],
};
