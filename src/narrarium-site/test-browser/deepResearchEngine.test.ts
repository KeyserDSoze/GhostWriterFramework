import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bookInternalSources, bookStoreResearchArchive, builtinResearchers, parseMarkdown } from "narrarium-engine";
import { MemoryBookStore } from "narrarium-engine/testing";
import { localWorkspaceScope } from "@/account/deviceIdentity";
import { setFallbackAcknowledgementAccountScope } from "@/assistant/fallbackDisclosure";
import { runDeepResearch, type RunDeepResearchInput } from "@/research/engine";
import { useSettingsStore } from "@/store/settingsStore";
import type { AppSettings, BookEntry } from "@/types/settings";
import { assertProvidersClean, createFakeProvider, streamedReply, textReply, toolReply, type ProviderCall } from "./helpers/fakeProvider";
import { chatModel, compatible, endpointsOf, settingsOf, type Fixture } from "./helpers/aiFixtures";

// The Deep Research of the browser is the engine's research with the browser's network and AI (D17): the same researcher, router, providers and
// archive as the personal server. Faked only at the boundary: the HTTP of the AI providers and of the research providers, and an archive in memory.

const BOOK = { id: "b1", owner: "local", repo: "b1", name: "Book", tokenIndex: null, storageMode: "local-only", localRepositoryId: "r1", addedAt: "2026-01-01T00:00:00.000Z" } as unknown as BookEntry;
const SYNTHESIS = "# Roman aqueducts\n\nThe Romans brought water into cities [1].\n\n## Sources\n\n- https://en.wikipedia.org/wiki/Roman_aqueduct\n\n## Limits\n\nOne encyclopedia only.\n";

const json = (value: unknown) => new Response(JSON.stringify(value), { status: 200, headers: { "content-type": "application/json" } });
const wikipedia = (url: URL) => url.pathname.includes("/search/page")
  ? json({ pages: [{ key: "Roman_aqueduct", title: "Roman aqueduct", excerpt: "Roman aqueduct" }] })
  : json({ title: "Roman aqueduct", extract: "The Romans built aqueducts to bring water into cities.", content_urls: { desktop: { page: "https://en.wikipedia.org/wiki/Roman_aqueduct" } } });
const duckduckgo = () => new Response(JSON.stringify({ Heading: "Aqueduct", Abstract: "Water channels.", AbstractText: "Water channels of Rome.", AbstractURL: "https://en.wikipedia.org/wiki/Aqueduct", AbstractSource: "Wikipedia", RelatedTopics: [] }), { status: 200, headers: { "content-type": "application/x-javascript" } });

/** The model's replies by what it is asked: the queries, the AI-only analysis (forced functions), the synthesis (text). */
function modelReply(call: ProviderCall): Response {
  const tool = call.body?.tools?.[0]?.function?.name;
  if (tool === "research_queries") return toolReply({ queries: ["Roman aqueduct"] });
  if (tool === "research_ai_only") return toolReply({ title: "Meals in Judea", answer: "The main meal was probably in the evening.", claims: [{ text: "The main meal was in the evening.", kind: "hypothesis" }], uncertainties: ["Practice varied."], to_verify: ["Rabbinic sources."] });
  return call.body?.stream ? streamedReply(SYNTHESIS) : textReply(SYNTHESIS);
}

/** One `fetch` for the whole page: the AI providers (keys checked by the fake provider's guard) and the research providers, every request recorded. */
function network(fixtures: Fixture[]) {
  const ai = createFakeProvider(endpointsOf(fixtures), modelReply);
  const research: string[] = [];
  vi.stubGlobal("fetch", (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    if (url.hostname.endsWith(".example.test")) return ai.fetch(input, init);
    research.push(url.hostname);
    if (url.hostname.endsWith("wikipedia.org")) return wikipedia(url);
    if (url.hostname === "api.duckduckgo.com") return duckduckgo();
    throw new TypeError(`Failed to fetch ${url.href}`);
  }) as typeof fetch);
  return { ai, research };
}

const input = (settings: AppSettings, patch: Partial<RunDeepResearchInput> = {}): RunDeepResearchInput => ({ settings, book: BOOK, branch: "main", token: "", query: "Roman aqueducts", depth: "low", language: "en", accountScope: localWorkspaceScope(), ...patch });
const frontmatter = (store: MemoryBookStore, path: string) => parseMarkdown(store.files.get(path)!).frontmatter;

let store: MemoryBookStore;
const host = () => ({ archive: bookStoreResearchArchive(store), researchers: builtinResearchers("en"), internal: bookInternalSources(store) });

beforeEach(() => {
  store = new MemoryBookStore();
  setFallbackAcknowledgementAccountScope(localWorkspaceScope());
});

afterEach(() => {
  vi.unstubAllGlobals();
  setFallbackAcknowledgementAccountScope(null);
  assertProvidersClean();
});

