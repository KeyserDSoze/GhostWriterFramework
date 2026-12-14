import { beforeEach, describe, expect, it, vi } from "vitest";
import { serializeOutlineBook, serializeOutlineChapter } from "narrarium-engine";
import { MemoryBookStore } from "narrarium-engine/testing";

const mocks = vi.hoisted(() => ({ store: null as unknown, complete: vi.fn() }));

vi.mock("@/outline/outlineSource", async (original) => {
  const module = await original<typeof import("@/outline/outlineSource")>();
  return { ...module, browserOutlineSource: () => module.storeOutlineSource(mocks.store as never) };
});
vi.mock("@/assistant/router", () => ({ completeTextRouted: mocks.complete }));

import { designEnvironmentTools } from "@/assistant/brainstorm/environment";
import { BRAINSTORM_READ_TOOL_IDS, brainstormReadTools } from "@/assistant/brainstorm/readTools";
import { runBrainstormPrompt } from "@/assistant/brainstorm/runner";
import { BRAINSTORM_TOOL_IDS } from "@/assistant/pages/planning";
import { SCOPES, scopeById } from "@/assistant/scopes";
import { BRAINSTORM_CATALOGUE } from "@/assistant/scopes/defs/planning";
import { toolsOfScope } from "@/assistant/scopes/describe";
import { copilotToolRegistry } from "@/assistant/tools/registry";
import { ensureBuiltinCopilotToolsRegistered } from "@/assistant/tools/builtinTools";
import type { PageEnv } from "@/assistant/pages/types";
import type { BookStructure } from "@/types/book";
import { DEFAULT_SETTINGS, type BookEntry } from "@/types/settings";

// The allowlist of a Brainstorm scope is a promise: every tool it names is a tool the runner runs (the Design tools of the Studio, with their cards, and the read-only tools of the
// catalogue: a search of the book, the reads of a chapter, a scene or a canon entry, and the opening of a page), and a tool it does not run is not named. The list was once
// longer than the runner; this test checks the runner, not only the list.

const BOOK: BookEntry = { id: "book", owner: "", repo: "", name: "The Glass Harbor", tokenIndex: null, storageMode: "local-only", localRepositoryId: "repo", activeBranch: "local:repo", addedAt: "2026-11-21T00:00:00.000Z" };
const structure = { title: "The Glass Harbor", description: "A harbor town.", language: "en", owner: "", repo: "", defaultBranch: "main", loadedBranch: "main", chapters: [], characters: [], locations: [], factions: [], items: [], timelines: [], secrets: [], ghostwriters: [], readerPersonas: [], readerEvaluationFiles: [], operationManifestFiles: [], auditFiles: [], researchFiles: [] } as unknown as BookStructure;

beforeEach(() => {
  mocks.complete.mockReset();
  mocks.store = new MemoryBookStore({
    "outline/book.md": serializeOutlineBook({ body: "Mira finds the lie under the harbor.", origin: "author" }),
    "outline/chapters/001.md": serializeOutlineChapter({ number: 1, title: "Arrival", body: "Mira arrives.", origin: "author" }),
  });
});

const context = { route: { kind: "book-outline", bookId: "book" }, book: BOOK, branchReady: true, branch: "main", structure, chapter: null, paragraph: null, title: "Synopsis", summary: "", relevantFiles: [], availableFiles: [], loadedFilePaths: [], noteTargetPath: null };
const pageEnv = { settings: DEFAULT_SETTINGS, book: BOOK, branch: "main", token: "token", structure, context, prompt: "", italian: false, view: null, accountScope: null } as unknown as PageEnv;
const ask = (prompt: string) => runBrainstormPrompt({ prompt, settings: DEFAULT_SETTINGS, book: BOOK, branch: "main", structure, history: [], accountScope: null, scope: scopeById("planning-synopsis")!, pageEnv });

