import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bookInternalSources, bookStoreResearchArchive, builtinResearchers, parseMarkdown, renderResearchReport, type ServerResearchAnswer, type ServerResearchRequest } from "narrarium-engine";
import { MemoryBookStore } from "narrarium-engine/testing";

const server = vi.hoisted(() => ({ requests: [] as Array<{ bookId: string; request: ServerResearchRequest }>, answer: null as null | ((request: ServerResearchRequest) => ServerResearchAnswer) }));
vi.mock("@/autopilot/serverIdentity", () => ({
  verifiedServer: async () => ({ client: { research: async (bookId: string, request: ServerResearchRequest) => { server.requests.push({ bookId, request }); return server.answer!(request); } }, info: {}, fingerprint: "f" }),
}));

import { localWorkspaceScope } from "@/account/deviceIdentity";
import { setFallbackAcknowledgementAccountScope } from "@/assistant/fallbackDisclosure";
import { useAutopilotStore } from "@/autopilot/store";
import { runDeepResearch, type RunDeepResearchInput } from "@/research/engine";
import { browserResearchPort } from "@/research/editorialPort";
import { researchServerRouteOf, type ResearchServerRoute } from "@/research/serverRoute";
import { useSettingsStore } from "@/store/settingsStore";
import type { AppSettings, BookEntry, PersonalServerSettings } from "@/types/settings";
import { assertProvidersClean, createFakeProvider, textReply, toolReply, type ProviderCall } from "./helpers/fakeProvider";
import { resetCosts } from "./helpers/costs";
import { ledgerRows } from "@/costs/ledger";
import { useCostsStore } from "@/costs/costsStore";
import { chatModel, compatible, endpointsOf, settingsOf, type Fixture } from "./helpers/aiFixtures";

// B43: a deep research of a book that is on the personal server is made there (Brave with the owner's key, the pages of the results), through the server's
// research route — the same researcher, the same archive: the server saves the report in the book, and this device keeps the same file at once. An AI-only
// research never goes there. The Director's research of a run this browser drives goes the same way, with its request id and the run that asked it (B44).

const BOOK = { id: "b1", owner: "local", repo: "b1", name: "Book", tokenIndex: null, storageMode: "local-only", localRepositoryId: "r1", addedAt: "2026-01-01T00:00:00.000Z" } as unknown as BookEntry;
const CONNECTION = { url: "https://server.example.test", token: "t", fingerprint: "f" } as unknown as PersonalServerSettings;
const ROUTE: ResearchServerRoute = { connection: CONNECTION, bookId: "b1" };

/** What the server answers: a report as the engine renders it, saved under the path the server chose. */
function answerOf(request: ServerResearchRequest, patch: Partial<ServerResearchAnswer> = {}): ServerResearchAnswer {
  const path = "research/2026-12-02-roman-aqueducts.md";
  const markdown = renderResearchReport({
    title: "Roman aqueducts", query: request.query, createdAt: "2026-12-02T10:00:00.000Z", mode: "deep", status: "done", depth: "low", language: "en",
    researcher: { id: request.researcher ?? "researcher:deep-research", version: 1, name: "General researcher / Deep Research" },
    origin: { kind: request.origin?.kind ?? "author", requestId: request.requestId ?? "rq-x", ...(request.origin?.runId ? { runId: request.origin.runId } : {}), ...(request.origin?.round ? { round: request.origin.round } : {}), ...(request.origin?.step ? { step: request.origin.step } : {}) },
    providers: ["brave"], sources: [{ title: "Aqueducts of Rome", url: "https://history.example.org/aqueducts", provider: "brave", content: "page", accessed: "2026-12-02T10:00:00.000Z" }],
    calls: 2, tokens: { input: 200, output: 80 }, cost: 0.02, currency: "USD", requests: 3,
  }, "# Roman aqueducts\n\nWater ran by gravity [1].\n");
  return { status: "done", mode: "deep", requestId: request.requestId ?? "rq-x", path, title: "Roman aqueducts", markdown, sources: [{ title: "Aqueducts of Rome", url: "https://history.example.org/aqueducts", provider: "brave", content: "page" }], providers: [{ provider: "brave", status: "ok", results: 1 }], calls: 2, cost: 0.02, requests: 3, ...patch };
}

function modelReply(call: ProviderCall): Response {
  const tool = call.body?.tools?.[0]?.function?.name;
  if (tool === "research_queries") return toolReply({ queries: ["Roman aqueduct"] });
  if (tool === "research_ai_only") return toolReply({ title: "Meals in Judea", answer: "The main meal was probably in the evening.", claims: [{ text: "Evening meal.", kind: "hypothesis" }], uncertainties: [], to_verify: [] });
  return textReply("# A report\n\nText.\n");
}

