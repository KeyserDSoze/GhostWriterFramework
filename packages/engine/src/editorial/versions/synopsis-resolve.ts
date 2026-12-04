import type { AiRequest, AiResponse } from "../../ai/types.js";
import type { BookStore } from "../../book/store.js";
import { isItalian } from "../../util/text.js";
import { askDirectorChoice } from "../finalize.js";
import { editorialRunInstructions } from "../instructions/operations.js";
import { chooseSynopsisDraft, listSynopsisDrafts, synopsisDraftUnit, type SynopsisDraftChoiceResult, type SynopsisDraftView } from "./synopsis-choice.js";
import { mergeVersions } from "./merge.js";
import { isPreviousVersion } from "./synopsis.js";

/**
 * «Resolve the proposals»: what the author asks of the Director — or of the Director and the Brainstormer — for the drafts of the Synopsis that wait for a choice,
 * so that they think about it. For each draft still to choose:
 *
 * - `director`: the Director compares the entry and the draft, blind, and chooses (a real call); the choice is applied with the same checks as the author's own
 *   (the draft as it was read, stale, set aside, locked decisions, a frozen written chapter, a deletion), and the book records that the Director decided it;
 * - `director-brainstormer`: the same choice, and when the Director says that neither version is right as it is (it asks the author, or prefers the draft but says it
 *   needs work first), the Director and the Brainstormer make a new version from both (a creative merge: the Director instructs, the Brainstormer adds ideas, the
 *   Director validates), which the Director adopts only when it is valid, fresh and unlocked.
 *
 * The versions a use replaced (origin `previous`, see `isPreviousVersion`) are not proposals: the Director never resolves them on its own (they are decided only when named in `candidateIds`).
 * Nothing is applied that the author's own choice would have refused: a locked decision, a frozen chapter and a deletion stay for the author, and are said.
 * Every outcome is one entry of the result, in the order of the drafts, and a draft that fails does not stop the next.
 */

export type SynopsisResolveBy = "director" | "director-brainstormer";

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
  /** Only these drafts (`cand-…`); none: every proposal still to choose (never a version a use replaced: those are resolved only when named here). */
  candidateIds?: readonly string[];
}

export interface SynopsisResolvePorts {
  store: BookStore;
  ai: (request: Omit<AiRequest, "signal">) => Promise<AiResponse>;
  now: () => Date;
  language: string;
  signal?: AbortSignal;
  /** Told as each draft begins and ends, for a host that shows it. */
  onDraft?: (event: { id: string; index: number; total: number; status: "started" | "done" }) => void;
}

/** What the host did with the choices the Director made (set by the autopilot session, which knows how the book is published): present only when it tried to publish. */
export interface SynopsisResolvePublication {
  published: boolean;
  /** Why it could not be published, in the host's own words. */
  error?: string;
}

export interface SynopsisResolveResult {
  drafts: SynopsisResolved[];
  /** Whether the choices were published to where the book is kept; absent when nothing was decided or the book is not published. */
  publication?: SynopsisResolvePublication;
  /** What could not be read in the Synopsis' drafts (said, never silent). */
  problems: string[];
  /** The calls made and what they cost (`cost` is absent when a call's price is unknown). */
  usage: { calls: number; cost?: number };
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
  const listed = await listSynopsisDrafts(ports.store, { language: ports.language, now: ports.now() });
  const wanted = request.candidateIds ? new Set(request.candidateIds) : null;
  const pending = listed.drafts.filter((view) => view.state === "pending" && (wanted ? wanted.has(view.candidate.id) : !isPreviousVersion(view.candidate)));
  const usage: { calls: number; cost: number; unknown: boolean } = { calls: 0, cost: 0, unknown: false };
  const counted: SynopsisResolvePorts["ai"] = async (call) => {
    ports.signal?.throwIfAborted();
    const response = await ports.ai(call);
    // A reply that arrives after the stop is not acted on: what was decided before it stays, and nothing more is applied.
    ports.signal?.throwIfAborted();
    usage.calls += 1;
    if (response.costKnown === false && response.cost === undefined) usage.unknown = true;
    else usage.cost += response.cost ?? 0;
    return response;
  };
  const drafts: SynopsisResolved[] = [];
  let index = 0;
  for (const view of pending) {
    ports.signal?.throwIfAborted();
    index += 1;
    const { candidate } = view;
    const id = candidate.id;
    const target = targetOf(view);
    ports.onDraft?.({ id, index, total: pending.length, status: "started" });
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
      const instructions = await editorialRunInstructions(ports.store, { preset: candidate.target.kind === "book" ? "book-overview" : "chapter-design", scope } as unknown as Parameters<typeof editorialRunInstructions>[1]).catch(() => "");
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
      const ports2 = { store: ports.store, now: ports.now, language: ports.language };
      if (choice.choice === "current") {
        const result = await chooseSynopsisDraft(ports2, { candidateId: id, action: "keep_current", ...(candidate.hash ? { expectedHash: candidate.hash } : {}), rationale, decidedBy: "director", journalBy: "autopilot" });
        drafts.push(outcomeOf(result, id, target, "kept", rationale, say));
        continue;
      }
      if (choice.choice === "draft" && choice.applicable) {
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
      const merged = await mergeVersions({ store: ports.store, ai: counted, now: ports.now, language: ports.language, ...(ports.signal ? { signal: ports.signal } : {}) }, {
        unit: synopsisDraftUnit(candidate),
        a: { kind: "current" },
        b: { kind: "candidate", id },
        mode: "creative",
        brainstormer: true,
        apply: "delegate",
        by: "director",
        idempotencyKey: `resolve:${id}:${candidate.hash ?? ""}`,
      });
      const why = merged.record.delegation?.reason ?? merged.problems[0];
      if (merged.record.delegation?.applied) {
        drafts.push({ id, target, outcome: "merged", detail: say("The Director and the Brainstormer made a version from both, and the Director adopted it.", "Il Direttore e il Brainstormer hanno fatto una versione da entrambe, e il Direttore l'ha adottata."), rationale });
      } else {
        left(say(`The Director and the Brainstormer made a version from both, but it was not adopted${why ? ` (${why})` : ""}: it waits for you.`, `Il Direttore e il Brainstormer hanno fatto una versione da entrambe, ma non è stata adottata${why ? ` (${why})` : ""}: ti aspetta.`), rationale);
      }
    } catch (error) {
      if (ports.signal?.aborted) throw error;
      left(say(`Not resolved: ${error instanceof Error ? error.message : String(error)}`, `Non risolta: ${error instanceof Error ? error.message : String(error)}`));
    } finally {
      ports.onDraft?.({ id, index, total: pending.length, status: "done" });
    }
  }
  return { drafts, problems: listed.problems, usage: { calls: usage.calls, ...(usage.unknown ? {} : { cost: usage.cost }) } };
}

function outcomeOf(result: SynopsisDraftChoiceResult, id: string, target: string, done: "used" | "kept", rationale: string, say: (en: string, it: string) => string): SynopsisResolved {
  if (result.status === "refused") return { id, target, outcome: "left", detail: say(`Not applied: ${result.refusal.message}`, `Non applicato: ${result.refusal.message}`), rationale };
  if (done === "kept") return { id, target, outcome: "kept", detail: say("The Director kept the current entry.", "Il Direttore ha tenuto la voce attuale."), rationale };
  return { id, target, outcome: "used", detail: say("The Director chose the draft and it is now the entry.", "Il Direttore ha scelto la bozza ed è ora la voce."), rationale };
}
