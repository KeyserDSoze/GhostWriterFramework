import type { ParsedOutline, OutlineChapterEntry } from "../book/outline.js";
import { loadBookSnapshot, type BookSnapshot } from "../book/snapshot.js";
import type { BookFileChange, BookStore } from "../book/store.js";
import { prepareEditorialRun } from "../editorial/driver.js";
import { loadOutline } from "../editorial/material.js";
import { estimateEditorialCalls } from "../editorial/estimate.js";
import type { EditorialRunRequest, EditorialSettingsLayer } from "../editorial/config.js";
import { EDITORIAL_PRESETS, type EditorialApplyPolicy, type EditorialMode, type EditorialPresetId, type EditorialRunState, type EditorialRunStatus } from "../editorial/types.js";
import { EDITORIAL_PRESET_DEFINITIONS } from "../editorial/presets.js";
import { isPreviousVersion, listSynopsisCandidates, synopsisCandidateState, SYNOPSIS_CANDIDATES_DIRECTORY } from "../editorial/versions/synopsis.js";
import { loadConsolidationLedger } from "../editorial/consolidation/ledger.js";
import { consolidateUnits } from "../editorial/consolidation/operations.js";
import { unitConsolidationState } from "../editorial/consolidation/state.js";
import { DESIGN_BOOK_REF, designBookUnit, designEntryUnit, designUnitRef, entryUid, isEmptyEntry } from "../editorial/consolidation/units.js";
import type { ConsolidationLedger, ConsolidationLevel, ConsolidationUnit } from "../editorial/consolidation/types.js";
import { listWritingUnits, type WritingChapter } from "../writing/units.js";
import { writingConsolidationUnits, writingUnitStates, type WritingUnitState } from "../writing/consolidation.js";
import { writingPhaseReadiness, type WritingPhaseChapter } from "../writing/phase.js";
// A static import on purpose: a dynamic `import()` of the request makes a bundler (esbuild, the personal server) initialize it lazily, and the copy reached
// through the engine's index then ran without its module constants (its tool schema): the Ghostwriter was asked for prose without the schema.
import { requestGhostwriterProposal } from "../writing/request.js";
import { scriptingConsolidationUnits, scriptingUnitStates, type ScriptingUnitState } from "../script/states.js";
import type { AiRequest, AiResponse } from "../ai/types.js";
import { isItalian } from "../util/text.js";
import { existingApplyPolicy, normalizeExistingContentPolicy, writtenChaptersImpact, type ExistingContentOptions, type ExistingContentPolicy, type PreparedExistingContentRun } from "./existing-content.js";

/**
 * The selective autopilot (mandate 2 §5.2, §9; B04, B34). The author chooses the units — chapters by number, and the description of the book in Design —
 * and the phases: Design (the entries of the Synopsis), Scripting (the Scripts of their scenes), Writing (the prose, made as proposals), or the whole
 * cycle (the three, in this order). The autopilot works on those units only: every other unit stays byte for byte as it is.
 *
 * Each phase is planned when the one before it is over, from the book as it is then (`environmentPhasePlan`): a unit consolidated already is skipped
 * unless the author asks for it, and then what is made for it stays a proposal (a consolidated unit changes only once reopened); what exists follows
 * the author's policies (`ExistingContentOptions`: kept, alternatives the author or the Director chooses, replaced); what is missing is made, and the
 * author (or the Director, when she delegated the final decision) chooses it. An upstream unit (the design of a chapter, for its Scripts and its prose)
 * that waits for the author's decision is never canon (`gating`): the phase waits for it (`require-upstream`, the default), works in a sandbox linked
 * to the proposal it assumes, so that its result is stale when the proposal is rejected (`allow-assumed`), or works on the active version because the
 * author said so (`skip`). When the Director has the final decision, what it applied is consolidated by it at the end of each phase (`run:<id>`), so the
 * next phase builds on it. The author's prompt is the objective of every run, never an instruction of the unit; the quality target (the readers'
 * score), the rounds, the participants and the limits reach every run, a phase's own winning.
 *
 * The runs are the editorial engine's (one engine); the autopilot drives them as a campaign (`StartOptions.editorial` with its `selection`) and plans
 * the next phase itself (`advanceEnvironmentSelection`).
 */

export const ENVIRONMENT_PHASES = ["design", "scripting", "writing"] as const;
export type EnvironmentPhase = (typeof ENVIRONMENT_PHASES)[number];

/** How a phase treats an upstream unit that is not consolidated (see the module). */
export const UPSTREAM_GATINGS = ["require-upstream", "allow-assumed", "skip"] as const;
export type UpstreamGating = (typeof UPSTREAM_GATINGS)[number];

/** Who takes the final decision on what the runs make where nothing existed, and consolidates what was applied: the author, or the Director. */
export const FINAL_DECISIONS = ["author", "director"] as const;
export type FinalDecision = (typeof FINAL_DECISIONS)[number];

/** What every run of a selection is asked (and a phase may ask differently). */
export type EnvironmentRequest = Pick<EditorialRunRequest, "rounds" | "participants" | "targets" | "limits" | "research">;

export interface EnvironmentRunInput {
  /** The phases (they run in the order of the flow: design, scripting, writing); the three are the whole cycle. */
  phases: readonly EnvironmentPhase[];
  /** The chapters, by number. */
  chapters: readonly number[];
  /** The description of the book too (Design). */
  book?: boolean;
  /** What happens to what exists, per environment (the Synopsis, the Scripts, the prose), with overrides by chapter. */
  existing?: ExistingContentOptions;
  decision?: FinalDecision;
  gating?: UpstreamGating;
  /** Work again on consolidated units: what is made for them stays a proposal. */
  includeConsolidated?: boolean;
  /** The author's prompt: the objective of every run (one-off: never written as an instruction). */
  prompt?: string;
  request?: EnvironmentRequest;
  /** What a phase asks differently (its rounds, its target, its participants). */
  phaseRequests?: Partial<Record<EnvironmentPhase, EnvironmentRequest>>;
  language: string;
}

/** Why a unit is not worked on in a phase (or why what is made for it stays a proposal). */
export type EnvironmentHoldReason =
  | "consolidated"
  | "decision"
  | "frozen"
  | "keep"
  | "upstream-decision"
  | "upstream-open"
  | "unwritten"
  | "unavailable"
  | "unreadable"
  | "invalid"
  /** Writing: a Script of the chapter is not consolidated (the Scripts are upstream of the prose, as the design is). */
  | "script-open"
  /** Writing: a proposal of the chapter's Scripts waits for the author's decision. */
  | "script-decision";

