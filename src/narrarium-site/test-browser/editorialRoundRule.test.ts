import { describe, expect, it } from "vitest";
import { environmentSelectionPending, type AutopilotEditorial, type EnvironmentSelection } from "narrarium-engine";
import { editorialReady } from "@/autopilot/editorialRound";

// The rule of `editorialReady` that the shell reads (the dock, the hub) is written in the site, so that its module does not pull the engine's planner into the app shell; here it is held
// equal to the engine's own `environmentSelectionPending` for every shape of a selection.

const selection = (patch: Record<string, unknown>): EnvironmentSelection => ({ units: [], phases: [], next: [], ...patch }) as unknown as EnvironmentSelection;
const SELECTIONS: Array<EnvironmentSelection | undefined> = [
  undefined,
  selection({}),
  selection({ phase: "design" }),
  selection({ next: ["writing"] }),
  selection({ proposals: [] }),
  selection({ proposals: [{ status: "done" }] }),
  selection({ proposals: [{ status: "done" }, { status: "pending" }] }),
  selection({ phase: "writing", next: ["scripting"], proposals: [{ status: "pending" }] }),
];

const editorial = (patch: Partial<AutopilotEditorial>): AutopilotEditorial => ({ runs: [], done: [], purpose: "run", startedAt: "2026-12-04T09:00:00.000Z", cursor: 0, ...patch });

describe("the rule of an editorial round that is over", () => {
  it("is the engine's: a selection with work left holds the autopilot, whatever the shape", () => {
    for (const value of SELECTIONS) {
      expect(editorialReady({ editorial: editorial({ ...(value ? { selection: value } : {}) }) }, "paused"), JSON.stringify(value)).toBe(!environmentSelectionPending(value));
    }
  });

  it("needs a paused autopilot with no run left", () => {
    expect(editorialReady({ editorial: editorial({}) }, "paused")).toBe(true);
    expect(editorialReady({ editorial: editorial({}) }, "running")).toBe(false);
    expect(editorialReady({ editorial: editorial({ runs: ["run-aaaaaaaa"] }) }, "paused")).toBe(false);
    expect(editorialReady({}, "paused")).toBe(false);
    expect(editorialReady(null, "paused")).toBe(false);
  });
});
