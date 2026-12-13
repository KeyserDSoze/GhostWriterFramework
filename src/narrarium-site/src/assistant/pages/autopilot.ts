import { z } from "zod";
import { environmentSelectionPending, estimatePilot, loadPilotView, parseAutopilotState, pendingPlanningGate, pilotNext, pilotProgress, type AutopilotState, type BookStore, type PilotInput, type PilotStageId, type PilotSummary, type StageProgress } from "narrarium-engine";
import { pilotEffect, pilotText, pilotWaitsOnAuthor, PILOT_STAGE_ORDER } from "@/autopilot/pilotModel";
import { toolData, type ScopedToolOutcome } from "@/assistant/scopedTools";
import { readPageFiles } from "@/assistant/pages/proposal";
import type { PageCapability, PageEnv, PageTool } from "@/assistant/pages/types";

/**
 * The pilot of the book with the Copilot, read only: what the autopilot is doing (its status, the six stages with their progress, the squad of each, the plan's limits, the
 * budget, what waits for the author) and what it does next (the engine's `pilotNext`, the same words as the primary button). The Copilot never starts, resumes, stops or changes
 * it, never answers its questions and never writes `autopilot/*`. The author's consent that the Director's approvals stand for theirs (`directorMayApprove`) is not part of
 * anything it sees or says: it is the author's alone, set only in the plan dialog.
 */

const STATE_FILE = "autopilot/state.json";

const PROMPT = [
  "The author is looking at the pilot of the book's autopilot: its six stages (Design, Scripts and Writing, each created and then validated), the squad each uses, its progress, its budget and what it does next.",
  "You only read and explain it. You never start, resume, pause, stop or change the autopilot, never answer its questions for the author and never edit its files: when the author wants that, say which button of the page does it (the primary button says what comes next; «Change the plan» opens the plan).",
  "Do not say or guess whether the author allowed the Director to approve alone; that is the author's own setting in the plan dialog.",
].join(" ");

const say = (italian: boolean, en: string, it: string): string => (italian ? it : en);

/** The state of the book's autopilot, as the saved file says it: the working copy of this device first (where the autopilot commits), else the repository. `null`: never started. */
async function readState(env: PageEnv): Promise<AutopilotState | null> {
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

export const autopilotPage: PageCapability = {
  id: "autopilot",
  prompt: PROMPT,
  state: load,
  tools: [readPilot, readPilotNext],
};
