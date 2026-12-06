import type { AiRequest, AiResponse } from "../../ai/types.js";
import type { BookStore } from "../../book/store.js";
import { isItalian } from "../../util/text.js";
import { askDirectorChoice } from "../finalize.js";
import { editorialRunInstructions } from "../instructions/operations.js";
import { chooseSynopsisDraft, listSynopsisDrafts, synopsisDraftUnit, type SynopsisDraftChoiceResult, type SynopsisDraftView } from "./synopsis-choice.js";
import { BatchedBookStore } from "./batched-book-store.js";
import { mergeVersions } from "./merge.js";
import { isPreviousVersion } from "./synopsis.js";

/**
 * «Resolve the proposals»: what the author asks of the Director — or of the Director and the Brainstormer — for the drafts of the Synopsis that wait for a choice,
 * so that they think about it. For each draft still to choose:
 *
 * - `director`: the Director compares the entry and the draft, blind, and recommends a choice (a real call); with `adoptMode: "preapproved"` a valid choice is applied
 *   with the same checks as the author's own, while `review` leaves it to the author;
 * - `director-brainstormer`: the same comparison; when the Director says that neither version is right as it is, the two make a new version from both (a creative
 *   merge: the Director instructs, the Brainstormer adds ideas, the Director validates). Only preapproval lets the Director adopt it, and only when valid, fresh and unlocked.
 *
 * The versions a use replaced (origin `previous`, see `isPreviousVersion`) are not proposals: the Director never resolves them on its own (they are decided only when named in `candidateIds`).
 * Nothing is applied that the author's own choice would have refused: a locked decision, a frozen chapter and a deletion stay for the author, and are said.
 * Every outcome is one entry of the result, in the order of the drafts, and a draft that fails does not stop the next.
 */

export type SynopsisResolveBy = "director" | "director-brainstormer";
export type SynopsisResolveAdoptMode = "review" | "preapproved";

/** What happened to one draft. `left`: it stays for the author (the detail says why). */
export type SynopsisResolveOutcome = "used" | "kept" | "merged" | "left";

export interface SynopsisResolved {
  id: string;
  /** `book` or `chapter N`, the way the drafts are listed. */
  target: string;
  outcome: SynopsisResolveOutcome;
  /** In a sentence, in the language of the book. */
  detail: string;
  /** The Director's reason, when there was a choice. */
  rationale?: string;
}

export interface SynopsisResolveRequest {
  by: SynopsisResolveBy;
  /** `preapproved` is the author's per-job authorization to adopt valid choices; `review` only recommends and leaves every decision for the author. */
  adoptMode?: SynopsisResolveAdoptMode;
  /** `end` keeps one in-memory working copy and commits it once after the batch; default is the existing one-commit-per-choice behaviour. */
  publish?: "immediate" | "end";
  /** Only these drafts (`cand-…`); none: every proposal still to choose (never a version a use replaced: those are resolved only when named here). */
  candidateIds?: readonly string[];
}

export type SynopsisResolveStep = "reading" | "comparing" | "applying" | "merging";

export interface SynopsisResolveUsage {
  calls: number;
  cost?: number;
  tokens?: number;
  inputTokens?: number;
  outputTokens?: number;
  cachedInputTokens?: number;
}

export interface SynopsisResolveDraftEvent {
  id: string;
  target: string;
  index: number;
  total: number;
  status: "started" | "step" | "done";
  step: SynopsisResolveStep;
  outcome?: SynopsisResolveOutcome;
  failed?: boolean;
  /** Every target queued for this job, in processing order. */
  queue: readonly { id: string; target: string }[];
  /** What has finished so far (a snapshot, never a mutable reference). */
  result: SynopsisResolveResult;
  usage: SynopsisResolveUsage;
}

export interface SynopsisResolvePorts {
  store: BookStore;
  ai: (request: Omit<AiRequest, "signal">) => Promise<AiResponse>;
  now: () => Date;
  language: string;
  /** Stable, host-owned tag used to find this job's calls in the existing AI call recorder. */
  jobId?: string;
  signal?: AbortSignal;
  /** Told as a draft starts, moves between visible stages, and ends. */
  onDraft?: (event: SynopsisResolveDraftEvent) => void;
}

