import { describe, expect, it, vi } from "vitest";
import { builtinResearchers } from "narrarium-engine";
import { executeDeepResearchFromCopilot } from "@/assistant/deepResearchHandler";
import type { RunDeepResearchInput, RunDeepResearchResult } from "@/research/engine";

const result = (patch: Partial<RunDeepResearchResult> = {}): RunDeepResearchResult => ({ status: "done", mode: "deep", path: "research/result.md", slug: "result", title: "Result", markdown: "# Result", cost: 1, providers: ["wikipedia"], providerUsage: [], intentsResolved: ["encyclopedia"], unavailableSummary: [], sources: [], usage: { calls: 2, cost: 1, costKnown: true, inputTokens: 0, outputTokens: 0, ms: 1 }, route: "browser", ...patch });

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

  it("uses the researcher the author names, in the mode asked; one turned off, or not working in that mode, is refused before anything runs", async () => {
    const settings = { ui: { language: "en" } } as RunDeepResearchInput["settings"];
    const book = { id: "book" } as RunDeepResearchInput["book"];
    const researchers = builtinResearchers("en").map((profile) => (profile.slug === "historian" ? { ...profile, enabled: true } : profile));
    const loaded = vi.fn(async () => researchers);
    const runner = vi.fn(async (_input: RunDeepResearchInput) => result());
    await executeDeepResearchFromCopilot({ prompt: "run research with the researcher Historian on meals in Judea without the web", settings, book, branch: "main", token: "", accountScope: null }, runner, loaded);
    expect(runner).toHaveBeenCalledTimes(1);
    expect(runner.mock.calls[0][0]).toMatchObject({ researcherId: "researcher:historian", mode: "ai-only", query: "meals in Judea" });
    // The Historian has no internal mode; the Geographer is turned off by default: nothing runs.
    await expect(executeDeepResearchFromCopilot({ prompt: "run research with the researcher Historian on the harbour only in the book", settings, book, branch: "main", token: "", accountScope: null }, runner, loaded)).rejects.toThrow(/does not work in the mode internal/);
    await expect(executeDeepResearchFromCopilot({ prompt: "run research with the researcher Geographer on the coast", settings, book, branch: "main", token: "", accountScope: null }, runner, loaded)).rejects.toThrow(/Geographer» is turned off/);
    expect(runner).toHaveBeenCalledTimes(1);
    // A prompt that names no researcher does not read them: the General researcher, its default mode.
    loaded.mockClear();
    await executeDeepResearchFromCopilot({ prompt: "run research on Roman roads", settings, book, branch: "main", token: "", accountScope: null }, runner, loaded);
    expect(loaded).not.toHaveBeenCalled();
    expect(runner.mock.calls[1][0]).not.toHaveProperty("researcherId");
    expect(runner.mock.calls[1][0]).not.toHaveProperty("mode");
  });
});
