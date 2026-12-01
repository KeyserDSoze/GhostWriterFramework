import {
  AI_CAPABILITIES,
  DESIGN_DEFAULT_ROUNDS,
  designFlow,
  designText,
  estimateFindingsResolve,
  estimateModelOf,
  pickAiRuntimeConfig,
  type AutopilotState,
  type DesignReviewEstimate,
  type OutlineChapterEntry,
  type StartOptions,
  type WildcardsPolicy,
} from "narrarium-engine";
import { MAX_MONEY_CAP, typedNumber } from "@/autopilot/reviewPolicy";
import type { FindingView } from "@/outline/designReviewModel";
import type { AppSettings } from "@/types/settings";

/**
 * Findings of the design resolved together in the Studio (#134, Phase 2): which ones can be, what a start asks (`StartOptions.resolve`, with the target, the rounds, the room
 * of the wildcards and the money cap the author confirms), and what it costs before it runs (the engine's `estimateFindingsResolve`, priced with the models this browser
 * routes the roles to). The rules are the engine's.
 */

/** The personal server from which findings are resolved together (`autopilot-design-findings-resolve`). */
export const FINDINGS_RESOLVE_SERVER_VERSION = "0.1.36";

/** The reviews of the design a resolve may have at most: two at least, for the first review asks the rewrite and the second judges it. */
export const RESOLVE_ROUNDS = [2, 3, 4, 5];

/** What the author confirms: the vote to reach (empty: the design's own), the reviews at most, the room of the wildcards, the money cap of the book (empty: none). */
export interface ResolveSettings {
  target: string;
  rounds: number;
  room: boolean;
  money: string;
  forceFinalDecision?: boolean;
}

/** Whether a finding can be resolved together with others: the autopilot may rewrite something of it, and it is not being fixed or fixed. */
export function resolvable(view: FindingView): boolean {
  return view.canFix;
}

/** The settings as the book has them: the design's rounds (within `RESOLVE_ROUNDS`), the room as the review policy says it, the book's money cap. */
export function resolveDefaults(state: Pick<AutopilotState, "design" | "options"> | null | undefined): ResolveSettings {
  const rounds = state?.design?.review?.maxRounds ?? DESIGN_DEFAULT_ROUNDS;
  const cap = state?.options.budgetLimit ?? 0;
  return {
    target: "",
    rounds: Math.min(RESOLVE_ROUNDS[RESOLVE_ROUNDS.length - 1], Math.max(RESOLVE_ROUNDS[0], rounds)),
    room: state?.options.review?.wildcards?.design === true,
    money: cap > 0 ? String(cap) : "",
    ...(state?.design?.review?.forceFinalDecision ? { forceFinalDecision: true } : {}),
  };
}

/** The money cap as typed: a number from 0 to `MAX_MONEY_CAP` (0 or empty: no cap), or why it is not one. */
export function readResolveMoney(text: string): { value: number; problem: "number" | "range" | null } {
  const value = typedNumber(text);
  if (value === null) return { value: 0, problem: null };
  if (!Number.isFinite(value)) return { value: 0, problem: "number" };
  if (value < 0 || value > MAX_MONEY_CAP) return { value: 0, problem: "range" };
  return { value, problem: null };
}

/** The start that resolves these findings: the target only when the author chose one, the rounds always, the money cap, and the room when its switch changes the policy. */
export function resolveStartOf(findings: readonly FindingView[], settings: ResolveSettings, room: WildcardsPolicy | null | undefined): StartOptions {
  const target = typedNumber(settings.target);
  return {
    resolve: { findings: findings.map((view) => view.finding.id), review: { ...(target !== null && Number.isFinite(target) ? { targetScore: target } : {}), maxRounds: settings.rounds, ...(settings.forceFinalDecision ? { forceFinalDecision: true } : {}) } },
    options: { budgetLimit: readResolveMoney(settings.money).value, ...(room !== undefined ? { review: { wildcards: room } } : {}) },
  };
}

/**
 * The chapters the findings revise that the autopilot writes again: those they require (else those they are about) that are not the author's (an entry the autopilot wrote
 * and nobody touched since is its own, as the engine says); `0` for the whole book.
 */
export function resolveChapters(findings: readonly FindingView[], entries: readonly OutlineChapterEntry[]): number[] {
  const authors = new Set(entries.filter((entry) => !entry.intact).map((entry) => entry.number));
  const chapters = new Set<number>();
  for (const { finding } of findings) {
    const named = finding.requires.length ? finding.requires : finding.chapters;
    if (!named.length) chapters.add(0);
    for (const number of named) if (!authors.has(number)) chapters.add(number);
  }
  return [...chapters].sort((left, right) => left - right);
}

const entryChars = (entry: OutlineChapterEntry) => entry.title.length + entry.body.length + designText(entry.design, 12_000).length;

function modelOf(settings: AppSettings, capability: string) {
  try {
    return estimateModelOf(pickAiRuntimeConfig(settings), capability);
  } catch {
    return null;
  }
}

/** What resolving these findings costs: the design's workflow (the analysis always), the readers of the book's options and the rounds the author confirms. */
export function resolveEstimate(settings: AppSettings, state: Pick<AutopilotState, "design" | "options"> | null | undefined, entries: readonly OutlineChapterEntry[], findings: readonly FindingView[], rounds: number): DesignReviewEstimate {
  const flow = designFlow(state?.design);
  return estimateFindingsResolve({
    chapters: entries.map((entry) => ({ number: entry.number, chars: entryChars(entry) })),
    revise: resolveChapters(findings, entries),
    maxRounds: rounds,
    rubric: flow.rubric,
    chapterReview: flow.chapterReview,
    // The findings being fixed are analysed again whatever the workflow says: the analysis is what says they are fixed.
    coherence: true,
    readers: state?.options.readersOnPlan ? state.options.maxReaders : 0,
    readerRounds: state?.design?.review?.readerRounds ?? 1,
    judge: modelOf(settings, AI_CAPABILITIES.director),
    writer: modelOf(settings, AI_CAPABILITIES.writer),
    specialist: modelOf(settings, AI_CAPABILITIES.specialist),
    reader: modelOf(settings, AI_CAPABILITIES.reader),
    ...(settings.costCurrency ? { currency: settings.costCurrency } : {}),
  });
}
