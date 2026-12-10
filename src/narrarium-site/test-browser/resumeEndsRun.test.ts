import { describe, expect, it } from "vitest";
import { endsRunToResume, forgetRun, interruptedRuns, rememberRun } from "@/autopilot/resume";

// The final state the engine saves as `completed` comes before the run's last memory calls and its «run-ended»: the intent to resume is gone with it, not left behind for a page that ends between the two.

describe("the end of a run for the resume intent", () => {
  it("is the run's end or its final state saved as completed, never a state that goes on", () => {
    expect(endsRunToResume({ type: "run-ended" })).toBe(true);
    expect(endsRunToResume({ type: "state", state: { status: "completed" } })).toBe(true);
    expect(endsRunToResume({ type: "state", state: { status: "running" } })).toBe(false);
    expect(endsRunToResume({ type: "state", state: { status: "paused" } })).toBe(false);
    expect(endsRunToResume({ type: "task-started" })).toBe(false);
  });

  it("forgets what was remembered", () => {
    const store = new Map<string, string>();
    const storage = { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => void store.set(key, value) } as unknown as Storage;
    rememberRun({ bookId: "b", scope: "s", since: "2026-12-10T10:00:00.000Z" }, storage);
    expect(interruptedRuns("s", storage)).toHaveLength(1);
    forgetRun("s", "b", storage);
    expect(interruptedRuns("s", storage)).toEqual([]);
  });
});