describe("the Brainstorm allowlist and its runner", () => {
  it("names only tools that the runner runs: the Design tools of the Studio and the read-only tools of the catalogue, each of which the runner provides", () => {
    const provided = [...designEnvironmentTools(BRAINSTORM_CATALOGUE, DEFAULT_SETTINGS).map((tool) => tool.id), ...brainstormReadTools(BRAINSTORM_CATALOGUE, DEFAULT_SETTINGS)].sort();
    expect(provided).toEqual([...BRAINSTORM_CATALOGUE].sort());
  });

  it("the read-only tools are exactly these, and none of them writes", () => {
    ensureBuiltinCopilotToolsRegistered();
    expect([...BRAINSTORM_READ_TOOL_IDS].sort()).toEqual(["get-book", "get-chapter", "get-character", "get-faction", "get-item", "get-location", "get-paragraph", "navigate-app", "search-book"]);
    for (const id of BRAINSTORM_READ_TOOL_IDS) expect(copilotToolRegistry.get(id)?.mutatesData, id).toBe(false);
  });

  it("promises no catalogue tool that the runner does not run: no writer, no room, no research, no secret, no meta tool", () => {
    ensureBuiltinCopilotToolsRegistered();
    const runs = new Set([...designEnvironmentTools(BRAINSTORM_CATALOGUE, DEFAULT_SETTINGS).map((tool) => tool.id), ...brainstormReadTools(BRAINSTORM_CATALOGUE, DEFAULT_SETTINGS)]);
    for (const id of BRAINSTORM_CATALOGUE) {
      expect(copilotToolRegistry.get(id), id).toBeDefined();
      expect(runs.has(id), `${id} is run by the runner`).toBe(true);
    }
    for (const id of ["get-secret", "get-timeline-event", "get-body", "get-frontmatter", "tools_of", "deep-research", "ask-provocateurs", "ask-guardians", "answer-from-context", "create-note", "create-chapter", "edit-outline"]) {
      expect(BRAINSTORM_CATALOGUE, id).not.toContain(id);
    }
  });

  it("names, in every capability of a Brainstorm scope, only Brainstorm's own tools or tools of the allowlist", () => {
    const own = new Set<string>(BRAINSTORM_TOOL_IDS as readonly string[]);
    for (const scope of SCOPES.filter((entry) => entry.mode === "brainstorm")) {
      for (const id of toolsOfScope(scope).named) expect(own.has(id) || BRAINSTORM_CATALOGUE.includes(id), `${scope.id}: ${id}`).toBe(true);
    }
  });

  it("runs a read-only tool of the allowlist in the runner: the model reads the book and the next round answers from it", async () => {
    mocks.complete.mockResolvedValueOnce(JSON.stringify({ reply: "Looking.", calls: [{ tool: "get-book" }, { tool: "search-book", args: { query: "harbor" } }] }));
    mocks.complete.mockResolvedValueOnce(JSON.stringify({ reply: "It is a harbor town.", calls: [] }));
    const message = await ask("What is the book about?");
    expect(message.text).toBe("It is a harbor town.");
    const second = JSON.stringify(mocks.complete.mock.calls[1][1]);
    expect(second).toContain("TOOL RESULTS");
    expect(second).toContain("The Glass Harbor");
    expect(second).toContain("No matches found.");
    const system = JSON.stringify(mocks.complete.mock.calls[0][1][0]);
    expect(system).toContain("search-book");
    expect(system).toContain("navigate-app");
  });

  it("a page that a read tool opens is the turn's answer, with its action", async () => {
    mocks.complete.mockResolvedValueOnce(JSON.stringify({ reply: "Opening it.", calls: [{ tool: "navigate-app", args: { target: "reader" } }] }));
    mocks.complete.mockResolvedValueOnce(JSON.stringify({ reply: "", calls: [] }));
    const message = await ask("Take me to the reader");
    expect(message.action).toMatchObject({ kind: "navigate" });
  });

  it("refuses arguments that are not valid, a catalogue tool that Brainstorm does not run, and any writer, and says nothing of it was run", async () => {
    mocks.complete.mockResolvedValueOnce(JSON.stringify({ reply: "Trying.", calls: [{ tool: "get-chapter", args: { chapter: { n: 1 } } }, { tool: "deep-research" }, { tool: "create-chapter" }, { tool: "get-secret" }] }));
    mocks.complete.mockResolvedValueOnce(JSON.stringify({ reply: "I could not.", calls: [] }));
    const message = await ask("Do all of it");
    expect(message.text).toContain("Brainstorming has no «deep-research», «create-chapter», «get-secret»: nothing of it was run.");
    expect(JSON.stringify(mocks.complete.mock.calls[1][1])).toContain("the arguments are not valid");
    expect(message.mutation).toBeUndefined();
  });

  it("without the page environment the runner has none of them", async () => {
    mocks.complete.mockResolvedValueOnce(JSON.stringify({ reply: "Reading.", calls: [{ tool: "get-book" }] }));
    mocks.complete.mockResolvedValueOnce(JSON.stringify({ reply: "No.", calls: [] }));
    const message = await runBrainstormPrompt({ prompt: "Read the book", settings: DEFAULT_SETTINGS, book: BOOK, branch: "main", structure, history: [], accountScope: null, scope: scopeById("planning-synopsis")! });
    expect(message.text).toContain("Brainstorming has no «get-book»");
  });
});
