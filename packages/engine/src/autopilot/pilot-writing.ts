import type { AiRequest, AiResponse } from "../ai/types.js";
import { loadBookSnapshot, type BookSnapshot } from "../book/snapshot.js";
import { isBookConflictError, type BookStore } from "../book/store.js";
import type { OutlineChapterEntry, ParsedOutline } from "../book/outline.js";
import { loadConsolidationLedger } from "../editorial/consolidation/ledger.js";
import { unitConsolidationState } from "../editorial/consolidation/state.js";
import type { ConsolidationLedger } from "../editorial/consolidation/types.js";
import { designEntryUnit, entryUid } from "../editorial/consolidation/units.js";
import type { EditorialRunRequest } from "../editorial/config.js";
import { askDirectorChoice } from "../editorial/finalize.js";
import { loadOutline } from "../editorial/material.js";
import type { EditorialRunStatus } from "../editorial/types.js";
import { isPreviousVersion, listSynopsisCandidates, synopsisCandidateState, SYNOPSIS_CANDIDATES_DIRECTORY } from "../editorial/versions/synopsis.js";
import { identicalVersions } from "../editorial/versions/director-choice.js";
import { keepCurrentProseChanges, loadProseCandidate, proseCandidateHash } from "../editorial/versions/prose.js";
import { lineupToEditorialRequest } from "../squads/resolve.js";
import { splitStage, type PilotStageId } from "../squads/stages.js";
import { isItalian, stripFrontmatter } from "../util/text.js";
import { consolidateWriting, writingChapterRef, writingConsolidationUnits, writingUnitStates, type WritingUnitState } from "../writing/consolidation.js";
import { refreshWritingMaintenance, type WritingMaintenanceRefresh } from "../writing/maintenance.js";
import { writingPhaseReadiness, type WritingPhaseChapter } from "../writing/phase.js";
import { promoteWritingProposal, type WritingPromotionRefusal } from "../writing/promote.js";
// A static import on purpose, as in `environment-runs.ts`: a dynamic `import()` of the request makes a bundler initialize it lazily, without its module constants.
import { GhostwriterRequestError, requestGhostwriterProposal, type GhostwriterRequestSource } from "../writing/request.js";
import { listWritingUnits, type WritingChapter } from "../writing/units.js";
import { normalizeExistingContentPolicy } from "./existing-content.js";
import { freezeApprovedChapter, laterChaptersInsights } from "./pilot-freeze.js";
import { PILOT_CAPABILITIES, type FamilyStageDriver, type FamilyStageDriverContext, type PilotConsolidateOutcome, type PilotFillOutcome, type PilotHeld, type PilotInsight, type PilotUnitPlan } from "./pilot-types.js";

/**
 * The writing family of the pilot (docs-internal/autopilot-squads-spec.md §2.2, §5.4 «Risk and fallback», WP2b-1): a `FamilyStageDriver` for `writing`.
 *
 * With `PILOT_CAPABILITIES.writingCreateRoom` ON (WP2b-2) the create of a chapter not written yet is the editorial engine's `chapter-writing` run with the FULL create
 * lineup (the Ghostwriter writes scene by scene from the Scripts in round 1, the Brainstormer, Provocateurs, Guardians, readers, auditors and the Director review and
 * decide, `apply: ask`): `create` returns that request and `afterCreate` takes the proposal the run made (`proposalOfRun`) and fills it as below. With the flag OFF
 * (the fallback, kept working and tested):
 * - **writing-create** — a chapter not written yet gets the Ghostwriter's own request (`requestGhostwriterProposal`, one call per scene, `source: "script"`
 *   when its Scripts are consolidated, else the working draft; `target: "final"`), then the fill (`promoteWritingProposal`: the first text of the chapter, the
 *   working text, not consolidated) and the maintenance refresh (`refreshWritingMaintenance`: scene summaries, chapter resume, total resume) BEFORE the next
 *   chapter starts, so that chapter k+1 reads chapter k's refreshed summary. A chapter already written is made again by an editorial `chapter-writing`
 *   `rewrite` run with the create lineup (its result stays a proposal beside the text). The create lineup's room is not called for a chapter that is written
 *   for the first time (the explainer says so).
 * Either way the fill (`promoteWritingProposal`, `by` the Director, working text, not consolidated) and the maintenance refresh are the same code.
 * - **writing-validate** — the full squad through the editorial engine: a `chapter-writing` `review` run on the written chapter (the validate lineup), the
 *   Director's choice among the chapter's proposals first when it decides, then consolidation of the chapter and its scenes and the freeze of the approved
 *   chapter (`pilot-freeze.ts`).
 *
 * Why a driver is more than the shape of `pilot-types.ts`: a Ghostwriter's own request is not an editorial run, so the pilot asks `writingCreateIsDirect(unit)` and
 * calls `createDirect` instead of `create` (it gets a `{ runId, status }` it hands to `afterCreate` like a run's: `runId` is the proposal's id). The AI client and
 * the signal reach the driver as extra fields of the context (`WritingDriverContext`): without `ai` nothing that calls the Ghostwriter or the Director is made
 * and the summaries stay in the maintenance record for a later refresh.
 */

