import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bookStoreResearchArchive, builtinResearchers, parseMarkdown } from "narrarium-engine";
import { MemoryBookStore } from "narrarium-engine/testing";
import { localWorkspaceScope } from "@/account/deviceIdentity";
import { setFallbackAcknowledgementAccountScope } from "@/assistant/fallbackDisclosure";
import { browserResearchPort, researchQueryOf, researchReportOf } from "@/research/editorialPort";
import { useSettingsStore } from "@/store/settingsStore";
import type { AppSettings, BookEntry } from "@/types/settings";
import { assertProvidersClean, createFakeProvider, streamedReply, textReply, toolReply, type ProviderCall } from "./helpers/fakeProvider";
import { chatModel, compatible, endpointsOf, settingsOf } from "./helpers/aiFixtures";

// The Researcher of the editorial runs in this browser is the engine's port over the engine's research (A58): the same research as the page, its
// report in the same archive with the Director's origin, and the truth when nothing could be done (A60). Faked only at the boundary.

const BOOK = { id: "b1", owner: "", repo: "", name: "Book", tokenIndex: null, storageMode: "local-only", localRepositoryId: "r1", addedAt: "2026-01-01T00:00:00.000Z" } as unknown as BookEntry;
const request = {
  id: "rq-abc-1-1",
  query: "How were daily meals organised in Judea in the early first century?",
  questions: ["What time was the main meal?"],
  context: "Judea, late 1st century BC to early 1st century AD",
  reason: "Chapter 2 has a dinner.",
  depth: "low" as const,
  language: "en",
  origin: { kind: "director" as const, runId: "run-000000000001", round: 1, refs: ["chapter:2"] },
};
const REPORT = "---\ntitle: Meals in Judea\nquery: How were daily meals organised\ncreatedAt: 2026-12-01T10:00:00.000Z\ndepth: medium\norigin: director\nrequest_id: rq-abc-1-1\nrun_id: run-000000000001\nscope_refs:\n  - chapter:2\nsources:\n  - title: A study\n    url: https://example.org/study\n    provider: tavily\n---\n\n# Meals in Judea\n\nThe main meal was in the evening.\n";

const json = (value: unknown) => new Response(JSON.stringify(value), { status: 200, headers: { "content-type": "application/json" } });

function reply(call: ProviderCall): Response {
  if (call.body?.tools?.[0]?.function?.name === "research_queries") return toolReply({ queries: ["meals Judea first century"] });
  const text = "# Meals in Judea\n\nThe main meal was in the evening [1].\n\n## Limits\n\nSparse for rural families.\n";
  return call.body?.stream ? streamedReply(text) : textReply(text);
}

function stubNetwork(settings: AppSettings, research: "ok" | "offline") {
  const ai = createFakeProvider(endpointsOf([compatible("plain", [chatModel("gpt-4.1")])]), reply);
  const asked: string[] = [];
  vi.stubGlobal("fetch", (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    if (url.hostname.endsWith(".example.test")) return ai.fetch(input, init);
    asked.push(url.hostname);
    if (research === "offline") throw new TypeError("Failed to fetch");
    if (url.hostname === "en.wikipedia.org") return url.pathname.includes("/search/page") ? json({ pages: [{ key: "Judea", title: "Judea", excerpt: "Judea" }] }) : json({ title: "Judea", extract: "Judea in the first century.", content_urls: { desktop: { page: "https://en.wikipedia.org/wiki/Judea" } } });
    return json({ search: [], pages: [], Abstract: "", RelatedTopics: [] });
  }) as typeof fetch);
  useSettingsStore.setState({ settings });
  return { ai, asked };
}

let store: MemoryBookStore;
const port = (settings: AppSettings) => browserResearchPort({ book: BOOK, branch: "local:r1", settings: () => settings, host: { archive: bookStoreResearchArchive(store), researchers: builtinResearchers("en") } });

beforeEach(() => {
  store = new MemoryBookStore();
  setFallbackAcknowledgementAccountScope(localWorkspaceScope());
});
afterEach(() => {
  vi.unstubAllGlobals();
  setFallbackAcknowledgementAccountScope(null);
  assertProvidersClean();
});

describe("the Researcher of the editorial runs in this browser", () => {
  it("runs the same research as the page: the report is in the archive with the request's id, the Director's origin and no text of the book", async () => {
    const settings = settingsOf([compatible("plain", [chatModel("gpt-4.1")])], { costCurrency: "EUR" });
    const { ai } = stubNetwork(settings, "ok");
    const outcome = await port(settings).run(request, {});
    expect(outcome.status).toBe("done");
    expect(outcome.calls).toBe(2);
    expect(outcome.currency).toBe("EUR");
    const front = parseMarkdown(store.files.get(outcome.report!.path)!).frontmatter;
    expect(front).toMatchObject({ origin: "director", request_id: "rq-abc-1-1", run_id: "run-000000000001", round: 1, scope_refs: ["chapter:2"], reason: "Chapter 2 has a dinner." });
    expect(outcome.report?.sources).toEqual([expect.objectContaining({ title: "Judea", url: "https://en.wikipedia.org/wiki/Judea" })]);
    expect(ai.calls.every((call) => call.rawBody.includes("rq-abc-1-1") === false)).toBe(true);
    expect((await port(settings).find(request)).map((report) => report.path)).toEqual([outcome.report!.path]);
  });

  it("says when no research can be made (no model) or the providers failed, and never invents a report", async () => {
    const none = settingsOf([]);
    stubNetwork(none, "ok");
    expect(await port(none).run(request, {})).toMatchObject({ status: "unavailable" });
    vi.unstubAllGlobals();
    const settings = settingsOf([compatible("plain", [chatModel("gpt-4.1")])]);
    stubNetwork(settings, "offline");
    const failed = await port(settings).run(request, {});
    expect(failed.status).toBe("failed");
    expect(failed.problem).not.toMatch(/no results/i);
    expect(failed.report).toBeUndefined();
  });

  it("reads a report of the archive with its origin and its sources", () => {
    const report = researchReportOf("research/2026-12-01-meals.md", REPORT);
    expect(report?.title).toBe("Meals in Judea");
    expect(report?.depth).toBe("medium");
    expect(report?.origin).toMatchObject({ kind: "director", runId: "run-000000000001", requestId: "rq-abc-1-1", refs: ["chapter:2"] });
    expect(report?.sources).toEqual([{ title: "A study", url: "https://example.org/study" }]);
    expect(researchReportOf("research/x.md", "---\ntitle: [unclosed\n---\n")).toBeNull();
    expect(researchQueryOf(request)).toContain("What time was the main meal?");
  });
});
