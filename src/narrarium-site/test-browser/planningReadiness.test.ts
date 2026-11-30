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
    const waiting = { plan: { approved: true, awaitingAuthor: true, chapters: [{ number: 1 }, { number: 2 }] }, status: "waiting-author" } as never;
    const waitingGate = { plan: { approved: true, awaitingAuthor: false, chapters: [{ number: 1 }, { number: 2 }] }, status: "waiting-author", planning: { gates: { "plan-approved": { status: "waiting-author" } } } } as never;
    const approved = { plan: { approved: true, awaitingAuthor: false, chapters: [{ number: 1 }, { number: 2 }] }, status: "running" } as never;
    expect(planningReadinessOf(outline, waiting)).toMatchObject({ synopsisComplete: true, planApproved: false, stage: "review", readyForWriting: false });
    expect(planningReadinessOf(outline, waitingGate)).toMatchObject({ synopsisComplete: true, planApproved: false, stage: "review", readyForWriting: false });
    expect(planningReadinessOf(outline, approved)).toMatchObject({ synopsisComplete: true, planApproved: true, stage: "writing", readyForWriting: true });
  });
});