/** What the host did with the choices the Director made (set by the autopilot session, which knows how the book is published): present only when it tried to publish. */
export interface SynopsisResolvePublication {
  published: boolean;
  /** Why it could not be published, in the host's own words. */
  error?: string;
}

export interface SynopsisResolveResult {
  /** Present for jobs made by an adopt-mode-aware host; older saved results remain readable. */
  adoptMode?: SynopsisResolveAdoptMode;
  /** Whether this resolution wrote a book commit (including a merged version left for review). */
  committed?: boolean;
  drafts: SynopsisResolved[];
  /** Whether the choices were published to where the book is kept; absent when nothing was decided or the book is not published. */
  publication?: SynopsisResolvePublication;
  /** What could not be read in the Synopsis' drafts (said, never silent). */
  problems: string[];
  /** The calls made and what they cost (`cost` is absent when a call's price is unknown; tokens are estimated only when the provider gives them). */
  usage: SynopsisResolveUsage;
}

function fieldText(value: unknown): string {
  if (Array.isArray(value)) return value.map((item) => (typeof item === "string" ? item : JSON.stringify(item))).join("; ");
  return typeof value === "string" ? value : JSON.stringify(value);
}

function entryText(entry: { title?: string; body?: string; design?: Record<string, unknown> | null } | null | undefined): string {
  if (!entry) return "";
  const design = entry.design ? Object.entries(entry.design).map(([key, value]) => `${key}: ${fieldText(value)}`).join("\n") : "";
  return `${entry.title ?? ""}\n\n${entry.body ?? ""}${design ? `\n\n${design}` : ""}`.trim();
}

const targetOf = (view: SynopsisDraftView): string => (view.candidate.target.kind === "book" ? "book" : `chapter ${view.candidate.target.number ?? "?"}`);

