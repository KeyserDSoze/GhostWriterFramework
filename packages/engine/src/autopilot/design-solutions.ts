import { asArray, asRecord } from "../util/json.js";
import { isItalian } from "../util/text.js";
import { shortHash } from "./design-flow.js";
import {
  ANALYSIS_SOLUTION,
  FINDING_SOLUTION_CHARACTERS,
  FINDING_SOLUTIONS_KEPT,
  FINDING_SOLUTIONS_PER_CALL,
  type CoherenceFinding,
  type FindingSolution,
  type FindingSolving,
} from "./design-review-types.js";
import type { AutopilotDesign, AutopilotState, DesignSolving } from "./types.js";

/**
 * The solutions of the findings of the analysis of a design (#134): every finding has one (the analysis' own `proposal`, or one the Brainstormer wrote with the director's
 * taste), the author asks for another and chooses the one that stands, or writes her own; the one that stands is what a revision reads (`findingNote`). What the state keeps
 * of them (`CoherenceFinding.solving`, `AutopilotDesign.solving`) is read here, where it is used, so that the reader of the state that every page carries does not carry it.
 * Pure.
 */

const FINDING_ID = /^[ac]-[0-9a-f]{8}$/;
const SOLUTION_ID = /^s-[0-9a-f]{8}$/;
const ACTIVE = new Set<CoherenceFinding["status"]>(["open", "fixing", "mine"]);

const moment = (value: unknown): string | undefined => (typeof value === "string" && Number.isFinite(Date.parse(value)) ? value : undefined);
const chapterList = (value: unknown): number[] => [...new Set(asArray(value).filter((number): number is number => typeof number === "number" && Number.isInteger(number) && number >= 1 && number <= 1_000_000))].sort((left, right) => left - right);

/** What a finding keeps of its solutions, read: the ones that are whole (the last `FINDING_SOLUTIONS_KEPT`), the one chosen if it is one of them, the run that applied one. */
export function readFindingSolving(value: unknown): FindingSolving | undefined {
  const source = asRecord(value);
  const solutions: FindingSolution[] = [];
  for (const raw of asArray(source.solutions)) {
    const item = asRecord(raw);
    const text = typeof item.text === "string" ? item.text.trim().slice(0, FINDING_SOLUTION_CHARACTERS) : "";
    const at = moment(item.at);
    if (typeof item.id !== "string" || !SOLUTION_ID.test(item.id) || !text || !at || (item.by !== "ai" && item.by !== "author") || solutions.some((entry) => entry.id === item.id)) continue;
    solutions.push({ id: item.id, text, chapters: chapterList(item.chapters), by: item.by, at });
  }
  const kept = solutions.slice(-FINDING_SOLUTIONS_KEPT);
  const chosen = typeof source.chosen === "string" && (source.chosen === ANALYSIS_SOLUTION || kept.some((entry) => entry.id === source.chosen)) ? source.chosen : undefined;
  const applied = asRecord(source.applied);
  const appliedRun = moment(applied.run);
  const appliedAt = moment(applied.at);
  const appliedSolution = typeof applied.solution === "string" && applied.solution.trim() ? applied.solution.trim().slice(0, 40) : undefined;
  if (!kept.length && !chosen && !(appliedRun && appliedAt)) return undefined;
  return { solutions: kept, ...(chosen ? { chosen } : {}), ...(appliedRun && appliedAt ? { applied: { run: appliedRun, at: appliedAt, ...(appliedSolution ? { solution: appliedSolution } : {}) } } : {}) };
}

/** A solution as a page shows it: the analysis' own `proposal` is one too (`by: "analysis"`, the chapters the finding revises), the first. */
export interface SolutionView extends Omit<FindingSolution, "by"> {
  by: FindingSolution["by"] | "analysis";
}

/** Every solution of a finding, oldest first: the analysis' own proposal, then the ones proposed or written since. */
export function solutionsOf(finding: Pick<CoherenceFinding, "proposal" | "requires" | "solving">): SolutionView[] {
  const kept = readFindingSolving(finding.solving)?.solutions ?? [];
  return [...(finding.proposal ? [{ id: ANALYSIS_SOLUTION, text: finding.proposal, chapters: [...finding.requires], by: "analysis" as const, at: "" }] : []), ...kept];
}

/** The solution that stands for a finding: the one the author chose, else the newest; `undefined` when it has none. */
export function standingSolution(finding: Pick<CoherenceFinding, "proposal" | "requires" | "solving">): SolutionView | undefined {
  const all = solutionsOf(finding);
  const chosen = readFindingSolving(finding.solving)?.chosen;
  return all.find((entry) => entry.id === chosen) ?? all[all.length - 1];
}

/** The findings that still matter (open, to fix, the author's) and have no solution yet: the ones a first solution is asked for, in the order of the list. */
export function findingsWithoutSolution(design: Pick<AutopilotDesign, "coherence"> | undefined): CoherenceFinding[] {
  return (design?.coherence?.findings ?? []).filter((finding) => ACTIVE.has(finding.status) && !solutionsOf(finding).length);
}

/** The id of a new solution of a finding: the same for the same words at the same moment. */
export function solutionId(findingId: string, text: string, at: string): string {
  return `s-${shortHash(`${findingId}|${at}|${text}`)}`;
}

const same = (left: string, right: string) => left.replace(/\s+/g, " ").trim().toLowerCase() === right.replace(/\s+/g, " ").trim().toLowerCase();