/** One unit in one phase: what the plan does with it. */
export interface EnvironmentPlanItem {
  phase: EnvironmentPhase;
  /** The unit (`outline:book`, `chapter:<uid>` or `chapter:<number>`). */
  ref: string;
  /** The chapter (absent for the description of the book). */
  chapter?: number;
  label: string;
  action: "run" | "hold";
  mode?: EditorialMode;
  apply?: EditorialApplyPolicy;
  /** The proposals upstream a sandbox run assumes. */
  assumes?: string[];
  /** The run works on an upstream that is not canon: what it makes stays a proposal. */
  sandbox?: boolean;
  /**
   * Who makes it: an editorial run (default), or the Writing's own request to the Ghostwriter (`ghostwriter`: the first consolidated text of a chapter
   * not written yet, from its working drafts or its Scripts — a proposal, one call per scene, no room).
   */
  via?: "editorial" | "ghostwriter";
  /** What the Ghostwriter writes from (`via: ghostwriter`). */
  source?: "draft" | "script";
  reason?: EnvironmentHoldReason;
  /** The reason in words, in the language of the book. */
  detail?: string;
}

export interface EnvironmentPhasePlan {
  phase: EnvironmentPhase;
  items: EnvironmentPlanItem[];
  /** The requests of the editorial runs, in the order of their items. */
  runs: EditorialRunRequest[];
  /** The Ghostwriter's proposals of the chapters not written yet (the Writing's own request), in the order of their items. */
  proposals: EnvironmentProposalJob[];
}

/** A chapter the Writing phase makes through the Writing's own request to the Ghostwriter: its first consolidated text, as a proposal. */
export interface EnvironmentProposalJob {
  phase: "writing";
  chapter: number;
  /** Its folder (in `drafts/` or `scripts/`). */
  slug: string;
  source: "draft" | "script";
  ref: string;
  label: string;
}

/** A proposal of the selection, as the autopilot keeps it: pending, made (its candidate), or failed (what was written is kept in its candidate). */
export interface EnvironmentSelectionProposal extends EnvironmentProposalJob {
  status: "pending" | "proposed" | "failed";
  candidate?: string;
  message?: string;
}

/** A run of a selection, as the autopilot keeps it. */
export interface EnvironmentSelectionRun {
  runId: string;
  phase: EnvironmentPhase;
  ref: string;
  chapter?: number;
}

/** The selection the autopilot carries (`AutopilotEditorial.selection`): what the author asked, the phases left, the runs made and what each phase held. */
export interface EnvironmentSelection {
  input: EnvironmentRunInput;
  /** The phases still to plan, in order. */
  next: EnvironmentPhase[];
  /** The phase of the runs in progress (its end consolidates what the Director applied). */
  phase?: EnvironmentPhase;
  runs: EnvironmentSelectionRun[];
  /** The Ghostwriter's proposals of the phase in progress, made one by one once its runs are over. */
  proposals?: EnvironmentSelectionProposal[];
  /** The last plan of each phase: what it worked on and what it held, and why. */
  plans: Partial<Record<EnvironmentPhase, EnvironmentPlanItem[]>>;
}

/** The book as the planner reads it. */
export interface EnvironmentView {
  snapshot: BookSnapshot;
  outline: ParsedOutline;
  ledgers: Record<ConsolidationLevel, ConsolidationLedger>;
  /** The proposals of the Synopsis that wait for a choice, by chapter number (`0`: the description of the book). */
  proposals: Map<number, string[]>;
  writing: WritingChapter[];
  writingStates: WritingUnitState[];
  /** What each chapter asked can be written from, and the Scripts that hold its prose (the Writing's readiness, Scripts read as `any`). */
  writingReadiness: Map<number, WritingPhaseChapter>;
  /** The states of the Scripting's units (read only when a selection works on the Scripts). */
  scripting: ScriptingUnitState[];
}

export const ENVIRONMENT_PROMPT_MAX_CHARS = 4000;
export const ENVIRONMENT_MAX_CHAPTERS = 1000;
const REQUEST_KEYS = ["rounds", "participants", "targets", "limits", "research"] as const;

/** The preset of a phase: the Scripting's is the one the engine has for a chapter's Scripts (none yet: the phase is unavailable, and said). */
export function environmentPhasePreset(phase: EnvironmentPhase): EditorialPresetId | null {
  if (phase === "design") return "chapter-design";
  if (phase === "writing") return "chapter-writing";
  const known = EDITORIAL_PRESETS as readonly string[];
  if (known.includes("chapter-scripting")) return "chapter-scripting" as EditorialPresetId;
  return EDITORIAL_PRESETS.find((id) => (EDITORIAL_PRESET_DEFINITIONS[id]?.payload as string) === "script" && EDITORIAL_PRESET_DEFINITIONS[id].scopes.includes("chapter")) ?? null;
}

// ─── Reading what the author asked ──────────────────────────────────────────

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function plainJson(value: unknown): unknown {
  try {
    return JSON.parse(JSON.stringify(value));
  } catch {
    return undefined;
  }
}

function requestOf(value: unknown): EnvironmentRequest | undefined {
  const source = record(value);
  if (!source) return undefined;
  const request: Record<string, unknown> = {};
  for (const key of REQUEST_KEYS) {
    const part = record(source[key]);
    if (part) request[key] = plainJson(part);
  }
  return Object.keys(request).length ? (request as EnvironmentRequest) : undefined;
}

/**
 * What the author asked, read softly: unknown phases, chapters out of range and values the engine does not know are left out (an unknown gating is
 * the safe default, `require-upstream`; an unknown decision, the author's). `null` when nothing is left to work on.
 */