describe("the Deep Research of this browser", () => {
  it("runs the engine's research through the browser's network and AI: the report is in the archive with its origin, researcher, sources and cost", async () => {
    const plain = compatible("plain", [chatModel("gpt-4.1")]);
    const settings = settingsOf([plain]);
    useSettingsStore.setState({ settings });
    const { ai, research } = network([plain]);
    const result = await runDeepResearch(input(settings, { intents: ["encyclopedia"] }), host());
    expect(result.status).toBe("done");
    expect(result.mode).toBe("deep");
    expect(result.path).toMatch(/^research\/\d{4}-\d{2}-\d{2}-roman-aqueducts\.md$/);
    expect(new Set(research)).toEqual(new Set(["en.wikipedia.org"]));
    expect(ai.calls.map((call) => new URL(call.url).hostname)).toEqual(["plain.example.test", "plain.example.test"]);
    expect(ai.calls.every((call) => call.body.model === "gpt-4.1")).toBe(true);
    const front = frontmatter(store, result.path);
    expect(front).toMatchObject({ schema: 2, mode: "deep", status: "done", origin: "author", researcher: "researcher:deep-research" });
    expect((front.sources as Array<{ url: string }>).map((source) => source.url)).toEqual(["https://en.wikipedia.org/wiki/Roman_aqueduct"]);
    expect(result.cost).toBeGreaterThan(0);
    expect(front.costEur).toBe(result.cost);
  });

  it("never asks Brave from the browser, even with its key, and says why; DuckDuckGo answers the internet without a key; no page is read", async () => {
    const plain = compatible("plain", [chatModel("gpt-4.1")]);
    const settings = settingsOf([plain], { deepSearch: { ...settingsOf([]).deepSearch, braveApiKey: "BSA-browser-key" } });
    useSettingsStore.setState({ settings });
    const { research } = network([plain]);
    const result = await runDeepResearch(input(settings, { intents: ["internet"] }), host());
    expect(result.status).toBe("done");
    expect(research).not.toContain("api.search.brave.com");
    expect(research).toContain("api.duckduckgo.com");
    expect(result.unavailableSummary.join(" ")).toMatch(/brave: .*CORS/i);
    expect(result.sources.every((source) => source.content !== "page")).toBe(true);
  });

  it("AI-only asks no research host and never the model that browses: the route's fallback answers and the report is not verified", async () => {
    const web = compatible("web", [chatModel("gpt-4o-search-preview")]);
    const plain = compatible("plain", [chatModel("gpt-4.1")]);
    const settings = settingsOf([web, plain], { taskRouting: { "deep-research": { primary: { integrationId: "web", model: "gpt-4o-search-preview" }, fallbacks: [{ integrationId: "plain", model: "gpt-4.1" }] } } });
    useSettingsStore.setState({ settings });
    const { ai, research } = network([web, plain]);
    const result = await runDeepResearch(input(settings, { mode: "ai-only", query: "When was the main meal in Judea?" }), host());
    expect(result.status).toBe("done");
    expect(research).toEqual([]);
    expect(ai.calls.map((call) => new URL(call.url).hostname)).toEqual(["plain.example.test"]);
    const front = frontmatter(store, result.path);
    expect(front).toMatchObject({ mode: "ai-only", verified: false });
    expect(front.sources).toBeUndefined();
    expect(store.files.get(result.path)).toMatch(/not verified against external sources/);
  });

  it("asks the author's chosen model first, with the route of the task behind it", async () => {
    const first = compatible("first", [chatModel("model-first")]);
    const chosen = compatible("chosen", [chatModel("model-chosen")]);
    const settings = settingsOf([first, chosen]);
    useSettingsStore.setState({ settings });
    const { ai } = network([first, chosen]);
    const result = await runDeepResearch(input(settings, { intents: ["encyclopedia"], overrideIntegrationId: "chosen", overrideModelName: "model-chosen" }), host());
    expect(result.status).toBe("done");
    expect(ai.calls.map((call) => call.body.model)).toEqual(["model-chosen", "model-chosen"]);
  });

  it("two researches of the same words the same day are two reports, the second never over the first; the Copilot's says so", async () => {
    const plain = compatible("plain", [chatModel("gpt-4.1")]);
    const settings = settingsOf([plain]);
    useSettingsStore.setState({ settings });
    network([plain]);
    const first = await runDeepResearch(input(settings, { intents: ["encyclopedia"] }), host());
    const second = await runDeepResearch(input(settings, { intents: ["encyclopedia"], origin: { kind: "copilot" } }), host());
    expect(second.path).toBe(first.path.replace(/\.md$/, "-2.md"));
    expect(frontmatter(store, first.path).origin).toBe("author");
    expect(frontmatter(store, second.path).origin).toBe("copilot");
  });

  it("with no model configured the research is unavailable, and nothing is searched or saved", async () => {
    const settings = settingsOf([]);
    useSettingsStore.setState({ settings });
    const { research } = network([]);
    const result = await runDeepResearch(input(settings, { intents: ["encyclopedia"] }), host());
    expect(result.status).toBe("unavailable");
    expect(result.errorKind).toBe("ai-unavailable");
    expect(research).toEqual([]);
    expect(store.files.size).toBe(0);
  });
});
