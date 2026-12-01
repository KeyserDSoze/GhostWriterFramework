import { describe, expect, it } from "vitest";
import { createAutopilotState, type OutlineChapterEntry } from "narrarium-engine";
import { findingsViewOf, type FindingView } from "@/outline/designReviewModel";
import { RESOLVE_ROUNDS, readResolveMoney, resolvable, resolveChapters, resolveDefaults, resolveEstimate, resolveStartOf } from "@/outline/findingsResolveModel";
import type { AppSettings } from "@/types/settings";
import { AT, finding, stateOf } from "./helpers/designReviewFixtures";

// #134, Phase 2: what the Studio asks when the author resolves problems together, and what it estimates before the run. Pure.

const entries = (origins: ReadonlyArray<"author" | "autopilot">): OutlineChapterEntry[] => origins.map((origin, index) => ({ number: index + 1, path: `outline/chapters/00${index + 1}.md`, title: `Title ${index + 1}`, body: "What happens.", origin, intact: origin === "autopilot", contentDigest: `d${index}`, frontmatter: {} }));
const viewsOf = (findings: ReturnType<typeof finding>[]): FindingView[] => {
  const view = findingsViewOf(stateOf({ coherence: { sig: "abc12345", round: 1, at: AT, summary: "", findings } }))!;
  return [...view.open, ...view.mine, ...view.fixing, ...view.dismissed, ...view.fixed];
};

describe("the start that resolves problems together", () => {
  it("defaults to the design's rounds within two and five, the room as the policy says it, and the book's money cap", () => {
    expect(RESOLVE_ROUNDS).toEqual([2, 3, 4, 5]);
    expect(resolveDefaults(null)).toEqual({ target: "", rounds: 3, room: false, money: "" });
    const state = stateOf({ review: { maxRounds: 1, forceFinalDecision: true } }, (value) => {
      value.options.budgetLimit = 4.5;
      value.options.review = { wildcards: { design: true } };
    });
    expect(resolveDefaults(state)).toEqual({ target: "", rounds: 2, room: true, money: "4.5", forceFinalDecision: true });
    expect(resolveDefaults(stateOf({ review: { maxRounds: 9 } })).rounds).toBe(5);
  });

  it("reads the money cap as a person types it, and says when it is not one", () => {
    expect(readResolveMoney("")).toEqual({ value: 0, problem: null });
    expect(readResolveMoney("2,5")).toEqual({ value: 2.5, problem: null });
    expect(readResolveMoney("abc").problem).toBe("number");
    expect(readResolveMoney("-1").problem).toBe("range");
  });

  it("asks the target only when the author chose one, the rounds always, and the room only when its switch changes the policy", () => {
    const views = viewsOf([finding({ id: "a-00000001", text: "One." }), finding({ id: "a-00000002", text: "Two." })]);
    expect(resolveStartOf(views, { target: "", rounds: 3, room: false, money: "" }, undefined)).toEqual({ resolve: { findings: ["a-00000001", "a-00000002"], review: { maxRounds: 3 } }, options: { budgetLimit: 0 } });
    expect(resolveStartOf(views.slice(0, 1), { target: "9", rounds: 5, room: true, money: "10", forceFinalDecision: true }, { design: true })).toEqual({ resolve: { findings: ["a-00000001"], review: { targetScore: 9, maxRounds: 5, forceFinalDecision: true } }, options: { budgetLimit: 10, review: { wildcards: { design: true } } } });
    expect(resolveStartOf(views.slice(0, 1), { target: "", rounds: 2, room: false, money: "" }, null).options).toEqual({ budgetLimit: 0, review: { wildcards: null } });
  });

  it("can be asked only of problems the autopilot can fix", () => {
    const views = viewsOf([
      finding({ id: "a-00000001", text: "Open." }),
      finding({ id: "a-00000002", text: "Hers.", owner: "author" }),
      finding({ id: "a-00000003", text: "Fixing.", status: "fixing" }),
      finding({ id: "a-00000004", text: "Mine.", status: "mine" }),
    ]);
    expect(views.filter(resolvable).map((view) => view.finding.id)).toEqual(["a-00000001", "a-00000004"]);
  });
});

describe("what resolving problems together costs", () => {
  it("counts the chapters they revise that are not the author's, or the whole book for a problem of no chapter", () => {
    const book = entries(["author", "autopilot", "autopilot", "autopilot"]);
    expect(resolveChapters(viewsOf([finding({ id: "a-00000001", text: "One.", chapters: [1, 2], requires: [1, 3] })]), book)).toEqual([3]);
    expect(resolveChapters(viewsOf([finding({ id: "a-00000001", text: "One.", chapters: [4], requires: [] })]), book)).toEqual([4]);
    expect(resolveChapters(viewsOf([finding({ id: "a-00000001", text: "Whole.", chapters: [], requires: [] })]), book)).toEqual([0]);
  });

  it("estimates the run with the design's workflow (the analysis always) and rounds, and the readers of the book when they read the design", () => {
    const book = entries(["autopilot", "autopilot", "autopilot", "autopilot", "autopilot", "autopilot", "autopilot"]);
    const views = viewsOf([finding({ id: "a-00000001", text: "One.", chapters: [2], requires: [2] })]);
    const settings = {} as AppSettings;
    const plain = createAutopilotState(new Date(AT), { idea: "An idea." });
    plain.design = { startedAt: AT, chapters: 7, rounds: [], endedAt: AT, outcome: "target", workflow: { rubric: false, chapterReview: false, coherence: false } };
    plain.options.readersOnPlan = false;
    const estimate = resolveEstimate(settings, plain, book, views, 3);
    // Least: two reviews, one rewrite, the analysis after it. Most: three reviews, two rewrites, an analysis at the start and after each rewrite, with their solutions.
    expect(estimate.calls).toEqual({ min: 4, max: 11 });
    expect(estimate.cost, "no models here: no price").toBeNull();
    expect(resolveEstimate(settings, plain, book, views, 5).calls.max).toBeGreaterThan(estimate.calls.max);
    const reviewed = structuredClone(plain);
    reviewed.design!.workflow = { rubric: true, chapterReview: true, coherence: true };
    expect(resolveEstimate(settings, reviewed, book, views, 3).calls.min).toBeGreaterThan(estimate.calls.min);
    const read = structuredClone(plain);
    read.options.readersOnPlan = true;
    read.design!.review = { readerRounds: 2 };
    expect(resolveEstimate(settings, read, book, views, 3).calls.max).toBe(11 + read.options.maxReaders);
  });
});