function network(fixtures: Fixture[]) {
  const ai = createFakeProvider(endpointsOf(fixtures), modelReply);
  const research: string[] = [];
  vi.stubGlobal("fetch", (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    if (url.hostname.endsWith(".example.test")) return ai.fetch(input, init);
    research.push(url.hostname);
    throw new TypeError(`Failed to fetch ${url.href}`);
  }) as typeof fetch);
  return { ai, research };
}

const input = (settings: AppSettings, patch: Partial<RunDeepResearchInput> = {}): RunDeepResearchInput => ({ settings, book: BOOK, branch: "main", token: "", query: "Roman aqueducts", depth: "low", language: "en", accountScope: localWorkspaceScope(), ...patch });
let store: MemoryBookStore;

beforeEach(() => {
  store = new MemoryBookStore();
  server.requests = [];
  server.answer = (request) => answerOf(request);
  setFallbackAcknowledgementAccountScope(localWorkspaceScope());
});

afterEach(() => {
  vi.unstubAllGlobals();
  setFallbackAcknowledgementAccountScope(null);
  useAutopilotStore.setState({ server: { status: "disabled", info: null, message: null, books: [], updates: null, connection: null } });
  assertProvidersClean();
});

describe("the route of a research of the web app (B43)", () => {
  it("is the server's when the book is there and the connection is online, the browser's otherwise", () => {
    expect(researchServerRouteOf(BOOK)).toBeNull();
    useAutopilotStore.setState({ server: { status: "online", info: null, message: null, books: [{ bookId: "b1", ready: true } as never], updates: null, connection: CONNECTION } });
    expect(researchServerRouteOf(BOOK)).toEqual(ROUTE);
    expect(researchServerRouteOf({ id: "elsewhere" })).toBeNull();
    useAutopilotStore.setState((state) => ({ server: { ...state.server, status: "offline" } }));
    expect(researchServerRouteOf(BOOK)).toBeNull();
  });

  it("makes a deep research on the server, and this device keeps the same report in its archive at once", async () => {
    const plain = compatible("plain", [chatModel("gpt-4.1")]);
    const settings = settingsOf([plain]);
    useSettingsStore.setState({ settings });
    const { research, ai } = network([plain]);
    const result = await runDeepResearch(input(settings, { intents: ["internet"] }), { archive: bookStoreResearchArchive(store), researchers: builtinResearchers("en"), server: ROUTE });
    expect(result.route).toBe("server");
    expect(result.status).toBe("done");
    expect(research, "the browser asked no provider").toEqual([]);
    expect(ai.calls, "nor any model: the server did the research").toEqual([]);
    expect(server.requests).toHaveLength(1);
    expect(server.requests[0].bookId).toBe("b1");
    expect(server.requests[0].request).toMatchObject({ query: "Roman aqueducts", researcher: "researcher:deep-research", intents: ["internet"], origin: { kind: "author" } });
    expect(server.requests[0].request.requestId).toMatch(/^rq-/);
    // The same file as the server's, in this device's archive, with where it comes from.
    expect(store.files.get(result.path)).toBe(server.answer!(server.requests[0].request).markdown);
    expect(parseMarkdown(store.files.get(result.path)!).frontmatter).toMatchObject({ origin: "author", mode: "deep", status: "done" });
    expect(result.sources.map((source) => source.url)).toEqual(["https://history.example.org/aqueducts"]);
    expect(result.providerUsage).toMatchObject([{ provider: "brave", intent: "internet", status: "ok", resultCount: 1 }]);
  });

  it("never sends an AI-only research to the server: it needs no network", async () => {
    const plain = compatible("plain", [chatModel("gpt-4.1")]);
    const settings = settingsOf([plain]);
    useSettingsStore.setState({ settings });
    network([plain]);
    const result = await runDeepResearch(input(settings, { mode: "ai-only" }), { archive: bookStoreResearchArchive(store), researchers: builtinResearchers("en"), internal: bookInternalSources(store), server: ROUTE });
    expect(result.route).toBe("browser");
    expect(result.status).toBe("done");
    expect(server.requests).toEqual([]);
  });

  it("says why when the server cannot make it: a failure of the server's providers is the research's truthful state, never «no results»", async () => {
    const plain = compatible("plain", [chatModel("gpt-4.1")]);
    const settings = settingsOf([plain]);
    useSettingsStore.setState({ settings });
    network([plain]);
    server.answer = (request) => ({ status: "failed", mode: "deep", requestId: request.requestId!, errorKind: "offline", problem: "no provider could be reached", sources: [], providers: [{ provider: "brave", status: "network-error", results: 0 }], calls: 1, cost: 0.01 });
    const result = await runDeepResearch(input(settings), { archive: bookStoreResearchArchive(store), researchers: builtinResearchers("en"), server: ROUTE });
    expect(result).toMatchObject({ route: "server", status: "failed", errorKind: "offline", problem: "no provider could be reached", sources: [] });
    expect([...store.files.keys()]).toEqual([]);
  });
});

