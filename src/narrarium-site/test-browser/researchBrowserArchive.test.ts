import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BookConflictError, BRAVE_BROWSER_REASON, allResearchProviders as engineProviders } from "narrarium-engine";
import { browserResearchArchive, loadResearchArchive } from "@/research/archive";
import { allResearchProviders, providersForIntent } from "@/research/providers";
import { createBrowserBookStore } from "@/autopilot/browserStore";
import type { BookEntry } from "@/types/settings";
import { createLocalOnlyBook, resetLocalWorkspace, type LocalFirstBook } from "./helpers/localFirst";

// The Deep Research of this browser over the engine (D17): the archive of a book's reports in its working copy — listed, read, and a new report created
// only where nothing is (A59: never written over another) — and the providers as Settings › Deep Search shows and tests them: what this browser can call,
// what it cannot and why (Brave sends no CORS headers), and a test search that says what came back or why nothing did.

const report = (title: string, createdAt: string) => `---\ntitle: ${title}\nquery: ${title}\ncreatedAt: ${createdAt}\ndepth: medium\norigin: author\nsources:\n  - title: A source\n    url: https://example.org/${encodeURIComponent(title)}\n    provider: wikipedia\n---\n\n# ${title}\n\nWhat was found.\n`;
const OLDER = report("Harbours of the north", "2026-11-01T10:00:00.000Z");
const NEWER = report("Glass in the Middle Ages", "2026-11-20T10:00:00.000Z");

let local: LocalFirstBook;
const archiveOf = (book: LocalFirstBook) => browserResearchArchive({ book: book.book, branch: book.branch, token: book.token });

beforeEach(async () => {
  await resetLocalWorkspace();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the archive of the reports in this browser", () => {
  it("lists the reports of the working copy (the Wikipedia snapshots too, nothing else), reads them, and says that a report is absent", async () => {
    local = await createLocalOnlyBook("The Glass Harbor", [
      { path: "research/harbours-of-the-north.md", content: OLDER },
      { path: "research/wikipedia/en/glass.md", content: NEWER },
      { path: "research/notes/draft.txt", content: "not a report" },
      { path: "chapters/001-one/chapter.md", content: "---\ntype: chapter\ntitle: One\n---\n\n# One\n" },
    ]);
    const archive = archiveOf(local);
    expect(await archive.list()).toEqual(["research/harbours-of-the-north.md", "research/wikipedia/en/glass.md"]);
    const read = await archive.read("research/harbours-of-the-north.md");
    expect(read?.content).toBe(OLDER);
    expect(read?.hash).toEqual(expect.any(String));
    expect(await archive.read("research/nothing-here.md")).toBeNull();
    const entries = await loadResearchArchive({ book: local.book, branch: local.branch, token: local.token });
    expect(entries.map((entry) => entry.path), "the newest first").toEqual(["research/wikipedia/en/glass.md", "research/harbours-of-the-north.md"]);
  });

  it("creates a report where nothing is, and never writes over a report that is there: the name is taken, nothing changes", async () => {
    local = await createLocalOnlyBook("The Glass Harbor", [{ path: "research/harbours-of-the-north.md", content: OLDER }]);
    const archive = archiveOf(local);
    await archive.create("research/glass.md", NEWER, "Deep Research: Glass in the Middle Ages");
    expect((await createBrowserBookStore(local.book, local.branch).read("research/glass.md"))?.content).toBe(NEWER);
    await expect(archive.create("research/harbours-of-the-north.md", NEWER, "Deep Research: over another")).rejects.toBeInstanceOf(BookConflictError);
    expect((await createBrowserBookStore(local.book, local.branch).read("research/harbours-of-the-north.md"))?.content).toBe(OLDER);
  });

  it("has nothing to list for a book read straight from GitHub, with no working copy on this device", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("Failed to fetch"); }));
    const remote: BookEntry = { id: crypto.randomUUID(), owner: "writer", repo: "not-cloned", root: "books/book_001", name: "Not here", tokenIndex: null, activeBranch: "main", addedAt: "2026-12-01T00:00:00.000Z" };
    expect(await browserResearchArchive({ book: remote, branch: "main", token: "" }).list()).toEqual([]);
  });
});

describe("the providers of Settings › Deep Search", () => {
  const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json" } });

  it("are the engine's, each with what this browser can do with it: Brave cannot be called from here and says why", () => {
    const views = allResearchProviders();
    expect(views.map((view) => view.id)).toEqual(engineProviders().map((provider) => provider.id));
    const brave = views.find((view) => view.id === "brave")!;
    expect([brave.browserCompatible, brave.browserReason, brave.requiresApiKey]).toEqual([false, BRAVE_BROWSER_REASON, true]);
    for (const view of views.filter((entry) => entry.id !== "brave")) expect([view.id, view.browserCompatible, view.browserReason]).toEqual([view.id, true, undefined]);
    const tavily = views.find((view) => view.id === "tavily")!;
    expect([tavily.isConfigured({}), tavily.isConfigured({ apiKey: "   " }), tavily.isConfigured({ apiKey: "tvly-key" })]).toEqual([false, false, true]);
    expect(views.find((view) => view.id === "wikipedia")!.isConfigured({})).toBe(true);
    expect(providersForIntent("encyclopedia").map((view) => view.id).sort()).toEqual(["wikidata", "wikipedia"]);
    expect(providersForIntent("news").map((view) => view.id)).toEqual(["gdelt"]);
  });

  it("test a search from this browser: what came back, at most three results; Brave says why without asking anything", async () => {
    const asked: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
      asked.push(url.hostname);
      if (url.pathname.includes("/search/page")) return json({ pages: ["One", "Two", "Three", "Four"].map((key) => ({ key, title: key, excerpt: `About ${key}` })) });
      return json({ title: "x" }, 404);
    }));
    const wikipedia = allResearchProviders().find((view) => view.id === "wikipedia")!;
    const found = await wikipedia.search("glass", { depth: "low", language: "en", intent: "encyclopedia" });
    expect(found.error).toBeUndefined();
    expect(found.results).toEqual(["One", "Two", "Three"].map((key) => ({ title: key, url: `https://en.wikipedia.org/wiki/${key}` })));
    expect(new Set(asked)).toEqual(new Set(["en.wikipedia.org"]));

    asked.length = 0;
    const brave = await allResearchProviders().find((view) => view.id === "brave")!.search("glass", { depth: "low", language: "en", intent: "internet", apiKey: "brave-key" });
    expect(brave).toEqual({ results: [], error: BRAVE_BROWSER_REASON });
    expect(asked).toEqual([]);
  });

  it("say why a test search found nothing: the provider limits its requests, or the browser is offline", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("slow down", { status: 429 })));
    const wikidata = allResearchProviders().find((view) => view.id === "wikidata")!;
    const limited = await wikidata.search("glass", { depth: "low", language: "en", intent: "encyclopedia" });
    expect(limited.results).toEqual([]);
    expect(limited.error).toMatch(/limits its requests \(429\)/);
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("Failed to fetch"); }));
    const offline = await wikidata.search("glass", { depth: "low", language: "en", intent: "encyclopedia" });
    expect(offline.results).toEqual([]);
    expect(offline.error).toMatch(/could not be reached .*offline, or the browser refused it \(CORS\)/);
  });
});