/** Resolves the drafts of the Synopsis that wait for a choice (see the module). */
export async function resolveSynopsisDrafts(ports: SynopsisResolvePorts, request: SynopsisResolveRequest): Promise<SynopsisResolveResult> {
  const italian = isItalian(ports.language);
  const say = (en: string, it: string) => (italian ? it : en);
  const adoptMode = request.adoptMode ?? "review";
  const batched = request.publish === "end" ? new BatchedBookStore(ports.store) : null;
  const store = batched ?? ports.store;
  const listed = await listSynopsisDrafts(store, { language: ports.language, now: ports.now() });
  const wanted = request.candidateIds ? new Set(request.candidateIds) : null;
  const pending = listed.drafts.filter((view) => view.state === "pending" && (wanted ? wanted.has(view.candidate.id) : !isPreviousVersion(view.candidate)));
  const meter: { calls: number; cost: number; unknownCost: boolean; inputTokens: number; outputTokens: number; cachedInputTokens: number } = { calls: 0, cost: 0, unknownCost: false, inputTokens: 0, outputTokens: 0, cachedInputTokens: 0 };
  const drafts: SynopsisResolved[] = [];
  let step: SynopsisResolveStep = "reading";
  let currentId = "";
  const usage = (): SynopsisResolveUsage => ({
    calls: meter.calls,
    ...(meter.unknownCost ? {} : { cost: meter.cost }),
    ...(meter.inputTokens + meter.outputTokens > 0 ? { tokens: meter.inputTokens + meter.outputTokens, inputTokens: meter.inputTokens, outputTokens: meter.outputTokens, cachedInputTokens: meter.cachedInputTokens } : {}),
  });
  const counted: SynopsisResolvePorts["ai"] = async (call) => {
    ports.signal?.throwIfAborted();
    const tagged = ports.jobId ? { ...call, trace: { ...call.trace, runId: ports.jobId, step, origin: "resolve", requestKey: `${ports.jobId}/${currentId}/${step}/${call.label}` } } : call;
    const response = await ports.ai(tagged);
    // A reply that arrives after the stop is not acted on: what was decided before it stays, and nothing more is applied.
    ports.signal?.throwIfAborted();
    meter.calls += 1;
    if (response.costKnown === false && response.cost === undefined) meter.unknownCost = true;
    else meter.cost += response.cost ?? 0;
    meter.inputTokens += response.usage?.inputTokens ?? 0;
    meter.outputTokens += response.usage?.outputTokens ?? 0;
    meter.cachedInputTokens += response.usage?.cachedInputTokens ?? 0;
    return response;
  };
  let index = 0;
  let committed = false;
  try {
  for (const view of pending) {
    ports.signal?.throwIfAborted();
    index += 1;
    const { candidate } = view;
    const id = candidate.id;
    const target = targetOf(view);
    const candidateNow = () => new Date(ports.now().getTime() + index - 1);
    currentId = id;
    step = "reading";
    let failed = false;
    const emit = (status: SynopsisResolveDraftEvent["status"], chosenStep = step, outcome?: SynopsisResolveOutcome): void => {
      const current = usage();
      ports.onDraft?.({ id, target, index, total: pending.length, status, step: chosenStep, ...(outcome ? { outcome } : {}), ...(failed ? { failed: true } : {}), queue: pending.map((item) => ({ id: item.candidate.id, target: targetOf(item) })), result: { adoptMode, drafts: [...drafts], problems: [...listed.problems], usage: { ...current } }, usage: { ...current } });
    };
    emit("started");
    const left = (detail: string, rationale?: string) => drafts.push({ id, target, outcome: "left", detail, ...(rationale ? { rationale } : {}) });
    try {
      if (view.locks.length) {
        left(say(`Using it would contradict a locked decision: ${view.locks.join("; ")}.`, `Usarla contraddirebbe una decisione bloccata: ${view.locks.join("; ")}.`));
        continue;
      }
      if (view.chapter?.frozen) {
        left(say("The chapter is written and frozen: its entry changes only with your approval.", "Il capitolo è scritto e congelato: la sua voce cambia solo con la tua approvazione."));
        continue;
      }
      if (candidate.op === "delete") {
        left(say("It deletes the entry: that is for you to approve.", "Cancella la voce: la approvi tu."));
        continue;
      }
      const scope = candidate.target.kind === "book"
        ? { kind: "book" as const, ref: "book:self", label: "" }
        : { kind: "chapter" as const, ref: `chapter:${candidate.target.number ?? 0}`, label: "", chapter: candidate.target.number };
      step = "comparing";
      emit("step");
      const instructions = await editorialRunInstructions(store, { preset: candidate.target.kind === "book" ? "book-overview" : "chapter-design", scope } as unknown as Parameters<typeof editorialRunInstructions>[1]).catch(() => "");
      const choice = await askDirectorChoice({ ai: counted, language: ports.language }, {
        current: entryText(view.active),
        draft: entryText(candidate),
        seed: `${id}:${candidate.hash ?? ""}`,
        ...(instructions ? { constraints: instructions } : {}),
      });
      if (!choice) {
        left(say("The Director's choice could not be read: nothing was applied.", "La scelta del Direttore non si è potuta leggere: non è stato applicato nulla."));
        continue;
      }
      const rationale = choice.rationale;
      const ports2 = { store, now: candidateNow, language: ports.language };
      if (adoptMode === "preapproved") {
        step = "applying";
        emit("step");
      }
      if (choice.choice === "current") {
        if (adoptMode === "review") {
          left(say("The Director recommends keeping the current entry: it waits for your approval.", "Il Direttore raccomanda di tenere la voce attuale: aspetta la tua approvazione."), rationale);
          continue;
        }
        const result = await chooseSynopsisDraft(ports2, { candidateId: id, action: "keep_current", ...(candidate.hash ? { expectedHash: candidate.hash } : {}), rationale, decidedBy: "director", journalBy: "autopilot" });
        drafts.push(outcomeOf(result, id, target, "kept", rationale, say));
        continue;
      }
      if (choice.choice === "draft" && choice.applicable) {
        if (adoptMode === "review") {
          left(say("The Director recommends using the draft: it waits for your approval.", "Il Direttore raccomanda di usare la bozza: aspetta la tua approvazione."), rationale);
          continue;
        }
        const result = await chooseSynopsisDraft(ports2, { candidateId: id, action: "use", ...(candidate.hash ? { expectedHash: candidate.hash } : {}), rationale, decidedBy: "director", authorDelegated: true, journalBy: "autopilot" });
        drafts.push(outcomeOf(result, id, target, "used", rationale, say));
        continue;
      }
      // Neither as it is: the author's, or, with the Brainstormer, a version made from both.
      if (request.by !== "director-brainstormer") {
        left(choice.choice === "draft"
          ? say("The Director prefers the draft but says it needs work first: it is left to you.", "Il Direttore preferisce la bozza ma dice che va prima lavorata: la lascia a te.")
          : say("The Director asks you to choose.", "Il Direttore chiede a te di scegliere."), rationale);
        continue;
      }
      step = "merging";
      emit("step");
      const merged = await mergeVersions({ store, ai: counted, now: candidateNow, language: ports.language, ...(ports.signal ? { signal: ports.signal } : {}) }, {
        unit: synopsisDraftUnit(candidate),
        a: { kind: "current" },
        b: { kind: "candidate", id },
        mode: "creative",
        brainstormer: true,
        apply: adoptMode === "preapproved" ? "delegate" : "never",
        by: "director",
        idempotencyKey: `resolve:${id}:${candidate.hash ?? ""}`,
      });
      const why = merged.record.delegation?.reason ?? merged.problems[0];
      if (merged.record.delegation?.applied) {
        drafts.push({ id, target, outcome: "merged", detail: say("The Director and the Brainstormer made a version from both, and the Director adopted it with your preapproval.", "Il Direttore e il Brainstormer hanno fatto una versione da entrambe, e il Direttore l'ha adottata con la tua preapprovazione."), rationale });
      } else if (adoptMode === "review" && merged.candidate?.valid) {
        left(say("The Director and the Brainstormer made a version from both: it waits for your approval.", "Il Direttore e il Brainstormer hanno fatto una versione da entrambe: aspetta la tua approvazione."), rationale);
      } else {
        left(say(`The Director and the Brainstormer made a version from both, but it was not adopted${why ? ` (${why})` : ""}: it waits for you.`, `Il Direttore e il Brainstormer hanno fatto una versione da entrambe, ma non è stata adottata${why ? ` (${why})` : ""}: ti aspetta.`), rationale);
      }
    } catch (error) {
      if (ports.signal?.aborted) throw error;
      failed = true;
      left(say(`Not resolved: ${error instanceof Error ? error.message : String(error)}`, `Non risolta: ${error instanceof Error ? error.message : String(error)}`));
    } finally {
      const outcome = [...drafts].reverse().find((entry) => entry.id === id)?.outcome;
      emit("done", step, outcome);
    }
  }
  } finally {
    // A cancelled bulk job still keeps every completed choice in the book. There is one commit;
    // the host then gets one publication attempt and can retry it without losing any decision.
    committed = (await batched?.flush("Synopsis: resolve the Director's proposals")) ?? drafts.some((draft) => draft.outcome !== "left");
  }
  return { adoptMode, committed, drafts, problems: listed.problems, usage: usage() };
}

function outcomeOf(result: SynopsisDraftChoiceResult, id: string, target: string, done: "used" | "kept", rationale: string, say: (en: string, it: string) => string): SynopsisResolved {
  if (result.status === "refused") return { id, target, outcome: "left", detail: say(`Not applied: ${result.refusal.message}`, `Non applicato: ${result.refusal.message}`), rationale };
  if (done === "kept") return { id, target, outcome: "kept", detail: say("The Director kept the current entry.", "Il Direttore ha tenuto la voce attuale."), rationale };
  return { id, target, outcome: "used", detail: say("The Director chose the draft and it is now the entry.", "Il Direttore ha scelto la bozza ed è ora la voce."), rationale };
}
