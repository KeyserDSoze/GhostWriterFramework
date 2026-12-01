import { describe, expect, it } from "vitest";
import { planningReadinessOf } from "@/autopilot/usePlanningReadiness";
import { dashboardRatio, dashboardScore } from "@/pages/BookDashboardPage";

const snapshot = (chapters: Array<{ number: number; body: string }>) => ({
  files: new Map(),
  outline: {
    warnings: [],
    book: null,
    chapters: chapters.map(({ number, body }) => ({ number, title: `Chapter ${number}`, body, path: `outline/chapters/${String(number).padStart(3, "0")}.md`, origin: "autopilot", intact: true })),
  },
}) as never;

describe("planning readiness", () => {
  it("does not award completion for zero denominators", () => {
    expect(dashboardRatio(0, 0)).toBe(0);
    expect(dashboardScore([{ key: "empty", label: "Empty", done: 0, total: 0, weight: 10 }])).toBe(0);
  });

  it("never treats an empty or placeholder Synopsis as ready", () => {
    expect(planningReadinessOf(snapshot([]), null)).toMatchObject({ readyForWriting: false, stage: "missing", expectedEntries: 0 });
    expect(planningReadinessOf(snapshot([{ number: 1, body: "" }, { number: 2, body: "TBD" }]), null)).toMatchObject({
      populatedEntries: 0,
      synopsisComplete: false,
      stage: "draft",
      readyForWriting: false,
    });
  });

  it("requires both a populated Synopsis and the author's plan acknowledgement", () => {
    const outline = snapshot([{ number: 1, body: "Mara reaches the harbor." }, { number: 2, body: "The wall fails." }]);
    const waitingGate = { plan: { approved: true, chapters: [{ number: 1 }, { number: 2 }] }, status: "waiting-author", planning: { gates: { "synopsis-consolidated": { status: "waiting-author" }, "plan-approved": { status: "waiting-author" } } } } as never;
    const approved = { plan: { approved: true, chapters: [{ number: 1 }, { number: 2 }] }, status: "running", planning: { gates: { "synopsis-consolidated": { status: "acknowledged" }, "plan-approved": { status: "acknowledged" } } } } as never;
    expect(planningReadinessOf(outline, waitingGate)).toMatchObject({ synopsisComplete: true, planApproved: false, stage: "review", readyForWriting: false });
    expect(planningReadinessOf(outline, approved)).toMatchObject({ synopsisComplete: true, planApproved: true, stage: "writing", readyForWriting: true });
  });

  it("trusts an existing versioned Planning contract while the local outline snapshot is stale", () => {
    const state = {
      plan: { approved: true, chapters: [{ number: 1 }, { number: 2 }] },
      status: "waiting-author",
      planning: {
        gates: {
          "synopsis-consolidated": { status: "waiting-author" },
          "plan-approved": { status: "waiting-author" },
        },
      },
    } as never;
    expect(planningReadinessOf(snapshot([]), state)).toMatchObject({
      populatedEntries: 2,
      expectedEntries: 2,
      synopsisComplete: true,
      stage: "review",
      readyForWriting: false,
    });
    expect(planningReadinessOf(null, state, false)).toMatchObject({
      loaded: true,
      synopsisComplete: true,
      stage: "review",
      readable: false,
    });
    expect(planningReadinessOf(null, state)).toMatchObject({
      loaded: true,
      synopsisComplete: true,
      stage: "review",
      readable: true,
    });
  });
});