describe("the Director's research of a run this browser drives (B43, B44)", () => {
  it("goes to the server with the request's id, the run, its round and step, and the budget the run gives it; the report comes back as the run's source", async () => {
    const plain = compatible("plain", [chatModel("gpt-4.1")]);
    const settings = settingsOf([plain]);
    useSettingsStore.setState({ settings });
    network([plain]);
    const historian = { ...builtinResearchers("en").find((entry) => entry.slug === "historian")!, enabled: true };
    const port = browserResearchPort({ book: BOOK, branch: "main", settings: () => settings, host: { archive: bookStoreResearchArchive(store), researchers: [...builtinResearchers("en").filter((entry) => entry.slug !== "historian"), historian], server: ROUTE } });
    const outcome = await port.run({ id: "rq-run12345-1-1", query: "Daily meals in Judea", questions: [], context: "", reason: "Chapter 2 has a dinner.", depth: "low", language: "en", researcher: "researcher:historian", mode: "deep", period: "early first century", budget: { maxCalls: 3 }, origin: { kind: "director", runId: "run-0123456789ab", round: 1, step: "r1:research:researcher:rq-run12345-1-1", refs: ["book:self"] } }, {});
    expect(server.requests[0].request).toMatchObject({ requestId: "rq-run12345-1-1", researcher: "researcher:historian", mode: "deep", period: "early first century", budget: { maxCalls: 3 }, origin: { kind: "director", runId: "run-0123456789ab", round: 1, step: "r1:research:researcher:rq-run12345-1-1", refs: ["book:self"] } });
    // The researcher as this browser resolved it travels with the request: the server's copy of the book has neither the account's researchers nor the saga's.
    expect(server.requests[0].request.researcherFile).toMatch(/^---\ntype: researcher\nid: researcher:historian\n[\s\S]*enabled: true/);
    expect(outcome).toMatchObject({ status: "done", calls: 2, cost: 0.02, requests: 3, mode: "deep", researcher: { id: "researcher:historian" } });
    expect(outcome.report?.path).toBe("research/2026-12-02-roman-aqueducts.md");
    expect(store.files.has("research/2026-12-02-roman-aqueducts.md"), "the report is in this device's archive too: a resumed run adopts it").toBe(true);
    // An AI-only request of the Director stays in the browser.
    const before = server.requests.length;
    await port.run({ id: "rq-run12345-1-2", query: "Meals in Judea", questions: [], context: "", reason: "r", depth: "low", language: "en", mode: "ai-only", origin: { kind: "director", runId: "run-0123456789ab", round: 1, refs: [] } }, {});
    expect(server.requests.length).toBe(before);
  });
});

describe("whose the research's calls are, in the costs", () => {
  it("costs the Director's research under the run's book and as its run's, whatever book is open; the author's own under the book, and the order of her providers is kept", async () => {
    const plain = compatible("plain", [chatModel("gpt-4.1")]);
    const base = settingsOf([plain]);
    const settings = { ...base, deepSearch: { ...base.deepSearch, routes: { ...base.deepSearch.routes, encyclopedia: { primary: "wikidata" as const, fallbacks: ["wikipedia" as const] } } } };
    useSettingsStore.setState({ settings });
    const { research } = network([plain]);
    resetCosts({ bookId: "another-book", bookName: "Another book" });
    const port = browserResearchPort({ book: BOOK, branch: "main", settings: () => settings, host: { archive: bookStoreResearchArchive(store), researchers: builtinResearchers("en"), server: null } });
    await port.run({ id: "rq-run12345-1-9", query: "Roman aqueducts", questions: [], context: "", reason: "r", depth: "low", language: "en", mode: "deep", intents: ["encyclopedia"], origin: { kind: "director", runId: "run-0123456789ab", round: 1, refs: [] } }, {});
    await vi.waitFor(() => expect(ledgerRows(useCostsStore.getState().file.ledger).some((row) => row.capability === "researchers")).toBe(true));
    const rows = ledgerRows(useCostsStore.getState().file.ledger).filter((row) => row.capability === "researchers");
    expect(rows.map((row) => [row.bookId, row.source])).toEqual(rows.map(() => ["b1", "autopilot"]));
    // Her order of the providers (Settings › Deep Search): Wikidata first for the encyclopedia.
    expect(research[0]).toBe("www.wikidata.org");
    resetCosts();
  });
});

