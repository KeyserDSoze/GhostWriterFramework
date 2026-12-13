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
import { runBrainstormPrompt } from "@/assistant/brainstorm/runner";
import { BRAINSTORM_TOOL_IDS } from "@/assistant/brainstorm/tools";
import { SCOPES, scopeById } from "@/assistant/scopes";
import { BRAINSTORM_CATALOGUE } from "@/assistant/scopes/defs/planning";
import { toolsOfScope } from "@/assistant/scopes/describe";
import { copilotToolRegistry } from "@/assistant/tools/registry";
import { ensureBuiltinCopilotToolsRegistered } from "@/assistant/tools/builtinTools";
import type { BookStructure } from "@/types/book";
import { DEFAULT_SETTINGS, type BookEntry } from "@/types/settings";

// The allowlist of a Brainstorm scope is a promise: every tool it names is a tool the runner runs (the Design tools of the Studio, with their cards), and a tool it does not
// run is not named. The list was once longer than the runner (`search-book`, `get-*`, `navigate-app`…); this test checks the runner, not only the list.

const BOOK: BookEntry = { id: "book", owner: "", repo: "", name: "The Glass Harbor", tokenIndex: null, storageMode: "local-only", localRepositoryId: "repo", activeBranch: "local:repo", addedAt: "2026-11-21T00:00:00.000Z" };
const structure = { title: "The Glass Harbor", description: "A harbor town.", language: "en", owner: "", repo: "", defaultBranch: "main", loadedBranch: "main", chapters: [], characters: [], locations: [], factions: [], items: [], timelines: [], secrets: [], ghostwriters: [], readerPersonas: [], readerEvaluationFiles: [], operationManifestFiles: [], auditFiles: [], researchFiles: [] } as unknown as BookStructure;

beforeEach(() => {
  mocks.complete.mockReset();
  mocks.store = new MemoryBookStore({
    "outline/book.md": serializeOutlineBook({ body: "Mira finds the lie under the harbor.", origin: "author" }),
    "outline/chapters/001.md": serializeOutlineChapter({ number: 1, title: "Arrival", body: "Mira arrives.", origin: "author" }),
  });
});

describe("the Brainstorm allowlist and its runner", () => {
  it("names only tools that the runner runs: the Design tools of the Studio, each of which designEnvironmentTools provides", () => {
    const provided = designEnvironmentTools(BRAINSTORM_CATALOGUE, DEFAULT_SETTINGS).map((tool) => tool.id).sort();
    expect(provided).toEqual([...BRAINSTORM_CATALOGUE].sort());
  });

  it("promises no catalogue tool that reads the book, navigates, asks a room or researches: the runner has none of them", () => {
    ensureBuiltinCopilotToolsRegistered();
    const environment = new Set(designEnvironmentTools(BRAINSTORM_CATALOGUE, DEFAULT_SETTINGS).map((tool) => tool.id));
    for (const id of BRAINSTORM_CATALOGUE) {
      expect(copilotToolRegistry.get(id), id).toBeDefined();
      expect(environment.has(id), `${id} is run by the runner`).toBe(true);
    }
    for (const id of ["search-book", "get-book", "get-character", "get-location", "get-faction", "get-item", "navigate-app", "deep-research", "ask-provocateurs", "ask-guardians", "answer-from-context"]) {
      expect(BRAINSTORM_CATALOGUE, id).not.toContain(id);
    }
  });

  it("names, in every capability of a Brainstorm scope, only Brainstorm's own tools or tools of the allowlist", () => {
    const own = new Set<string>(BRAINSTORM_TOOL_IDS as readonly string[]);
    for (const scope of SCOPES.filter((entry) => entry.mode === "brainstorm")) {
      for (const id of toolsOfScope(scope).named) expect(own.has(id) || BRAINSTORM_CATALOGUE.includes(id), `${scope.id}: ${id}`).toBe(true);
    }
  });

  it("refuses in the runner a catalogue tool that Brainstorm no longer advertises, and says nothing of it was run", async () => {
    mocks.complete.mockResolvedValueOnce(JSON.stringify({ reply: "Searching.", calls: [{ tool: "search-book", args: { query: "harbor" } }, { tool: "navigate-app", args: { target: "reader" } }] }));
    mocks.complete.mockResolvedValueOnce(JSON.stringify({ reply: "I cannot search the book from here.", calls: [] }));
    const message = await runBrainstormPrompt({ prompt: "Search the book for the harbor", settings: DEFAULT_SETTINGS, book: BOOK, branch: "main", structure, history: [], accountScope: null, scope: scopeById("planning-synopsis")! });
    expect(message.text).toContain("Brainstorming has no «search-book», «navigate-app»: nothing of it was run.");
    expect(message.action).toBeUndefined();
  });
});