export function normalizeEnvironmentInput(value: unknown): EnvironmentRunInput | null {
  const source = record(value);
  if (!source) return null;
  const asked = new Set(Array.isArray(source.phases) ? source.phases : []);
  const phases = ENVIRONMENT_PHASES.filter((phase) => asked.has(phase));
  const chapters = [...new Set((Array.isArray(source.chapters) ? source.chapters : []).filter((entry): entry is number => typeof entry === "number" && Number.isSafeInteger(entry) && entry >= 1))].sort((left, right) => left - right).slice(0, ENVIRONMENT_MAX_CHAPTERS);
  const book = source.book === true && phases.includes("design");
  if (!phases.length || (!chapters.length && !book)) return null;
  const prompt = typeof source.prompt === "string" ? source.prompt.trim().slice(0, ENVIRONMENT_PROMPT_MAX_CHARS) : "";
  const request = requestOf(source.request);
  const phaseRequests: Partial<Record<EnvironmentPhase, EnvironmentRequest>> = {};
  for (const phase of ENVIRONMENT_PHASES) {
    const own = requestOf(record(source.phaseRequests)?.[phase]);
    if (own) phaseRequests[phase] = own;
  }
  return {
    phases,
    chapters,
    ...(book ? { book: true } : {}),
    ...(source.existing !== undefined ? { existing: normalizeExistingContentPolicy(source.existing) } : {}),
    decision: source.decision === "director" ? "director" : "author",
    gating: (UPSTREAM_GATINGS as readonly unknown[]).includes(source.gating) ? (source.gating as UpstreamGating) : "require-upstream",
    ...(source.includeConsolidated === true ? { includeConsolidated: true } : {}),
    ...(prompt ? { prompt } : {}),
    ...(request ? { request } : {}),
    ...(Object.keys(phaseRequests).length ? { phaseRequests } : {}),
    language: typeof source.language === "string" && source.language.trim() ? source.language.trim().slice(0, 20) : "en",
  };
}

const RUN_ID = /^run-[A-Za-z0-9._-]{1,100}$/;

/** A selection as a start or a saved state gives it, read softly; `null` when it is not one. */
export function normalizeEnvironmentSelection(value: unknown): EnvironmentSelection | null {
  const source = record(value);
  if (!source) return null;
  const input = normalizeEnvironmentInput(source.input);
  if (!input) return null;
  const isPhase = (entry: unknown): entry is EnvironmentPhase => (ENVIRONMENT_PHASES as readonly unknown[]).includes(entry);
  const next = ENVIRONMENT_PHASES.filter((phase) => Array.isArray(source.next) && source.next.includes(phase) && input.phases.includes(phase));
  const runs = (Array.isArray(source.runs) ? source.runs : []).flatMap((entry): EnvironmentSelectionRun[] => {
    const run = record(entry);
    if (!run || typeof run.runId !== "string" || !RUN_ID.test(run.runId) || !isPhase(run.phase) || typeof run.ref !== "string") return [];
    return [{ runId: run.runId, phase: run.phase, ref: run.ref.slice(0, 200), ...(typeof run.chapter === "number" && Number.isSafeInteger(run.chapter) ? { chapter: run.chapter } : {}) }];
  }).slice(-2 * ENVIRONMENT_MAX_CHAPTERS);
  const proposals = (Array.isArray(source.proposals) ? source.proposals : []).flatMap((entry): EnvironmentSelectionProposal[] => {
    const job = record(entry);
    if (!job || typeof job.chapter !== "number" || !Number.isSafeInteger(job.chapter) || typeof job.slug !== "string" || !/^[^/\\]{1,200}$/.test(job.slug) || (job.source !== "draft" && job.source !== "script")) return [];
    const status = job.status === "proposed" || job.status === "failed" ? job.status : "pending";
    return [{
      phase: "writing",
      chapter: job.chapter,
      slug: job.slug,
      source: job.source,
      ref: typeof job.ref === "string" ? job.ref.slice(0, 200) : `chapter:${job.chapter}`,
      label: typeof job.label === "string" ? job.label.slice(0, 300) : `Chapter ${job.chapter}`,
      status,
      ...(typeof job.candidate === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(job.candidate) ? { candidate: job.candidate } : {}),
      ...(typeof job.message === "string" ? { message: job.message.slice(0, 600) } : {}),
    }];
  }).slice(0, ENVIRONMENT_MAX_CHAPTERS);
  const plans: EnvironmentSelection["plans"] = {};
  const sourcePlans = record(source.plans);
  for (const phase of ENVIRONMENT_PHASES) {
    const list = sourcePlans?.[phase];
    if (!Array.isArray(list)) continue;
    plans[phase] = list.flatMap((entry): EnvironmentPlanItem[] => {
      const item = record(entry);
      if (!item || typeof item.ref !== "string" || (item.action !== "run" && item.action !== "hold")) return [];
      return [plainJson({ ...item, phase }) as EnvironmentPlanItem];
    }).slice(0, ENVIRONMENT_MAX_CHAPTERS + 1);
  }
  return { input, next, ...(isPhase(source.phase) ? { phase: source.phase } : {}), runs, ...(proposals.length ? { proposals } : {}), plans };
}

/** Whether the autopilot still has work for a selection once its runs are over: a phase to close, or one to plan. */
export function environmentSelectionPending(selection: EnvironmentSelection | undefined): boolean {
  return Boolean(selection && (selection.phase || selection.next.length || selection.proposals?.some((job) => job.status === "pending")));
}

// ─── The book as the planner reads it ───────────────────────────────────────

/**
 * Everything a plan reads, at once: the snapshot, the Synopsis, the three ledgers, the proposals that wait, the Writing's units and states, and — for the
 * phases asked (all when none is said) and the chapters asked — the Writing's readiness and the Scripting's states.
 */
export async function loadEnvironmentView(store: BookStore, options: { chapters?: readonly number[]; phases?: readonly EnvironmentPhase[] } = {}): Promise<EnvironmentView> {
  const snapshot = await loadBookSnapshot(store);
  const outline = await loadOutline(store, snapshot);
  const [design, scripting, writingLedger] = await Promise.all([loadConsolidationLedger(store, "design"), loadConsolidationLedger(store, "scripting"), loadConsolidationLedger(store, "writing")]);
  const candidatePaths = [...snapshot.files.keys()].filter((path) => path.startsWith(`${SYNOPSIS_CANDIDATES_DIRECTORY}/`) && path.endsWith(".md"));
  const files = candidatePaths.length ? (store.readMany ? await store.readMany(candidatePaths) : (await Promise.all(candidatePaths.map((path) => store.read(path)))).filter((file): file is NonNullable<typeof file> => Boolean(file))) : [];
  const proposals = new Map<number, string[]>();
  for (const candidate of listSynopsisCandidates(files).candidates) {
    // A version a use replaced is not a proposal: it holds no chapter, and no run assumes it.
    if (candidate.status !== "proposed" || isPreviousVersion(candidate)) continue;
    const byUid = candidate.target.uid ? outline.chapters.find((entry) => entryUid(entry) === candidate.target.uid) : undefined;
    const number = candidate.target.kind === "book" ? 0 : byUid?.number ?? candidate.target.number;
    if (number === undefined) continue;
    const active = number === 0 ? outline.book : outline.chapters.find((entry) => entry.number === number) ?? null;
    if (synopsisCandidateState(candidate, active) !== "pending") continue;
    proposals.set(number, [...(proposals.get(number) ?? []), candidate.id]);
  }
  const writing = await listWritingUnits(store, { snapshot });
  const writingStates = await writingUnitStates(store, { snapshot, units: writing });
  const wants = (phase: EnvironmentPhase) => !options.phases || options.phases.includes(phase);
  const readiness = wants("writing") ? await writingPhaseReadiness(store, { scripts: "any", snapshot, units: writing, ...(options.chapters ? { chapters: options.chapters } : {}) }) : [];
  const scriptingStates = wants("scripting") ? await scriptingUnitStates(store, { snapshot }) : [];
  return { snapshot, outline, ledgers: { design: design.ledger, scripting: scripting.ledger, writing: writingLedger.ledger }, proposals, writing, writingStates, writingReadiness: new Map(readiness.map((chapter) => [chapter.number, chapter])), scripting: scriptingStates };
}

