import { describe, expect, it, vi } from "vitest";
import { executeDeepResearchFromCopilot } from "@/assistant/deepResearchHandler";
import type { RunDeepResearchInput, RunDeepResearchResult } from "@/research/engine";

const result = (patch: Partial<RunDeepResearchResult> = {}): RunDeepResearchResult => ({ status: "done", mode: "deep", path: "research/result.md", slug: "result", title: "Result", markdown: "# Result", cost: 1, providers: ["wikipedia"], providerUsage: [], intentsResolved: ["encyclopedia"], unavailableSummary: [], sources: [], usage: { calls: 2, cost: 1, costKnown: true, inputTokens: 0, outputTokens: 0, ms: 1 }, ...patch });

describe("deep research Copilot adapter", () => {
  it("passes routed inputs, progress and cancellation to the research, and records that the Copilot asked", async () => {
    const progress = vi.fn();
    const controller = new AbortController();
    const runner = vi.fn(async (input: RunDeepResearchInput): Promise<RunDeepResearchResult> => {
      input.onProgress?.("provider search");
      return result();
    });
    const done = await executeDeepResearchFromCopilot({ prompt: "run deep research on Roman roads using wikipedia", settings: { ui: { language: "en" } } as any, structureLanguage: "it", book: { id: "book" } as any, branch: "draft", token: "token", accountScope: null, signal: controller.signal, onText: progress }, runner);
    expect(runner).toHaveBeenCalledWith(expect.objectContaining({ query: "Roman roads", depth: "high", intents: ["encyclopedia"], language: "it", branch: "draft", token: "token", signal: controller.signal, origin: { kind: "copilot" } }));
    expect(progress).toHaveBeenCalledWith("provider search");
    expect(done?.path).toBe("research/result.md");
  });

  it("asks an AI-only research when the author says «without the web», and tells the truth when a research found nothing or failed", async () => {
    const runner = vi.fn(async (_input: RunDeepResearchInput) => result({ status: "insufficient", problem: "the providers found nothing", path: "research/x.md" }));
    await expect(executeDeepResearchFromCopilot({ prompt: "run research on meals in Judea without the web", settings: { ui: { language: "en" } } as any, book: { id: "book" } as any, branch: "main", token: "", accountScope: null }, runner)).rejects.toThrow(/found nothing: the providers found nothing \(recorded in research\/x\.md\)/);
    expect(runner.mock.calls[0][0]).toMatchObject({ mode: "ai-only", query: "meals in Judea" });
  });
});