export interface WritingDriverContext extends FamilyStageDriverContext {
  /** The shared AI client of the autopilot (needed by `createDirect`, the Director's choice and the maintenance refresh). */
  ai?: (request: AiRequest) => Promise<AiResponse>;
  signal?: AbortSignal;
  /** Bring the book memory up to date when a refresh rewrote summaries. */
  bookMemory?: boolean;
  /** The saga the book belongs to, as a prompt block. */
  saga?: () => Promise<string>;
}

/** What `createDirect` gives back: the same pair a finished run gives `afterCreate` (`runId`: the proposal's id; `status`: `completed_proposed` or `failed`). */
export interface WritingDirectCreate {
  runId: string;
  status: EditorialRunStatus;
  calls: number;
  usage: { inputTokens: number; outputTokens: number; cost?: number; currency?: string };
  error?: string;
}

export function writingCreateIsDirect(unit: Pick<PilotUnitPlan, "stage" | "action">): boolean {
  return unit.stage === "writing-create" && unit.action === "create" && !PILOT_CAPABILITIES.writingCreateRoom;
}

const APPROVED = new Set<EditorialRunStatus>(["approved", "applied", "verified"]);

const say = (italian: boolean, en: string, it: string) => (italian ? it : en);

// ─── The book as the planner reads it ──────────────────────────────────────────────

interface WritingView {
  snapshot: BookSnapshot;
  outline: ParsedOutline;
  design: ConsolidationLedger;
  synopsisProposals: Map<number, string[]>;
  writing: WritingChapter[];
  states: WritingUnitState[];
  readiness: Map<number, WritingPhaseChapter>;
}

/** The book as the planner reads it; the Writing's readiness is read for `chapters` (none: not read, for a caller that only needs the design). */
async function loadView(store: BookStore, chapters: readonly number[] = []): Promise<WritingView> {
  const snapshot = await loadBookSnapshot(store);
  const outline = await loadOutline(store, snapshot);
  const design = (await loadConsolidationLedger(store, "design")).ledger;
  const paths = [...snapshot.files.keys()].filter((path) => path.startsWith(`${SYNOPSIS_CANDIDATES_DIRECTORY}/`) && path.endsWith(".md"));
  const files = paths.length ? (store.readMany ? await store.readMany(paths) : (await Promise.all(paths.map((path) => store.read(path)))).filter((file): file is NonNullable<typeof file> => Boolean(file))) : [];
  const synopsisProposals = new Map<number, string[]>();
  for (const candidate of listSynopsisCandidates(files).candidates) {
    if (candidate.status !== "proposed" || isPreviousVersion(candidate)) continue;
    const byUid = candidate.target.uid ? outline.chapters.find((entry) => entryUid(entry) === candidate.target.uid) : undefined;
    const number = candidate.target.kind === "book" ? 0 : byUid?.number ?? candidate.target.number;
    if (number === undefined) continue;
    const active = number === 0 ? outline.book : outline.chapters.find((entry) => entry.number === number) ?? null;
    if (synopsisCandidateState(candidate, active) !== "pending") continue;
    synopsisProposals.set(number, [...(synopsisProposals.get(number) ?? []), candidate.id]);
  }
  const writing = await listWritingUnits(store, { snapshot });
  const states = await writingUnitStates(store, { snapshot, units: writing });
  const readiness = new Map((await writingPhaseReadiness(store, { scripts: "any", snapshot, units: writing, chapters })).map((chapter) => [chapter.number, chapter]));
  return { snapshot, outline, design, synopsisProposals, writing, states, readiness };
}