// ─── Planning one phase ─────────────────────────────────────────────────────

interface Words {
  italian: boolean;
}

const say = (words: Words, en: string, it: string) => (words.italian ? it : en);

function holdDetail(words: Words, reason: EnvironmentHoldReason, chapter?: number): string {
  const unit = chapter === undefined ? say(words, "The description of the book", "La descrizione del libro") : say(words, `Chapter ${chapter}`, `Il capitolo ${chapter}`);
  switch (reason) {
    case "consolidated":
      return say(words, `${unit} is consolidated: it is left as it is (reopen it, or ask for consolidated units too).`, `${unit} è consolidato: resta com'è (riaprilo, o chiedi anche le unità consolidate).`);
    case "decision":
      return say(words, `${unit}: a proposal already waits for your decision.`, `${unit}: una proposta aspetta già la tua decisione.`);
    case "frozen":
      return say(words, `${unit} is frozen: its prose is never revised by a policy.`, `${unit} è congelato: la sua prosa non viene mai rivista da una politica.`);
    case "keep":
      return say(words, `${unit}: your policy keeps what exists.`, `${unit}: la tua politica mantiene quello che c'è.`);
    case "upstream-decision":
      return say(words, `${unit}: its design waits for your decision, and a design waiting for a choice is not canon.`, `${unit}: il suo progetto aspetta la tua decisione, e un progetto in attesa di scelta non è canone.`);
    case "upstream-open":
      return say(words, `${unit}: its design is not consolidated.`, `${unit}: il suo progetto non è consolidato.`);
    case "unwritten":
      return say(words, `${unit} has no prose yet: new chapters are written by the autopilot's run of the whole book.`, `${unit} non ha ancora prosa: i capitoli nuovi li scrive l'autopilot sull'intero libro.`);
    case "unavailable":
      return say(words, "The engine has no Scripting workflow yet.", "Il motore non ha ancora un flusso di Scripting.");
    case "unreadable":
      return say(words, `${unit} cannot be read: correct it first.`, `${unit} non si legge: correggilo prima.`);
    case "invalid":
      return say(words, `${unit}: the request of the run is not valid.`, `${unit}: la richiesta del giro non è valida.`);
    case "script-open":
      return say(words, `${unit}: a Script of its scenes is not consolidated.`, `${unit}: uno Script delle sue scene non è consolidato.`);
    case "script-decision":
      return say(words, `${unit}: a proposal of its Scripts waits for your decision.`, `${unit}: una proposta dei suoi Script aspetta la tua decisione.`);
  }
}

function policyFor(existing: ExistingContentOptions, kind: "synopsis" | "script" | "prose", chapter?: number): ExistingContentPolicy {
  const own = chapter === undefined ? undefined : existing.chapters?.[chapter]?.[kind];
  return own ?? (kind === "script" ? existing.script ?? "draft" : existing[kind]);
}

/** What the run of a phase is asked: the selection's, then the phase's own (a phase's rounds, target or participants win). */
function phaseRequest(input: EnvironmentRunInput, phase: EnvironmentPhase): EnvironmentRequest {
  return { ...(input.request ?? {}), ...(input.phaseRequests?.[phase] ?? {}) };
}