/** Whether a text says again a solution the finding has. */
export function repeatsSolution(finding: Pick<CoherenceFinding, "proposal" | "requires" | "solving">, text: string): boolean {
  return solutionsOf(finding).some((entry) => same(entry.text, text));
}

/** The finding with one more solution, the newest; the oldest that is not the one chosen goes when there are more than `FINDING_SOLUTIONS_KEPT`. */
export function withSolution(finding: CoherenceFinding, solution: FindingSolution, choose = false): CoherenceFinding {
  const solving = readFindingSolving(finding.solving) ?? { solutions: [] };
  let solutions = [...solving.solutions, solution];
  while (solutions.length > FINDING_SOLUTIONS_KEPT) {
    const drop = solutions.findIndex((entry) => entry.id !== solving.chosen);
    solutions = solutions.filter((_, index) => index !== drop);
  }
  const chosen = choose ? solution.id : solving.chosen;
  return { ...finding, solving: { ...solving, solutions, ...(chosen ? { chosen } : {}) } };
}

// ─── A run of solutions (`StartOptions.solutions`) ──────────────────────────

/** What a start asks: another solution for each of these findings (their ids, at most 80, each once). Throws for anything else. */
export function readSolutionsStart(value: unknown): { findings: string[] } {
  const record = value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  if (!record || Object.keys(record).some((key) => key !== "findings")) throw new Error("solutions must be { findings: [the ids of the findings] }.");
  const findings = record.findings;
  if (!Array.isArray(findings) || !findings.length || findings.length > 80 || findings.some((id) => typeof id !== "string" || !FINDING_ID.test(id))) {
    throw new Error("solutions.findings must be a list of the ids of findings of the design (at most 80).");
  }
  return { findings: [...new Set(findings as string[])] };
}

/**
 * What a start asks to resolve together: these findings (their ids, at most 80, each once), and the target and the rounds of the design run when it changes them (`review`:
 * `targetScore`, `maxRounds`, whose values the design's own rule checks when the run begins). Throws for anything else.
 */
export function readResolveStart(value: unknown): { findings: string[]; review?: { targetScore?: number | null; maxRounds?: number | null; forceFinalDecision?: boolean | null } } {
  const record = value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  if (!record || Object.keys(record).some((key) => key !== "findings" && key !== "review")) throw new Error("resolve must be { findings: [the ids of the findings], review? }.");
  const findings = record.findings;
  if (!Array.isArray(findings) || !findings.length || findings.length > 80 || findings.some((id) => typeof id !== "string" || !FINDING_ID.test(id))) {
    throw new Error("resolve.findings must be a list of the ids of findings of the design (at most 80).");
  }
  const review = record.review;
  if (review !== undefined && (!review || typeof review !== "object" || Array.isArray(review) || Object.keys(review).some((key) => key !== "targetScore" && key !== "maxRounds" && key !== "forceFinalDecision"))) {
    throw new Error("resolve.review takes targetScore, maxRounds and forceFinalDecision.");
  }
  return { findings: [...new Set(findings as string[])], ...(review ? { review: review as { targetScore?: number | null; maxRounds?: number | null; forceFinalDecision?: boolean | null } } : {}) };
}

/**
 * The findings after the author asked to resolve them together (`StartOptions.resolve`): each is to be fixed (`fixing`, decided by her), with the solution that stands for
 * it and the run that applies it (`solving.applied`). The others are as they were.
 */
export function resolvingFindings(findings: readonly CoherenceFinding[], ids: readonly string[], run: string, at: string): CoherenceFinding[] {
  return findings.map((finding) => {
    if (!ids.includes(finding.id)) return finding;
    const { decision: _decision, ...rest } = finding;
    const solving = readFindingSolving(finding.solving) ?? { solutions: [] };
    const standing = standingSolution(finding);
    return { ...rest, status: "fixing", decision: { by: "author", at }, solving: { ...solving, applied: { run, at, ...(standing ? { solution: standing.id } : {}) } } };
  });
}

/** A run of solutions as the state file says it; `undefined` for anything that is not one. */
export function readDesignSolving(value: unknown): DesignSolving | undefined {
  const source = asRecord(value);
  const startedAt = moment(source.startedAt);
  const ids = (list: unknown) => [...new Set(asArray(list).filter((id): id is string => typeof id === "string" && FINDING_ID.test(id)))];
  const findings = ids(source.findings);
  if (!startedAt || !findings.length) return undefined;
  return { findings, done: ids(source.done).filter((id) => findings.includes(id)), startedAt };
}

/** The findings the run of solutions does next, a few at a time: the ones asked that are not done and that the analysis still has (and are not fixed). */
export function nextSolvingBatch(state: Pick<AutopilotState, "design">): string[] {
  const solving = readDesignSolving(state.design?.solving);
  if (!solving) return [];
  const live = new Set((state.design?.coherence?.findings ?? []).filter((finding) => finding.status !== "fixed").map((finding) => finding.id));
  return solving.findings.filter((id) => !solving.done.includes(id) && live.has(id)).slice(0, FINDING_SOLUTIONS_PER_CALL);
}

/** What the run says when the solutions asked are ready. */
export function solutionsReadyMessage(solving: DesignSolving | undefined, language: string): string {
  const count = solving?.findings.length ?? 0;
  return isItalian(language)
    ? `${count === 1 ? "Una nuova soluzione ti aspetta" : `Nuove soluzioni per ${count} problemi ti aspettano`} nello Studio: scegli quella che vale per ogni problema.`
    : `${count === 1 ? "A new solution waits" : `New solutions for ${count} problems wait`} for you in the Studio: choose the one that stands for each problem.`;
}