function chapterNumbers(plan: FamilyStageDriverContext["plan"], view: WritingView): number[] {
  if (plan.chapters !== "all") return [...new Set(plan.chapters)].filter((number) => Number.isSafeInteger(number) && number >= 1).sort((left, right) => left - right);
  return [...new Set([...view.outline.chapters.map((entry) => entry.number), ...view.writing.map((unit) => unit.number)])].filter((number) => number >= 1).sort((left, right) => left - right);
}

/** The design upstream of a chapter (its entry) as the writing sees it: canon (consolidated as it is), waiting for a decision, or open. */
function designUpstream(view: WritingView, number: number): "canon" | "decision" | "open" {
  if (view.synopsisProposals.get(number)?.length) return "decision";
  const entry: OutlineChapterEntry | undefined = view.outline.chapters.find((item) => item.number === number);
  if (!entry || entry.unreadable) return "open";
  const state = unitConsolidationState(designEntryUnit(entry), view.design);
  return state.phase === "consolidated" && !state.flags.modified ? "canon" : "open";
}

const isWritten = (unit: WritingChapter | undefined): unit is WritingChapter => Boolean(unit && !unit.draftOnly && unit.scenes.some((scene) => scene.final));

function chapterState(view: WritingView, number: number): WritingUnitState | undefined {
  return view.states.find((item) => item.unit.chapter === number && item.ref.startsWith("chapter:"));
}

function unitRef(view: WritingView, unit: WritingChapter | undefined, number: number): string {
  const entry = view.outline.chapters.find((item) => item.number === number);
  return unit ? writingChapterRef(unit, entry ? entryUid(entry) : undefined) : `chapter:${number}`;
}

function labelOf(italian: boolean, number: number, title: string | undefined): string {
  return say(italian, `The prose of chapter ${number}${title ? `: ${title}` : ""}`, `La prosa del capitolo ${number}${title ? `: ${title}` : ""}`);
}

function holdMessage(italian: boolean, reason: PilotHeld["reason"], number: number): string {
  const n = String(number);
  switch (reason) {
    case "consolidated": return say(italian, `Chapter ${n}: its prose is approved already.`, `Capitolo ${n}: la sua prosa è già approvata.`);
    case "frozen": return say(italian, `Chapter ${n}: it is frozen; look at what changed before the autopilot works on it.`, `Capitolo ${n}: è congelato; guarda cosa è cambiato prima che l'autopilota ci lavori.`);
    case "keep": return say(italian, `Chapter ${n}: the author keeps what is written.`, `Capitolo ${n}: l'autore tiene quello che c'è scritto.`);
    case "upstream-open": return say(italian, `Chapter ${n}: its design or its Scripts are not approved yet.`, `Capitolo ${n}: il suo progetto o i suoi Script non sono ancora approvati.`);
    case "upstream-decision": return say(italian, `Chapter ${n}: a proposal of its design, its Scripts or its prose waits for a decision.`, `Capitolo ${n}: una proposta del suo progetto, dei suoi Script o della sua prosa aspetta una decisione.`);
    default: return say(italian, `Chapter ${n}: there is nothing to write it from (no draft and no Scripts).`, `Capitolo ${n}: non c'è niente da cui scriverlo (né bozze né Script).`);
  }
}

