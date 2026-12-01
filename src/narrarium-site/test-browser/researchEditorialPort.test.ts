import { afterEach, describe, expect, it, vi } from "vitest";
import { AiUnavailableError } from "narrarium-engine";

const runDeepResearch = vi.fn();
vi.mock("@/research/engine", () => ({ runDeepResearch: (...args: unknown[]) => runDeepResearch(...args) }));
vi.mock("@/account/deviceIdentity", () => ({ localWorkspaceScope: () => "scope" }));

import { browserResearchPort, researchQueryOf, researchReportOf } from "@/research/editorialPort";
import type { AppSettings, BookEntry } from "@/types/settings";

const book = { id: "b1", owner: "", repo: "", name: "Book", tokenIndex: null, storageMode: "local-only", localRepositoryId: "r1", addedAt: "2026-01-01T00:00:00.000Z" } as unknown as BookEntry;
const settings = { costCurrency: "EUR" } as unknown as AppSettings;
const request = {
  id: "rq-abc-1-1",
  query: "How were daily meals organised in Judea in the early first century?",
  questions: ["What time was the main meal?"],
  context: "Judea, late 1st century BC to early 1st century AD",
  reason: "Chapter 2 has a dinner.",
  depth: "medium" as const,
  language: "en",
  origin: { kind: "director" as const, runId: "run-000000000001", round: 1, refs: ["chapter:2"] },
};

const REPORT = "---\ntitle: Meals in Judea\nquery: How were daily meals organised\ncreatedAt: 2026-12-01T10:00:00.000Z\ndepth: medium\norigin: director\nrequest_id: rq-abc-1-1\nrun_id: run-000000000001\nscope_refs:\n  - chapter:2\nsources:\n  - title: A study\n    url: https://example.org/study\n    provider: tavily\n---\n\n# Meals in Judea\n\nThe main meal was in the evening.\n";

afterEach(() => runDeepResearch.mockReset());

describe("the Researcher of the editorial runs in this browser", () => {
  it("runs the app's own Deep Research with the request's id, its origin in the frontmatter, a name of its own, and no text of the book", async () => {
    runDeepResearch.mockResolvedValue({ path: "research/2026-12-01-meals.md", slug: "2026-12-01-meals", title: "Meals in Judea", markdown: REPORT, cost: 0.12, providers: ["tavily"], providerUsage: [], intentsResolved: ["internet"], unavailableSummary: [], sources: [{ title: "A study", url: "https://example.org/study", provider: "tavily" }] });
    const port = browserResearchPort({ book, branch: "local:r1", settings: () => settings });
    const outcome = await port.run(request, {});
    const input = runDeepResearch.mock.calls[0][0];
    expect(input.correlationId).toBe("rq-abc-1-1");
    expect(input.uniquePath).toBe(true);
    expect(input.extraFrontmatter).toMatchObject({ origin: "director", request_id: "rq-abc-1-1", run_id: "run-000000000001", round: 1, scope_refs: ["chapter:2"] });
    expect(input.query).toBe(researchQueryOf(request));
    expect(input.query).toContain("What time was the main meal?");
    expect(outcome.status).toBe("done");
    expect(outcome.report?.path).toBe("research/2026-12-01-meals.md");
    expect(outcome.report?.sources).toEqual([{ title: "A study", url: "https://example.org/study" }]);
    expect(outcome.cost).toBe(0.12);
    expect(outcome.currency).toBe("EUR");
  });

  it("says when no research can be made or nothing was found, and never invents a source", async () => {
    const port = browserResearchPort({ book, branch: "local:r1", settings: () => settings });
    runDeepResearch.mockRejectedValueOnce(new AiUnavailableError("deep-research"));
    expect(await port.run(request, {})).toMatchObject({ status: "unavailable" });
    runDeepResearch.mockRejectedValueOnce(new Error("No results found. Try a different query or intent."));
    const empty = await port.run(request, {});
    expect(empty.status).toBe("insufficient");
    expect(empty.report).toBeUndefined();
  });

  it("reads a report of the archive with its origin and its sources", () => {
    const report = researchReportOf("research/2026-12-01-meals.md", REPORT);
    expect(report?.title).toBe("Meals in Judea");
    expect(report?.depth).toBe("medium");
    expect(report?.origin).toMatchObject({ kind: "director", runId: "run-000000000001", requestId: "rq-abc-1-1", refs: ["chapter:2"] });
    expect(report?.sources).toEqual([{ title: "A study", url: "https://example.org/study" }]);
    expect(researchReportOf("research/x.md", "---\ntitle: [unclosed\n---\n")).toBeNull();
  });
});