function withPeriod(text: string): string {
  const trimmed = text.trim();
  return !trimmed || /[.!?…»"')\]]$/.test(trimmed) ? trimmed : `${trimmed}.`;
}

/** The design upstream of a chapter (its entry) as a later phase sees it: canon (consolidated as it is), waiting for a decision, or open. */
function designUpstream(view: EnvironmentView, number: number): { state: "canon" | "decision" | "open"; proposals: string[] } {
  const entry = view.outline.chapters.find((item) => item.number === number);
  const proposals = view.proposals.get(number) ?? [];
  if (proposals.length) return { state: "decision", proposals };
  if (!entry || entry.unreadable) return { state: "open", proposals };
  const state = unitConsolidationState(designEntryUnit(entry), view.ledgers.design);
  return { state: state.phase === "consolidated" && !state.flags.modified ? "canon" : "open", proposals };
}

/** A phase on the units of a selection, planned from the book as it is (`loadEnvironmentView`): each unit with what is done with it and why. Pure. */
export function environmentPhasePlan(input: EnvironmentRunInput, phase: EnvironmentPhase, view: EnvironmentView): EnvironmentPhasePlan {
  const words: Words = { italian: isItalian(input.language) };
  const existing = normalizeExistingContentPolicy(input.existing);
  const decision = input.decision ?? "author";
  const gating = input.gating ?? "require-upstream";
  const request = phaseRequest(input, phase);
  const items: EnvironmentPlanItem[] = [];
  const runs: EditorialRunRequest[] = [];
  const proposals: EnvironmentProposalJob[] = [];
  const created: EditorialApplyPolicy = decision === "director" ? "delegate" : "ask";
  const prompt = input.prompt ? withPeriod(input.prompt) : "";
  const hold = (base: Omit<EnvironmentPlanItem, "action" | "phase">, reason: EnvironmentHoldReason) => items.push({ ...base, phase, action: "hold", reason, detail: holdDetail(words, reason, base.chapter) });
  const written = new Set(view.snapshot.chapters.filter((chapter) => chapter.paragraphs.length > 0).map((chapter) => chapter.number));

  // The gate of a phase after Design: the upstream design of the chapter, as the author's gating says.
  const gate = (number: number): { ok: false; reason: EnvironmentHoldReason } | { ok: true; sandbox: boolean; assumes: string[] } => {
    if (gating === "skip") return { ok: true, sandbox: false, assumes: [] };
    const upstream = designUpstream(view, number);
    if (upstream.state === "canon") return { ok: true, sandbox: false, assumes: [] };
    if (gating === "require-upstream") return { ok: false, reason: upstream.state === "decision" ? "upstream-decision" : "upstream-open" };
    return { ok: true, sandbox: true, assumes: upstream.proposals };
  };

  const push = (item: Omit<EnvironmentPlanItem, "phase" | "action">, run: EditorialRunRequest) => {
    items.push({ ...item, phase, action: "run" });
    runs.push(run);
  };

  if (phase === "design" && input.book) {
    const book = view.outline.book;
    const unit = designBookUnit(book);
    const state = unitConsolidationState(unit, view.ledgers.design);
    const label = say(words, "The description of the book", "La descrizione del libro");
    const base = { ref: DESIGN_BOOK_REF, label };
    const policy = policyFor(existing, "synopsis");
    if (book?.unreadable) hold(base, "unreadable");
    else if (state.phase === "consolidated" && !input.includeConsolidated) hold(base, "consolidated");
    else if (view.proposals.get(0)?.length) hold(base, "decision");
    else if (!unit.empty && policy === "keep") hold(base, "keep");
    else {
      const consolidated = state.phase === "consolidated";
      const mode: EditorialMode = unit.empty ? "create" : "refine";
      const apply = consolidated ? "ask" : unit.empty ? created : existingApplyPolicy(policy);
      push({ ...base, mode, apply, ...(consolidated ? { reason: "consolidated" as const, detail: say(words, "It is consolidated: what is made stays a proposal.", "È consolidata: quello che si fa resta una proposta.") } : {}) }, {
        ...request,
        preset: "book-overview",
        mode,
        apply,
        scope: { kind: "book", ref: "book:self", label },
        objective: [prompt, unit.empty ? say(words, "The book has no description yet: propose it.", "Il libro non ha ancora una descrizione: proponila.") : say(words, "An alternative version of the description of the book: the active one stays as it is until a choice is made.", "Una versione alternativa della descrizione del libro: quella attiva resta com'è finché non si sceglie.")].filter(Boolean).join(" "),
        language: input.language,
      });
    }
  }

  for (const number of input.chapters) {
    const entry: OutlineChapterEntry | undefined = view.outline.chapters.find((item) => item.number === number);
    const chapter = view.snapshot.chapters.find((item) => item.number === number);
    if (phase === "design") {
      const ref = entry ? designUnitRef(entry) : chapter?.uid ? `chapter:${chapter.uid}` : `chapter:${number}`;
      const label = say(words, `The design of chapter ${number}`, `Il progetto del capitolo ${number}`);
      const base = { ref, chapter: number, label };
      const state = entry ? unitConsolidationState(designEntryUnit(entry), view.ledgers.design) : null;
      const empty = !entry || isEmptyEntry(entry);
      const policy = policyFor(existing, "synopsis", number);
      if (entry?.unreadable) hold(base, "unreadable");
      else if (state?.phase === "consolidated" && !input.includeConsolidated) hold(base, "consolidated");
      else if (view.proposals.get(number)?.length) hold(base, "decision");
      else if (!empty && policy === "keep") hold(base, "keep");
      else {
        const consolidated = state?.phase === "consolidated";
        const mode: EditorialMode = empty ? "create" : "refine";
        const apply = consolidated ? "ask" : empty ? created : existingApplyPolicy(policy);
        push({ ...base, mode, apply, ...(consolidated ? { reason: "consolidated" as const, detail: say(words, "It is consolidated: what is made stays a proposal.", "È consolidato: quello che si fa resta una proposta.") } : {}) }, {
          ...request,
          preset: "chapter-design",
          mode,
          apply,
          scope: { kind: "chapter", ref, chapter: number, label },
          objective: [
            prompt,
            empty
              ? say(words, `The entry of chapter ${number} in the Synopsis is to design: propose it.`, `La voce del capitolo ${number} nella Sinossi è da progettare: proponila.`)
              : say(words, "An alternative version of the chapter in the Synopsis: the active entry stays as it is until a choice is made.", "Una versione alternativa del capitolo nella Sinossi: la voce attiva resta com'è finché non si sceglie."),
            !empty && written.has(number) ? writtenChaptersImpact([number], input.language) : "",
          ].filter(Boolean).join(" "),
          language: input.language,
        });
      }
      continue;
    }

    const ref = chapter?.uid ? `chapter:${chapter.uid}` : entry ? designUnitRef(entry) : `chapter:${number}`;
    if (phase === "scripting") {
      const label = say(words, `The Scripts of chapter ${number}`, `Gli Script del capitolo ${number}`);
      const base = { ref, chapter: number, label };
      const preset = environmentPhasePreset("scripting");
      // The chapter's Scripts as the Scripting reads them: consolidated as they are now, a proposal of them waiting, or nothing written yet.
      const state = view.scripting.find((item) => item.unit.chapter === number && item.ref.startsWith("chapter:"));
      const scripted = state ? !state.unit.empty : false;
      const consolidated = state?.phase === "consolidated" && !state.flags.modified;
      const policy = policyFor(existing, "script", number);
      if (!preset) {
        hold(base, "unavailable");
        continue;
      }
      if (consolidated && !input.includeConsolidated) {
        hold(base, "consolidated");
        continue;
      }
      if (state?.phase === "decision") {
        hold(base, "decision");
        continue;
      }
      if (scripted && policy === "keep") {
        hold(base, "keep");
        continue;
      }
      const passed = gate(number);
      if (!passed.ok) {
        hold(base, passed.reason);
        continue;
      }
      const modes = EDITORIAL_PRESET_DEFINITIONS[preset].modes;
      const mode: EditorialMode = scripted ? (modes.includes("refine") ? "refine" : EDITORIAL_PRESET_DEFINITIONS[preset].defaultMode) : modes.includes("create") ? "create" : EDITORIAL_PRESET_DEFINITIONS[preset].defaultMode;
      const apply = consolidated || passed.sandbox ? "ask" : scripted ? existingApplyPolicy(policy) : created;
      push({ ...base, mode, apply, ...(passed.assumes.length ? { assumes: passed.assumes } : {}), ...(passed.sandbox ? { sandbox: true } : {}), ...(consolidated ? { reason: "consolidated" as const } : {}) }, {
        ...request,
        preset,
        mode,
        apply,
        scope: { kind: "chapter", ref, chapter: number, label },
        objective: [prompt, scripted ? say(words, "An alternative version of the Scripts of the chapter's scenes: the active Scripts stay as they are until a choice is made.", "Una versione alternativa degli Script delle scene del capitolo: gli Script attivi restano come sono finché non si sceglie.") : say(words, `The Scripts of the scenes of chapter ${number}, from its design.`, `Gli Script delle scene del capitolo ${number}, dal suo progetto.`), sandboxLine(words, passed)].filter(Boolean).join(" "),
        ...(passed.assumes.length ? { assumes: passed.assumes } : {}),
        language: input.language,
      });
      continue;
    }

    // Writing: the prose of a written chapter is made again as a proposal by an editorial run; a chapter not written yet gets its first consolidated text
    // as the Ghostwriter's proposal from its working drafts or its Scripts (the Writing's own request, one call per scene); one with nothing to write
    // from is held. The Scripts are upstream of the prose as the design is: a Script not consolidated holds it, unless the author allows a sandbox or
    // skips the check, and a proposal of the Scripts waiting for the author always holds it.
    const readiness = view.writingReadiness.get(number);
    const title = chapter?.title ?? readiness?.title;
    const label = say(words, `The prose of chapter ${number}${title ? `: ${title}` : ""}`, `La prosa del capitolo ${number}${title ? `: ${title}` : ""}`);
    const base = { ref, chapter: number, label };
    const state = view.writingStates.find((item) => item.unit.chapter === number && item.ref.startsWith("chapter:"));
    const policy = policyFor(existing, "prose", number);
    const isWritten = Boolean(chapter && written.has(number));
    const from = isWritten ? "final" : readiness?.from === "draft" || readiness?.from === "script" ? readiness.from : null;
    if (!from || (!isWritten && !readiness?.slug)) {
      hold(base, "unwritten");
      continue;
    }
    if (chapter?.frozen) {
      hold(base, "frozen");
      continue;
    }
    const consolidated = isWritten && state?.phase === "consolidated";
    if (consolidated && !input.includeConsolidated) {
      hold(base, "consolidated");
      continue;
    }
    if (state?.phase === "decision") {
      hold(base, "decision");
      continue;
    }
    if (isWritten && policy === "keep") {
      hold(base, "keep");
      continue;
    }
    if (readiness?.pendingScripts.length) {
      hold(base, "script-decision");
      continue;
    }
    const scriptsOpen = Boolean(readiness?.unapprovedScripts.length) && gating !== "skip";
    if (scriptsOpen && gating === "require-upstream") {
      hold(base, "script-open");
      continue;
    }
    const designGate = gate(number);
    if (!designGate.ok) {
      hold(base, designGate.reason);
      continue;
    }
    const passed = { ...designGate, sandbox: designGate.sandbox || scriptsOpen };
    if (!isWritten) {
      const source = from as "draft" | "script";
      items.push({ ...base, phase, action: "run", via: "ghostwriter", source, apply: "ask", ...(passed.sandbox ? { sandbox: true } : {}) });
      proposals.push({ phase: "writing", chapter: number, slug: readiness!.slug!, source, ref, label });
      continue;
    }
    const apply = consolidated || passed.sandbox ? "ask" : existingApplyPolicy(policy);
    push({ ...base, mode: "rewrite", apply, ...(passed.assumes.length ? { assumes: passed.assumes } : {}), ...(passed.sandbox ? { sandbox: true } : {}), ...(consolidated ? { reason: "consolidated" as const } : {}) }, {
      ...request,
      preset: "chapter-writing",
      mode: "rewrite",
      apply,
      scope: { kind: "chapter", ref, chapter: number, label },
      objective: [prompt, say(words, "An alternative version of the chapter's prose, in the drafts: the final text stays as it is until a choice is made.", "Una versione alternativa della prosa del capitolo, nelle bozze: il testo finale resta com'è finché non si sceglie."), sandboxLine(words, passed)].filter(Boolean).join(" "),
      ...(passed.assumes.length ? { assumes: passed.assumes } : {}),
      language: input.language,
    });
  }
  return { phase, items, runs, proposals };
}

function sandboxLine(words: Words, passed: { sandbox: boolean; assumes: string[] }): string {
  if (!passed.sandbox) return "";
  return passed.assumes.length
    ? say(words, "It works on proposals of the Synopsis that wait for the author's decision (a sandbox): what it makes stays a proposal, stale if they are rejected.", "Lavora su proposte della Sinossi che aspettano la decisione dell'autore (sandbox): quello che fa resta una proposta, superata se vengono rifiutate.")
    : say(words, "Its design is not consolidated (a sandbox): what it makes stays a proposal.", "Il suo progetto non è consolidato (sandbox): quello che fa resta una proposta.");
}

// ─── Preparing the runs ─────────────────────────────────────────────────────

export interface PreparedEnvironmentRuns {
  /** The phase whose runs start now (`null`: nothing to start). */
  phase: EnvironmentPhase | null;
  /** The phases planned now, in order: those before it held everything, then the phase with runs. */
  plans: EnvironmentPhasePlan[];
  /** The phases planned when the runs before them are over. */
  later: EnvironmentPhase[];
  runs: PreparedExistingContentRun[];
  /** The Ghostwriter's proposals of the phase that starts now (the chapters not written yet), made by the autopilot once its runs are over. */
  proposals: EnvironmentProposalJob[];
  /** The files of every run, to commit in one commit. */
  changes: BookFileChange[];
  /** The calls of the runs that start now (the later phases are estimated when they start). */
  estimate: { min: number; max: number };
  /** Something is applied without the author's choice (a delegated or authorised policy, or the Director's final decision): the host asks first. */
  invasive: boolean;
  problems: string[];
  /** What the autopilot is started with (`StartOptions.editorial.selection`). */
  selection: EnvironmentSelection;
}

async function prepareRuns(store: BookStore, plan: EnvironmentPhasePlan, options: { now: Date; createdBy: EditorialRunState["config"]["createdBy"]; layers?: readonly EditorialSettingsLayer[] }) {
  const runs: Array<PreparedExistingContentRun & { item: EnvironmentPlanItem }> = [];
  const changes: BookFileChange[] = [];
  const problems: string[] = [];
  const running = plan.items.filter((item) => item.action === "run" && item.via !== "ghostwriter");
  for (const [index, request] of plan.runs.entries()) {
    const prepared = await prepareEditorialRun(store, options.now, request, { createdBy: options.createdBy, ...(options.layers ? { layers: options.layers } : {}) });
    if (!prepared.state) {
      problems.push(...prepared.problems.map((problem) => `${request.scope.label}: ${problem}`));
      continue;
    }
    runs.push({ runId: prepared.state.config.runId, request, estimate: estimateEditorialCalls(prepared.state.config), item: running[index] });
    changes.push(...prepared.changes);
  }
  return { runs, changes, problems };
}

function invasiveOf(input: EnvironmentRunInput, runs: readonly PreparedExistingContentRun[], later: readonly EnvironmentPhase[]): boolean {
  if (runs.some((run) => run.request.apply === "delegate" || run.request.apply === "replace")) return true;
  if (input.decision === "director" && (runs.length || later.length)) return true;
  const existing = normalizeExistingContentPolicy(input.existing);
  const kinds = later.map((phase) => (phase === "design" ? "synopsis" : phase === "scripting" ? "script" : "prose") as "synopsis" | "script" | "prose");
  return kinds.some((kind) => [policyFor(existing, kind), ...input.chapters.map((chapter) => policyFor(existing, kind, chapter))].some((policy) => policy === "delegate" || policy === "replace"));
}

/**
 * A selection, prepared (B04, B34): its phases planned in order until one has runs (a phase that holds every unit leaves its plan and makes way for the
 * next), the runs of that phase checked by the engine, estimated and ready to commit in one commit, the later phases left for the autopilot to plan when
 * these runs are over. It writes nothing: the host shows the plan, asks the author to confirm what applies without her choice, commits `changes` and
 * starts the autopilot with `{ runs, purpose: "campaign", selection }`.
 */
export async function prepareEnvironmentRuns(store: BookStore, value: EnvironmentRunInput, options: { now: Date; createdBy: EditorialRunState["config"]["createdBy"]; layers?: readonly EditorialSettingsLayer[] }): Promise<PreparedEnvironmentRuns> {
  const input = normalizeEnvironmentInput(value);
  if (!input) throw new TypeError("A selection needs at least one phase (design, scripting, writing) and one chapter, or the description of the book in Design.");
  const view = await loadEnvironmentView(store, { chapters: input.chapters, phases: input.phases });
  const plans: EnvironmentPhasePlan[] = [];
  let phase: EnvironmentPhase | null = null;
  let prepared: Awaited<ReturnType<typeof prepareRuns>> = { runs: [], changes: [], problems: [] };
  let proposals: EnvironmentProposalJob[] = [];
  const phases = [...input.phases];
  while (phases.length) {
    const current = phases.shift()!;
    const plan = environmentPhasePlan(input, current, view);
    plans.push(plan);
    if (!plan.runs.length && !plan.proposals.length) continue;
    phase = current;
    prepared = await prepareRuns(store, plan, options);
    proposals = plan.proposals;
    break;
  }
  const later = phase ? phases : [];
  const selection: EnvironmentSelection = {
    input,
    next: later,
    ...(phase ? { phase } : {}),
    runs: prepared.runs.map((run) => ({ runId: run.runId, phase: phase!, ref: run.item.ref, ...(run.item.chapter !== undefined ? { chapter: run.item.chapter } : {}) })),
    ...(proposals.length ? { proposals: proposals.map((job) => ({ ...job, status: "pending" as const })) } : {}),
    plans: Object.fromEntries(plans.map((plan) => [plan.phase, plan.items])),
  };
  return {
    phase,
    plans,
    later,
    runs: prepared.runs.map(({ item: _item, ...run }) => run),
    proposals,
    changes: prepared.changes,
    estimate: prepared.runs.reduce((sum, run) => ({ min: sum.min + run.estimate.min, max: sum.max + run.estimate.max }), { min: 0, max: 0 }),
    invasive: invasiveOf(input, prepared.runs, later),
    problems: prepared.problems,
    selection,
  };
}

// ─── The autopilot goes on with a selection ────────────────────────────────

/** A store that records what is committed through it instead of committing it (the autopilot commits it with its state). */
function recording(store: BookStore): { store: Pick<BookStore, "read" | "commit">; changes: BookFileChange[] } {
  const changes: BookFileChange[] = [];
  return {
    changes,
    store: {
      read: (path) => store.read(path),
      commit: async (list) => {
        changes.push(...list);
        return {} as Awaited<ReturnType<BookStore["commit"]>>;
      },
    },
  };
}

/**
 * The end of a phase, when the Director has the final decision: what its runs applied (status `applied`) is consolidated by the Director, each unit with
 * the run that applied it (`run:<id>`), in one change of the phase's ledger. Design: the entries (and the description); Scripting: the chapter's Scripts
 * and each scene's (the Scripting's units); Writing: the chapter and its scenes. The Ghostwriter's proposals are never applied: they wait for the author.
 */
async function consolidateApplied(store: BookStore, selection: EnvironmentSelection, done: ReadonlyArray<{ runId: string; status: EditorialRunStatus }>, now: Date): Promise<BookFileChange[]> {
  const phase = selection.phase;
  if (!phase || selection.input.decision !== "director") return [];
  const applied = new Map(selection.runs.filter((run) => run.phase === phase && done.some((entry) => entry.runId === run.runId && entry.status === "applied")).map((run) => [run, `run:${run.runId}`] as const));
  if (!applied.size) return [];
  const recorder = recording(store);
  const vias = new Map<string, string>();
  let units: ConsolidationUnit[] = [];
  if (phase === "design") {
    const snapshot = await loadBookSnapshot(store);
    const outline = await loadOutline(store, snapshot);
    for (const [run, via] of applied) {
      const unit = run.ref === DESIGN_BOOK_REF ? designBookUnit(outline.book) : outline.chapters.filter((entry) => entry.number === run.chapter).map(designEntryUnit)[0];
      if (!unit) continue;
      units.push(unit);
      vias.set(unit.ref, via);
    }
  } else {
    // The chapter and its scenes, as their environment names them: the Scripting's units for Scripts, the Writing's for prose.
    const all = phase === "scripting" ? await scriptingConsolidationUnits(store) : await writingConsolidationUnits(store);
    for (const [run, via] of applied) {
      const own = all.filter((unit) => unit.chapter === run.chapter);
      units = [...units, ...own];
      for (const unit of own) vias.set(unit.ref, via);
    }
  }
  if (!units.length) return [];
  await consolidateUnits(recorder.store, { level: phase, units, by: "director", via: "autopilot", vias, now, message: "Consolidate what the Director applied" });
  return recorder.changes;
}

/** What the autopilot gives a selection to make the Ghostwriter's proposals: its AI client, its clock and its signal. */
export interface EnvironmentSelectionPorts {
  ai: (request: AiRequest) => Promise<AiResponse>;
  now: () => Date;
  signal?: AbortSignal;
}

/**
 * One Ghostwriter's proposal of the selection (a chapter not written yet): the Writing's own request (`requestGhostwriterProposal`), from the chapter's
 * working drafts or its Scripts, with the author's prompt. Its replies are committed by the request as they arrive; a stop keeps what was written in the
 * proposal, and the job says so. Nothing is applied: the proposal waits for the author.
 */
async function makeProposal(store: BookStore, selection: EnvironmentSelection, job: EnvironmentSelectionProposal, ports: EnvironmentSelectionPorts): Promise<EnvironmentSelectionProposal> {
  try {
    const result = await requestGhostwriterProposal(
      { store, ai: ports.ai, now: ports.now, language: selection.input.language, ...(ports.signal ? { signal: ports.signal } : {}) },
      { chapter: job.slug, source: job.source, target: "final", ...(selection.input.prompt ? { prompt: selection.input.prompt } : {}), ...(job.candidate ? { resume: job.candidate } : {}) },
    );
    const candidate = result.candidateId ?? job.candidate;
    return {
      ...job,
      status: result.status === "proposed" ? "proposed" : "failed",
      ...(candidate ? { candidate } : {}),
      ...(result.status === "proposed" ? {} : { message: (result.error ?? result.problems.join(" ")).slice(0, 600) }),
    };
  } catch (error) {
    // A request refused before any call (nothing to write from any more) is said; a stop of the autopilot is the autopilot's to handle.
    if ((error as { name?: unknown })?.name !== "GhostwriterRequestError") throw error;
    return { ...job, status: "failed", message: (error instanceof Error ? error.message : String(error)).slice(0, 600) };
  }
}

/**
 * The next step of a selection once the runs in progress are over (the autopilot's editorial task): first the Ghostwriter's proposals of the phase, one a
 * step; then the end of the phase (what the Director applied, consolidated — committed before anything is planned on it); then the next phases planned
 * on the book as it is, in order, until one has work; their run files are the changes, and their ids the runs the autopilot drives next. When nothing is
 * left the selection is over. `ports`: what the proposals are made with (without them they are not made, and stay pending).
 */
export async function advanceEnvironmentSelection(store: BookStore, selection: EnvironmentSelection, done: ReadonlyArray<{ runId: string; status: EditorialRunStatus }>, options: { now: Date; ports?: EnvironmentSelectionPorts }): Promise<{ selection: EnvironmentSelection; runs: string[]; changes: BookFileChange[]; summary: string }> {
  const italian = isItalian(selection.input.language);
  const pending = selection.proposals?.find((job) => job.status === "pending");
  if (pending && options.ports) {
    const made = await makeProposal(store, selection, pending, options.ports);
    const proposals = selection.proposals!.map((job) => (job === pending ? made : job));
    const summary = made.status === "proposed"
      ? (italian ? `Proposta del Ghostwriter per il capitolo ${made.chapter}: aspetta la tua scelta.` : `The Ghostwriter's proposal of chapter ${made.chapter}: it waits for your choice.`)
      : (italian ? `La proposta del capitolo ${made.chapter} si è fermata: ${made.message ?? ""}` : `The proposal of chapter ${made.chapter} stopped: ${made.message ?? ""}`).trim();
    return { selection: { ...selection, proposals }, runs: [], changes: [], summary };
  }
  if (selection.phase) {
    const changes = await consolidateApplied(store, selection, done, options.now);
    const closed: EnvironmentSelection = { ...selection };
    delete closed.phase;
    if (changes.length) return { selection: closed, runs: [], changes, summary: italian ? "Consolidato quello che il Direttore ha applicato." : "Consolidated what the Director applied." };
    selection = closed;
  }
  const next = [...selection.next];
  const plans = { ...selection.plans };
  if (!next.length) return { selection: { ...selection, plans }, runs: [], changes: [], summary: italian ? "La selezione è finita." : "The selection is over." };
  const view = await loadEnvironmentView(store, { chapters: selection.input.chapters, phases: next });
  while (next.length) {
    const phase = next.shift()!;
    const plan = environmentPhasePlan(selection.input, phase, view);
    plans[phase] = plan.items;
    if (!plan.runs.length && !plan.proposals.length) continue;
    const prepared = await prepareRuns(store, plan, { now: options.now, createdBy: "autopilot" });
    if (prepared.problems.length) {
      const words: Words = { italian };
      const invalid = new Set(plan.items.filter((item) => item.action === "run" && item.via !== "ghostwriter" && !prepared.runs.some((run) => run.item === item)).map((item) => item.ref));
      plans[phase] = plan.items.map((item) => (invalid.has(item.ref) ? { ...item, action: "hold" as const, reason: "invalid" as const, detail: `${holdDetail(words, "invalid", item.chapter)} ${prepared.problems.join("; ")}`.slice(0, 600) } : item));
    }
    if (!prepared.runs.length && !plan.proposals.length) continue;
    const runs = prepared.runs.map((run): EnvironmentSelectionRun => ({ runId: run.runId, phase, ref: run.item.ref, ...(run.item.chapter !== undefined ? { chapter: run.item.chapter } : {}) }));
    const proposals = plan.proposals.map((job): EnvironmentSelectionProposal => ({ ...job, status: "pending" }));
    return {
      selection: { ...selection, next, phase, runs: [...selection.runs, ...runs], ...(proposals.length ? { proposals: [...(selection.proposals ?? []), ...proposals] } : {}), plans },
      runs: runs.map((run) => run.runId),
      changes: prepared.changes,
      summary: italian ? `Fase ${phase}: ${runs.length} giri e ${proposals.length} proposte del Ghostwriter sulle unità scelte.` : `Phase ${phase}: ${runs.length} runs and ${proposals.length} Ghostwriter's proposals on the chosen units.`,
    };
  }
  return { selection: { ...selection, next: [], plans }, runs: [], changes: [], summary: italian ? "La selezione è finita: le fasi restanti non hanno unità su cui lavorare." : "The selection is over: the phases left have no unit to work on." };
}