const ENDS_SENTENCE = /[.!?…»"')\]]$/;

function proseObjective(context: FamilyStageDriverContext, ...lines: string[]): string {
  const prompt = context.plan.prompt?.trim();
  const withPeriod = (text: string) => (ENDS_SENTENCE.test(text.trim()) ? text.trim() : `${text.trim()}.`);
  return [prompt ? withPeriod(prompt) : "", ...lines].filter(Boolean).join(" ");
}

// ─── The driver ────────────────────────────────────────────────────────────────

async function plan(context: FamilyStageDriverContext, stage: PilotStageId): Promise<{ units: PilotUnitPlan[]; held: PilotHeld[] }> {
  const italian = isItalian(context.language);
  const { kind } = splitStage(stage);
  const first = await loadView(context.store);
  const numbers = chapterNumbers(context.plan, first);
  const view = { ...first, readiness: new Map((await writingPhaseReadiness(context.store, { scripts: "any", snapshot: first.snapshot, units: first.writing, chapters: numbers })).map((chapter) => [chapter.number, chapter])) };
  const existing = normalizeExistingContentPolicy(context.plan.existing);
  const gating = context.plan.gating;
  const decider = context.resolved.lineup.decider ?? "director";
  const units: PilotUnitPlan[] = [];
  const held: PilotHeld[] = [];
  for (const number of numbers) {
    const chapter = view.writing.find((item) => item.number === number);
    const readiness = view.readiness.get(number);
    const written = isWritten(chapter);
    const state = chapterState(view, number);
    const title = chapter?.title ?? readiness?.title;
    const base = { stage, ref: unitRef(view, chapter, number), chapter: number, label: labelOf(italian, number, title) };
    const hold = (reason: PilotHeld["reason"]) => held.push({ unit: { ...base, action: kind === "validate" ? "review" : written ? "rewrite" : "create" }, reason, message: holdMessage(italian, reason, number) });
    if (kind === "validate") {
      if (!written) { hold("unavailable"); continue; }
      if (state?.phase === "consolidated" && !state.flags.modified) { hold("consolidated"); continue; }
      if (chapter.frozen) { hold("frozen"); continue; }
      if (chapter.proposals.some((proposal) => proposal.state === "pending" || proposal.state === "stale") && decider === "author") { hold("upstream-decision"); continue; }
      units.push({ ...base, action: "review" });
      continue;
    }
    const from = written ? "final" : readiness?.from === "draft" || readiness?.from === "script" ? readiness.from : null;
    if (!from) { hold("unavailable"); continue; }
    if (chapter?.frozen) { hold("frozen"); continue; }
    const consolidated = written && state?.phase === "consolidated";
    if (consolidated && !context.plan.includeConsolidated) { hold("consolidated"); continue; }
    if (state?.phase === "decision") { hold("upstream-decision"); continue; }
    const policy = existing.chapters?.[number]?.prose ?? existing.prose;
    if (written && policy === "keep") { hold("keep"); continue; }
    if (readiness?.pendingScripts.length) { hold("upstream-decision"); continue; }
    if (readiness?.unapprovedScripts.length && gating === "require-upstream") { hold("upstream-open"); continue; }
    if (gating !== "skip") {
      const upstream = designUpstream(view, number);
      if (upstream !== "canon" && gating === "require-upstream") { hold(upstream === "decision" ? "upstream-decision" : "upstream-open"); continue; }
    }
    units.push({ ...base, action: written ? "rewrite" : "create" });
  }
  return { units, held };
}

function scopeOf(unit: PilotUnitPlan) {
  return { kind: "chapter" as const, ref: unit.ref, ...(unit.chapter !== undefined ? { chapter: unit.chapter } : {}), label: unit.label };
}

async function create(context: FamilyStageDriverContext, unit: PilotUnitPlan): Promise<EditorialRunRequest> {
  const italian = isItalian(context.language);
  if (writingCreateIsDirect(unit)) throw new Error(`The chapter ${unit.chapter ?? unit.ref} is first written by the Ghostwriter's own request: call createDirect (writingCreateIsDirect says so).`);
  const rewrite = unit.action === "rewrite";
  return lineupToEditorialRequest(context.resolved, {
    preset: "chapter-writing",
    scope: scopeOf(unit),
    mode: rewrite ? "rewrite" : "create",
    language: context.language,
    objective: proseObjective(context, rewrite
      ? say(italian, "An alternative version of the chapter's prose, in the drafts: the final text stays as it is until a choice is made.", "Una versione alternativa della prosa del capitolo, nelle bozze: il testo finale resta com'è finché non si sceglie.")
      : say(italian, `The prose of chapter ${unit.chapter}, from its Scripts.`, `La prosa del capitolo ${unit.chapter}, dai suoi Script.`)),
  });
}

/** The source of a first text: the consolidated Scripts when the chapter has them, else the author's working drafts, else the Scripts as they are. */
function sourceOf(chapter: WritingChapter, readiness: WritingPhaseChapter | undefined): GhostwriterRequestSource | null {
  const scripted = chapter.scenes.some((scene) => scene.script);
  if (scripted && !readiness?.unapprovedScripts.length) return "script";
  if (chapter.scenes.some((scene) => scene.draft)) return "draft";
  return scripted ? "script" : null;
}

/**
 * The create of a chapter not written yet in the fallback: the Ghostwriter's own request, one call per scene. A request that stopped earlier on this chapter
 * (a proposal `generating` or `failed`) goes on from the scenes it has. Never throws for a refused request: it says why in `error`.
 */
async function createDirect(context: WritingDriverContext, unit: PilotUnitPlan): Promise<WritingDirectCreate> {
  const italian = isItalian(context.language);
  const none = { calls: 0, usage: { inputTokens: 0, outputTokens: 0 } };
  const failed = (error: string): WritingDirectCreate => ({ runId: "", status: "failed", ...none, error });
  if (!context.ai) return failed(say(italian, "The Ghostwriter cannot be called: the pilot gave no AI client.", "Il Ghostwriter non si può chiamare: il pilota non ha dato un client AI."));
  const units = await listWritingUnits(context.store);
  const chapter = units.find((item) => item.number === unit.chapter);
  if (!chapter) return failed(holdMessage(italian, "unavailable", unit.chapter ?? 0));
  const readiness = (await writingPhaseReadiness(context.store, { scripts: "any", units, chapters: [chapter.number] })).find((item) => item.number === chapter.number);
  const source = sourceOf(chapter, readiness);
  if (!source) return failed(holdMessage(italian, "unavailable", chapter.number));
  const resume = chapter.proposals.find((proposal) => proposal.target === "final" && proposal.origin === "ghostwriter" && (proposal.status === "failed" || proposal.status === "generating"));
  const ghostwriter = context.resolved.lineup.ghostwriter ?? undefined;
  try {
    const result = await requestGhostwriterProposal(
      { store: context.store, ai: context.ai, now: context.now, language: context.language, ...(context.signal ? { signal: context.signal } : {}), ...(context.saga ? { saga: context.saga } : {}) },
      { chapter: chapter.slug, source, target: "final", ...(ghostwriter ? { ghostwriter } : {}), ...(context.plan.prompt?.trim() ? { prompt: context.plan.prompt.trim() } : {}), ...(resume ? { resume: resume.id } : {}) },
    );
    const status: EditorialRunStatus = result.status === "proposed" ? "completed_proposed" : "failed";
    const error = result.status === "proposed" ? undefined : (result.error ?? result.problems.join(" ")).slice(0, 600) || undefined;
    return { runId: result.candidateId ?? "", status, calls: result.calls, usage: result.usage, ...(error ? { error } : {}) };
  } catch (error) {
    // A request refused before any call (nothing to write from any more) is said; a stop of the autopilot is the autopilot's to handle.
    if (!(error instanceof GhostwriterRequestError)) throw error;
    return failed(error.message.slice(0, 600));
  }
}

function refusalText(italian: boolean, refusal: WritingPromotionRefusal): string {
  switch (refusal.kind) {
    case "frozen": return refusal.messages.join(" ") || say(italian, "The chapter is frozen.", "Il capitolo è congelato.");
    case "blocked": return refusal.messages.join(" ");
    case "stale": return say(italian, `The files it was made on changed: ${refusal.paths.join(", ")}.`, `I file su cui era fatta sono cambiati: ${refusal.paths.join(", ")}.`);
    case "draft_exists": return say(italian, `It would replace the author's drafts: ${refusal.paths.join(", ")}.`, `Sostituirebbe le bozze dell'autore: ${refusal.paths.join(", ")}.`);
    case "invalid": return refusal.message;
    case "conflict": return say(italian, `${refusal.path ?? "A file"} changed while it was used.`, `${refusal.path ?? "Un file"} è cambiato mentre lo usavo.`);
    case "changed": return say(italian, "The proposal changed while it was read.", "La proposta è cambiata mentre la leggevo.");
    case "applied": return say(italian, "The proposal was used already.", "La proposta è già stata usata.");
    default: return say(italian, "The proposal is gone.", "La proposta non c'è più.");
  }
}

function refreshText(italian: boolean, refresh: WritingMaintenanceRefresh): string {
  const left = refresh.left.length;
  return [
    left ? say(italian, `${left} summaries are left for a later refresh.`, `${left} riassunti restano per un aggiornamento successivo.`) : "",
    refresh.error ? say(italian, `The refresh stopped: ${refresh.error}`, `L'aggiornamento si è fermato: ${refresh.error}`) : "",
  ].filter(Boolean).join(" ");
}

/** The proposal of the prose an editorial run made (`run` on the candidate: the run's own, written when it ended), the newest of the chapter's open ones. */
async function proposalOfRun(store: BookStore, chapter: WritingChapter, runId: string): Promise<string | null> {
  let found: { id: string; created: string } | null = null;
  for (const proposal of chapter.proposals) {
    if (proposal.target !== "final" || proposal.origin !== "editorial") continue;
    const loaded = await loadProseCandidate((path) => store.read(path), proposal.id);
    if (loaded?.candidate.run !== runId) continue;
    if (!found || proposal.created_at >= found.created) found = { id: proposal.id, created: proposal.created_at };
  }
  return found?.id ?? null;
}

async function afterCreate(context: WritingDriverContext, unit: PilotUnitPlan, run: { runId: string; status: EditorialRunStatus; error?: string }): Promise<PilotFillOutcome> {
  const italian = isItalian(context.language);
  // A written chapter is made again as a proposal that waits beside its text: nothing to fill.
  if (unit.action !== "create") return { status: "proposal", reason: say(italian, "The chapter was written already: the new version waits for a decision.", "Il capitolo era già scritto: la nuova versione aspetta una decisione.") };
  const room = !writingCreateIsDirect(unit);
  if (!room && (run.status !== "completed_proposed" || !run.runId)) return { status: "refused", reason: run.error ?? say(italian, "The Ghostwriter stopped before the chapter was complete: what it wrote is kept and goes on at the next start.", "Il Ghostwriter si è fermato prima della fine del capitolo: quello che ha scritto resta e riprende al prossimo avvio.") };
  const units = await listWritingUnits(context.store);
  const chapter = units.find((item) => item.number === unit.chapter);
  // Only an empty unit is filled: one the author (or another run) wrote meanwhile stays as it is, and the proposal waits beside it.
  if (isWritten(chapter)) return { status: "proposal", reason: say(italian, "The chapter has text now: the proposal waits for a decision.", "Il capitolo ha del testo ora: la proposta aspetta una decisione.") };
  if (context.plan.gating === "allow-assumed" && unit.chapter !== undefined) {
    const view = await loadView(context.store);
    if (designUpstream(view, unit.chapter) !== "canon") return { status: "proposal", reason: say(italian, "Its design is not approved (a sandbox): the proposal stays a proposal.", "Il suo progetto non è approvato (sandbox): la proposta resta una proposta.") };
  }
  // The proposal: the Ghostwriter's own request is its id; a room's run made one of its own, found by the run it came from.
  const candidateId = room ? (chapter ? await proposalOfRun(context.store, chapter, run.runId) : null) : run.runId;
  if (!candidateId) return { status: "refused", reason: say(italian, `The run ${run.runId} made no version of the prose to put in place${run.error ? `: ${run.error}` : "."}`, `Il giro ${run.runId} non ha fatto nessuna versione della prosa da mettere al suo posto${run.error ? `: ${run.error}` : "."}`) };
  const loaded = await loadProseCandidate((path) => context.store.read(path), candidateId);
  if (!loaded) return { status: "refused", reason: say(italian, `The proposal ${candidateId} is gone.`, `La proposta ${candidateId} non c'è più.`) };
  const used = await promoteWritingProposal(
    { store: context.store, now: context.now, language: context.language },
    { candidateId, by: "director", expectedHash: proseCandidateHash(loaded.candidate), rationale: say(italian, "The autopilot's first text of an empty chapter (pilot:writing-create): a working text, not consolidated.", "Il primo testo di un capitolo vuoto dell'autopilota (pilot:writing-create): testo di lavoro, non consolidato.") },
  );
  if (used.status === "refused") return { status: "refused", reason: refusalText(italian, used.refusal) };
  // The summaries, the chapter's resume and the book so far, before the next chapter starts (its prompt reads them).
  if (!context.ai) return { status: "filled", reason: say(italian, "The summaries wait for a refresh: no AI client.", "I riassunti aspettano un aggiornamento: nessun client AI.") };
  if (!used.pending.length) return { status: "filled" };
  const refresh = await refreshWritingMaintenance({ store: context.store, ai: context.ai, now: context.now, language: context.language, ...(context.signal ? { signal: context.signal } : {}), ...(context.bookMemory ? { bookMemory: true } : {}) }, { items: used.pending });
  const reason = refreshText(italian, refresh);
  return { status: "filled", ...(reason ? { reason } : {}) };
}

// ─── The Director chooses among a chapter's proposals ─────────────────────────────────

export interface WritingResolveOutcome {
  chapter: number;
  candidate: string;
  outcome: "used" | "kept" | "left";
  reason: string;
}

/**
 * `resolveWritingProposals` (§5.3 for the prose): for each chapter given that has a proposal of its prose waiting (the newest), the Director reads the text the book has
 * and the proposal, blind, and chooses; its choice is used with the author's own checks (`promoteWritingProposal`: locks, stale, frozen) or the current text is kept. A
 * choice that cannot be made (`needs_author`, a reply that cannot be read, a choice that is not applicable, a refused promotion) leaves the proposal for the author, with why.
 */
export async function resolveWritingProposals(ports: { store: BookStore; ai: (request: AiRequest) => Promise<AiResponse>; now: () => Date; language?: string }, input: { chapters?: readonly number[] } = {}): Promise<WritingResolveOutcome[]> {
  const italian = isItalian(ports.language);
  const language = ports.language ?? "en";
  const outcomes: WritingResolveOutcome[] = [];
  for (const chapter of await listWritingUnits(ports.store)) {
    if (input.chapters && !input.chapters.includes(chapter.number)) continue;
    const waiting = chapter.proposals.filter((proposal) => proposal.target === "final" && proposal.state === "pending").at(-1);
    if (!waiting || !isWritten(chapter)) continue;
    const left = (reason: string) => outcomes.push({ chapter: chapter.number, candidate: waiting.id, outcome: "left", reason });
    const loaded = await loadProseCandidate((path) => ports.store.read(path), waiting.id);
    if (!loaded) { left(say(italian, "The proposal is gone.", "La proposta non c'è più.")); continue; }
    const { candidate } = loaded;
    const current = (await Promise.all(chapter.scenes.filter((scene) => scene.final).map(async (scene) => stripFrontmatter((await ports.store.read(scene.final!.path))?.content ?? "").trim()))).filter(Boolean).join("\n\n");
    const proposed = candidate.scenes.map((scene) => scene.body.trim()).filter(Boolean).join("\n\n");
    if (identicalVersions(current, proposed)) {
      await ports.store.commit(keepCurrentProseChanges(candidate, "director", ports.now(), say(italian, "The proposal says the same as the text: nothing to choose.", "La proposta dice quello che dice il testo: niente da scegliere.")), `Keep the current text of ${chapter.slug}`);
      outcomes.push({ chapter: chapter.number, candidate: candidate.id, outcome: "kept", reason: say(italian, "Identical to the text.", "Identica al testo.") });
      continue;
    }
    const choice = await askDirectorChoice({ ai: ports.ai, language }, { current, draft: proposed, seed: candidate.id });
    if (!choice) { left(say(italian, "The Director's reply could not be used.", "La risposta del Direttore non era utilizzabile.")); continue; }
    if (choice.choice === "needs_author") { left(choice.rationale); continue; }
    if (choice.choice === "current") {
      await ports.store.commit(keepCurrentProseChanges(candidate, "director", ports.now(), choice.rationale), `Keep the current text of ${chapter.slug}`);
      outcomes.push({ chapter: chapter.number, candidate: candidate.id, outcome: "kept", reason: choice.rationale });
      continue;
    }
    if (!choice.applicable) { left(choice.rationale); continue; }
    const used = await promoteWritingProposal({ store: ports.store, now: ports.now, language }, { candidateId: candidate.id, by: "director", expectedHash: proseCandidateHash(candidate), rationale: choice.rationale });
    if (used.status === "refused") left(refusalText(italian, used.refusal));
    else outcomes.push({ chapter: chapter.number, candidate: candidate.id, outcome: "used", reason: choice.rationale });
  }
  return outcomes;
}

// ─── Validate and consolidate ───────────────────────────────────────────────────────

async function validateUnit(context: WritingDriverContext, unit: PilotUnitPlan): Promise<EditorialRunRequest[]> {
  const italian = isItalian(context.language);
  const decider = context.resolved.lineup.decider ?? "director";
  // The Director chooses among the chapter's waiting proposals first (when it decides and can be called); the review then reads the text that stands.
  if (decider !== "author" && context.ai && unit.chapter !== undefined) {
    await resolveWritingProposals({ store: context.store, ai: context.ai, now: context.now, language: context.language }, { chapters: [unit.chapter] });
  }
  const units = await listWritingUnits(context.store);
  const later = units.filter((item) => unit.chapter !== undefined && item.number > unit.chapter && isWritten(item)).map((item) => item.number);
  const lines = later.length
    ? [say(italian, `Chapters ${later.join(", ")} are already written from this chapter as it is: keep what they rely on (preserve it) and say it in the instructions.`, `I capitoli ${later.join(", ")} sono già scritti su questo capitolo com'è: conserva ciò su cui si appoggiano (preserve) e dillo nelle istruzioni.`)]
    : [];
  return [lineupToEditorialRequest(context.resolved, {
    preset: "chapter-writing",
    scope: scopeOf(unit),
    mode: "review",
    language: context.language,
    objective: proseObjective(context, say(italian, "Review the chapter as it is and approve it or improve it.", "Rivedi il capitolo com'è e approvalo o miglioralo."), ...lines),
  })];
}

async function consolidate(context: WritingDriverContext, runs: Array<{ unit: PilotUnitPlan; runId: string; status: EditorialRunStatus; shortfall?: boolean }>): Promise<PilotConsolidateOutcome> {
  const italian = isItalian(context.language);
  const by = (context.resolved.lineup.decider ?? "director") === "author" ? "author" : "director";
  const consolidated: string[] = [];
  const held: PilotConsolidateOutcome["held"] = [];
  const revised: number[] = [];
  for (const run of runs) {
    if (!APPROVED.has(run.status)) {
      held.push({ ref: run.unit.ref, reason: run.status });
      continue;
    }
    const all = await writingConsolidationUnits(context.store);
    const own = all.filter((item) => item.chapter === run.unit.chapter);
    const refs = own.map((item) => item.ref);
    if (!refs.includes(run.unit.ref)) refs.unshift(run.unit.ref);
    const note = run.shortfall
      ? say(italian, `Approved by ${by} below the target (the editorial squad accepts the best version): run ${run.runId}.`, `Approvato da ${by === "director" ? "il Direttore" : "l'autore"} sotto l'obiettivo (la squadra editoriale accetta la versione migliore): giro ${run.runId}.`)
      : say(italian, `Approved by the validation run ${run.runId}.`, `Approvato dal giro di validazione ${run.runId}.`);
    let result;
    try {
      result = await consolidateWriting(context.store, { refs, by, via: "pilot:writing-validate", note, now: context.now() });
    } catch (error) {
      if (!isBookConflictError(error)) throw error;
      held.push({ ref: run.unit.ref, reason: "changed" });
      continue;
    }
    const chapterOutcome = result.outcomes.find((item) => item.ref === run.unit.ref);
    if (chapterOutcome && chapterOutcome.outcome !== "skipped") {
      consolidated.push(run.unit.ref);
      // Approved: frozen as the autopilot always freezes a chapter it approves (the author's later edit is noticed).
      const slug = (await listWritingUnits(context.store)).find((item) => item.number === run.unit.chapter)?.slug;
      if (slug) await freezeApprovedChapter(context.store, slug, { now: context.now(), language: context.language });
      if (run.status === "applied") revised.push(run.unit.chapter ?? 0);
    } else held.push({ ref: run.unit.ref, reason: chapterOutcome?.reason ?? "skipped" });
  }
  const insights: PilotInsight[] = await laterChaptersInsights(context.store, revised.filter((number) => number > 0));
  return { consolidated, held, insights };
}

/** The writing family of the pilot. Register it as `registerFamilyDriver(writingStageDriver)` (WP2a's registry). */
export const writingStageDriver: FamilyStageDriver & {
  family: "writing";
  plan(context: FamilyStageDriverContext, stage: PilotStageId): Promise<{ units: PilotUnitPlan[]; held: PilotHeld[] }>;
  createDirect(context: WritingDriverContext, unit: PilotUnitPlan): Promise<WritingDirectCreate>;
  isDirect(unit: Pick<PilotUnitPlan, "stage" | "action">): boolean;
} = {
  family: "writing",
  plan,
  create,
  afterCreate: (context, unit, run) => afterCreate(context as WritingDriverContext, unit, run),
  validateUnit: (context, unit) => validateUnit(context as WritingDriverContext, unit),
  consolidate: (context, runs) => consolidate(context as WritingDriverContext, runs),
  createDirect: (context, unit) => createDirect(context, unit),
  isDirect: writingCreateIsDirect,
};
