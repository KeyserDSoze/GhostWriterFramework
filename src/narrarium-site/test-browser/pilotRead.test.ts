import { describe, expect, it } from "vitest";
import { MemoryBookStore } from "narrarium-engine/testing";
import { normalizeAutopilotState, pilotPreset, resolveStages, builtinSquads, type PilotPlan } from "narrarium-engine";
import { autopilotPage, explainNextText, pilotReadText, pilotSummaryOf } from "@/assistant/pages/autopilot";

const ROSTER = { language: "en", director: null, brainstormers: [], ghostwriters: [], provocateurs: [], guardians: [], auditors: [], readers: [], researchers: [] } as never;

function plan(): PilotPlan {
  const base = pilotPreset("auto-design", { roster: ROSTER, prompt: "SECRET-OBJECTIVE" });
  return { ...base, directorMayApprove: true, resolved: resolveStages(base, builtinSquads("en")) };
}

async function summaryOf(withPlan: boolean) {
  const state = normalizeAutopilotState({ status: "paused", phase: "plan" });
  if (withPlan) state.options.pilot = plan();
  const store = new MemoryBookStore({ "book.md": "---\ntitle: T\n---\n" });
  return { state, summary: await pilotSummaryOf(store as never, state) };
}

describe("the pilot read by the Copilot", () => {
  it("says what the autopilot does and what comes next, in both languages", async () => {
    const { state, summary } = await summaryOf(true);
    expect(summary).not.toBeNull();
    const en = pilotReadText(state, summary, false);
    expect(en).toContain("Stages:");
    expect(en).toContain("Next:");
    expect(pilotReadText(state, summary, true)).toContain("Fasi:");
    expect(explainNextText(summary, "b", false)).toContain("Primary button");
    expect(explainNextText(summary, "b", true)).toContain("Pulsante principale");
  });

  it("never exposes the author's consent, the roster, or the objective of the plan", async () => {
    const { state, summary } = await summaryOf(true);
    for (const italian of [false, true]) {
      const text = `${pilotReadText(state, summary, italian)}\n${explainNextText(summary, "b", italian)}`;
      expect(text).not.toMatch(/mayApprove|consent|consenso/i);
      expect(text).not.toContain("SECRET-OBJECTIVE");
    }
  });

  it("works for a book that was never started", async () => {
    const store = new MemoryBookStore({ "book.md": "---\ntitle: T\n---\n" });
    const summary = await pilotSummaryOf(store as never, null);
    expect(pilotReadText(null, summary, false)).toContain("never started");
  });

  it("has only read tools: no write flag, no proposal, no consent field in any schema", () => {
    expect(autopilotPage.tools.map((tool) => tool.id)).toEqual(["read_pilot", "read_pilot_next"]);
    for (const tool of autopilotPage.tools) {
      expect(tool.writes).toBeUndefined();
      expect(tool.id).toMatch(/^read_/);
      expect(tool.schema.safeParse({ directorMayApprove: true }).success).toBe(false);
      expect(tool.args).not.toMatch(/mayApprove/i);
    }
  });
});
