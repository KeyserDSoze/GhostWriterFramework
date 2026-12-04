import { describe, expect, it, vi } from "vitest";
import { createRoutingExecutionBudget } from "@/assistant/routingExecutionBudget";
import { DEFAULT_SETTINGS } from "@/types/settings";

describe("operation-wide routing budgets", () => {
  it("accumulates token attempts and estimated cost across calls", () => {
    const settings = { ...DEFAULT_SETTINGS, routingExecution: { maxCandidates: 2, maxTokenAttempts: 10, maxEstimatedCost: 1 } };
    const budget = createRoutingExecutionBudget(settings);
    budget.reserve({ tokens: 6, cost: 0.4 });
    expect(() => budget.reserve({ tokens: 5, cost: 0.4 })).toThrowError(expect.objectContaining({ name: "RoutingExecutionBudgetError" }));
    expect(budget.signal.aborted).toBe(true);
    budget.dispose();
  });

  it("has no limit of time: a budget is only aborted by the caller, however long it lives", async () => {
    vi.useFakeTimers();
    const budget = createRoutingExecutionBudget({ ...DEFAULT_SETTINGS, routingExecution: { ...DEFAULT_SETTINGS.routingExecution, maxTokenAttempts: null, maxEstimatedCost: null } });
    await vi.advanceTimersByTimeAsync(24 * 3_600_000);
    expect(budget.signal.aborted).toBe(false);
    budget.reserve({ tokens: 9_999_999, cost: 9_999 });
    budget.dispose();
    vi.useRealTimers();
  });
});
