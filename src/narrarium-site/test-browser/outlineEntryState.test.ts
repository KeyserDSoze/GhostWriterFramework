import { describe, expect, it } from "vitest";
import type { UnitConsolidationState } from "narrarium-engine";
import { ENTRY_CHIPS, entryAction, entryChip, excerptOf, matchesState, outlineCounts, phaseWord } from "@/outline/entryState";
import { nextStepOf } from "@/components/outline/OutlineOverview";

const state = (phase: UnitConsolidationState["phase"], flags: Partial<UnitConsolidationState["flags"]> = {}): UnitConsolidationState => ({
  level: "design", ref: "chapter:1", phase,
  flags: { modified: false, reopened: false, proposal: false, stale: [], upstreamReopened: [], ...flags },
} as UnitConsolidationState);
const entry = { unreadable: false };

describe("the one state of a row", () => {
  it("takes the first state that applies, in the order of what the author must look at first", () => {
    expect(ENTRY_CHIPS).toEqual(["unreadable", "unsaved", "decide", "modified", "reopened", "approved", "empty", "notApproved"]);
    // Everything at once: a file that cannot be read says so before all.
    expect(entryChip({ entry: { unreadable: true }, dirty: true, state: state("consolidated", { modified: true, proposal: true }) })).toBe("unreadable");
    expect(entryChip({ entry, dirty: true, state: state("consolidated", { modified: true, proposal: true }) }), "what the author did not save comes first").toBe("unsaved");
    expect(entryChip({ entry, dirty: false, state: state("decision", { proposal: true, modified: true }) }), "a draft to decide before a change since approved").toBe("decide");
    expect(entryChip({ entry, dirty: false, state: state("consolidated", { modified: true }) })).toBe("modified");
    expect(entryChip({ entry, dirty: false, state: state("reopened", { reopened: true }) })).toBe("reopened");
    expect(entryChip({ entry, dirty: false, state: state("consolidated") })).toBe("approved");
    expect(entryChip({ entry, dirty: false, state: state("todo") })).toBe("empty");
    expect(entryChip({ entry, dirty: false, state: state("working") })).toBe("notApproved");
    expect(entryChip({ entry, dirty: false, state: undefined }), "before the records are read").toBe("notApproved");
  });

  it("offers ONE action for each state, never a button that waits", () => {
    expect(entryAction("unsaved", state("working"))).toBe("save");
    expect(entryAction("decide", state("decision"))).toBe("decide");
    expect(entryAction("modified", state("consolidated", { modified: true }))).toBe("approveAgain");
    expect(entryAction("reopened", state("reopened"))).toBe("approveAgain");
    expect(entryAction("approved", state("consolidated"))).toBe("reopen");
    expect(entryAction("notApproved", state("working"))).toBe("approve");
    expect(entryAction("empty", state("todo"))).toBe("write");
    expect(entryAction("notApproved", undefined)).toBe("write");
  });

  it("names a phase with the words of the row, the Studio's: approved, reopened, draft to decide, empty, not approved yet", () => {
    expect(["consolidated", "reopened", "decision", "todo", "working", "review"].map((phase) => phaseWord(phase as UnitConsolidationState["phase"]))).toEqual(["approved", "reopened", "decide", "empty", "notApproved", "notApproved"]);
  });
});

describe("the counts of the overview", () => {
  it("counts the entries of each state of the filter, with approved meaning approved as it is now", () => {
    const states = new Map<number, UnitConsolidationState>([
      [1, state("consolidated")], [2, state("consolidated", { modified: true })], [3, state("reopened", { reopened: true })],
      [4, state("decision", { proposal: true })], [5, state("todo")], [6, state("working")],
    ]);
    const counts = outlineCounts([1, 2, 3, 4, 5, 6], states, new Set([6]));
    expect(counts.total).toBe(6);
    expect(counts.unsaved).toBe(1);
    expect(counts.byFilter).toEqual({ all: 6, toApprove: 4, decision: 1, consolidated: 1, modified: 1, reopened: 1, todo: 1 });
    expect(matchesState(undefined, "all")).toBe(true);
    expect(matchesState(undefined, "toApprove")).toBe(false);
  });

  it("cuts an excerpt at a word and says nothing for an empty entry", () => {
    expect(excerptOf("  ")).toBe("");
    expect(excerptOf("One\n\ntwo   three")).toBe("One two three");
    const long = excerptOf("word ".repeat(100), 40);
    expect(long.endsWith("…")).toBe(true);
    expect(long.length).toBeLessThanOrEqual(41);
    expect(long).not.toMatch(/wor…$/);
  });
});

describe("the next step of the overview", () => {
  const base = { running: false, described: true, counts: outlineCounts([1, 2], new Map(), new Set()), firstDraft: null, ready: 0, liveHref: "/live", describeHref: "/describe", draftHref: "/draft", decideHref: (number: number) => `/decide/${number}`, scriptingHref: "/scripting" };
  const counts = (byFilter: Partial<ReturnType<typeof outlineCounts>["byFilter"]>, unsaved = 0, total = 4) => ({ total, unsaved, byFilter: { all: total, toApprove: 0, decision: 0, consolidated: 0, modified: 0, reopened: 0, todo: 0, ...byFilter } });

  it("says one thing at a time, the first that applies: the autopilot, the idea, the first Synopsis, what is unsaved, the drafts, the ready entries, the Scripts", () => {
    expect(nextStepOf({ ...base, running: true, step: "Chapter 3", counts: counts({}) })).toMatchObject({ kind: "writing", step: "Chapter 3", href: "/live" });
    expect(nextStepOf({ ...base, described: false, counts: counts({}, 0, 0) })).toMatchObject({ kind: "describe", href: "/describe" });
    expect(nextStepOf({ ...base, described: false, counts: counts({ toApprove: 3 }), ready: 3 }), "a Synopsis with no idea is approved first").toEqual({ kind: "approve", count: 3 });
    expect(nextStepOf({ ...base, described: false, counts: counts({ consolidated: 4 }) }), "the idea it still lacks comes before the Scripts").toMatchObject({ kind: "describe" });
    expect(nextStepOf({ ...base, counts: counts({}, 0, 0) })).toMatchObject({ kind: "draft", href: "/draft" });
    expect(nextStepOf({ ...base, counts: counts({ decision: 1, toApprove: 3 }, 2), firstDraft: 3, ready: 2 })).toEqual({ kind: "unsaved", count: 2 });
    expect(nextStepOf({ ...base, counts: counts({ decision: 2, toApprove: 3 }), firstDraft: 3, ready: 1 })).toEqual({ kind: "decide", count: 2, first: 3, href: "/decide/3" });
    expect(nextStepOf({ ...base, counts: counts({ toApprove: 3 }), ready: 3 })).toEqual({ kind: "approve", count: 3 });
    expect(nextStepOf({ ...base, counts: counts({ consolidated: 4 }) })).toEqual({ kind: "done", href: "/scripting" });
    expect(nextStepOf({ ...base, counts: counts({ todo: 4 }) }), "nothing to call to: no empty call").toBeNull();
  });
});
