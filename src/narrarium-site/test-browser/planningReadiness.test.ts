import { describe, expect, it } from "vitest";
import { designUnitRef, emptyConsolidationLedger, type ConsolidationLedger } from "narrarium-engine";
import { planningReadinessOf } from "@/autopilot/usePlanningReadiness";
import { dashboardRatio, dashboardScore } from "@/pages/BookDashboardPage";

const snapshot = (chapters: Array<{ number: number; body: string }>) => ({
  files: new Map(),
  outline: {
    warnings: [],
    book: null,
    chapters: chapters.map(({ number, body }) => ({ number, title: `Chapter ${number}`, body, path: `outline/chapters/${String(number).padStart(3, "0")}.md`, origin: "autopilot", intact: true, frontmatter: { uid: `ch-${String(number).repeat(12)}` }, contentDigest: `digest-${number}` })),
  },
}) as never;

/** The ledger of Design with the entries given consolidated at the digest given (their own, unless said). */
function designLedger(entries: Array<{ number: number; digest?: string }>): ConsolidationLedger {
  const ledger = emptyConsolidationLedger("design");
  return {
    ...ledger,
    records: entries.map(({ number, digest }) => ({
      ref: designUnitRef({ number, frontmatter: { uid: `ch-${String(number).repeat(12)}` } }),
      status: "consolidated",
      fingerprint: digest ?? `digest-${number}`,
      dependencies: [],
      at: "2026-12-02T10:00:00.000Z",
      by: "author",
      via: "batch",
      history: [],
      revision: 1,
    })),
  } as ConsolidationLedger;
}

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

  it("D15: reads the consolidation of every entry: a Synopsis consolidated as it is counts as reviewed, before the autopilot records it on its gate", () => {
    const outline = snapshot([{ number: 1, body: "Mara reaches the harbor." }, { number: 2, body: "The wall fails." }]);
    const gates = (synopsis: string) => ({ plan: { approved: true, chapters: [{ number: 1 }, { number: 2 }] }, status: "paused", planning: { gates: { "synopsis-consolidated": { status: synopsis }, "plan-approved": { status: "acknowledged" } } } }) as never;
    expect(planningReadinessOf(outline, gates("waiting-author"), true, designLedger([{ number: 1 }]))).toMatchObject({ consolidatedEntries: 1, synopsisConsolidated: false, planApproved: false, stage: "review", readyForWriting: false });
    expect(planningReadinessOf(outline, gates("waiting-author"), true, designLedger([{ number: 1 }, { number: 2 }]))).toMatchObject({ consolidatedEntries: 2, synopsisConsolidated: true, planApproved: true, readyForWriting: true });
    // An entry changed since it was consolidated is not the version the author approved.
    expect(planningReadinessOf(outline, gates("waiting-author"), true, designLedger([{ number: 1 }, { number: 2, digest: "older" }]))).toMatchObject({ consolidatedEntries: 1, synopsisConsolidated: false, readyForWriting: false });
    // Without the autopilot's plan, the readiness of a book written by hand says how much of its Synopsis is consolidated.
    expect(planningReadinessOf(outline, null, true, designLedger([{ number: 2 }]))).toMatchObject({ consolidatedEntries: 1, synopsisConsolidated: false });
    expect(planningReadinessOf(outline, null)).toMatchObject({ consolidatedEntries: 0, synopsisConsolidated: false });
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
