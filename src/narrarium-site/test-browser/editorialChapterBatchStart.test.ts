import { beforeEach, describe, expect, it, vi } from "vitest";
import { builtinReaderPersonas, builtinTeamProfiles, readEditorialRun, runStatePath } from "narrarium-engine";
import { MemoryBookStore, seedBookFiles } from "narrarium-engine/testing";

const mocks = vi.hoisted(() => ({ store: null as unknown, runtime: { start: null as unknown, describeError: null as unknown, assertEditorialStartReady: null as unknown } as { start: ReturnType<typeof vi.fn>; describeError: ReturnType<typeof vi.fn>; assertEditorialStartReady: ReturnType<typeof vi.fn> } }));
vi.mock("@/autopilot/loader", () => ({ loadAutopilotRuntime: async () => mocks.runtime }));
vi.mock("@/autopilot/browserStore", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/autopilot/browserStore")>()), createBrowserBookStore: () => mocks.store }));

import { startEditorialRuns } from "@/editorial/runs";
import { chapterBatchRequests, chapterBatchTargets, chosenBatchNumbers } from "@/editorial/chapterBatch";
import { initialRunForm, type EditorialFormContext, type ScopeLabeler } from "@/editorial/form";
import type { BookEntry } from "@/types/settings";

// A loop for each chapter writes one run for each chapter of the Synopsis in the book, all checked by the engine before the first is written, and asks the autopilot once to carry
// them out in the order of the chapters, as the quick loop of several drafts does.

const BOOK: BookEntry = { id: "book-1", owner: "local", repo: "book-1", name: "The Glass Harbor", tokenIndex: null, storageMode: "local-only", addedAt: "2026-11-21T00:00:00.000Z" };
const entry = (number: number, title: string) => ({ number, path: `outline/chapters/${String(number).padStart(3, "0")}.md`, title, body: "What happens.", origin: "author", contentDigest: `d${number}` }) as never;
const CONTEXT: EditorialFormContext = {
  entries: [entry(1, "The Gate"), entry(2, "The Harbour"), entry(3, "The Vault"), entry(4, "The Tower")],
  chapters: [{ number: 9, title: "The Lost Chapter", slug: "009-the-lost-chapter", scenes: [] }],
  team: builtinTeamProfiles("en"),
  readers: builtinReaderPersonas("en"),
  language: "en",
};
const LABELS: ScopeLabeler = { saga: () => "The saga", book: () => "The Synopsis", chapter: (number, title) => `Chapter ${number}: ${title}`, scene: (number, title) => `Scene ${number}: ${title}` };
let store: MemoryBookStore;

const allChapters = () => chosenBatchNumbers("all", [], chapterBatchTargets("chapter-design", CONTEXT));
const requests = (numbers = allChapters(), patch: Partial<ReturnType<typeof initialRunForm>> = {}) => chapterBatchRequests({ ...initialRunForm(CONTEXT, "chapter-design"), scopeKind: "chapter", objective: "Every chapter ends on a question.", ...patch }, numbers, CONTEXT, LABELS);
const runIdsIn = () => [...store.files.keys()].filter((path) => /^editorial\/runs\/[^/]+\/run\.json$/.test(path)).map((path) => /runs\/([^/]+)\//.exec(path)![1]);
const stateOf = (runId: string) => readEditorialRun(store.files.get(runStatePath(runId))!, runStatePath(runId));

beforeEach(() => {
  store = new MemoryBookStore(seedBookFiles());
  mocks.store = store;
  mocks.runtime.start = vi.fn(async () => undefined);
  mocks.runtime.describeError = vi.fn((error: unknown) => (error instanceof Error ? error.message : String(error)));
  mocks.runtime.assertEditorialStartReady = vi.fn(async () => undefined);
});

describe("starting a loop for each chapter", () => {
  it("writes one run for each chapter of the Synopsis, none for a chapter it does not have, then asks the autopilot once to carry them out in the order of the chapters", async () => {
    const started = await startEditorialRuns({ book: BOOK, branch: "main", requests: requests(), now: () => new Date("2026-12-01T09:00:00.000Z") });
    expect(started.problems).toEqual([]);
    expect(started.error).toBeUndefined();
    expect(started.runIds).toHaveLength(4);
    expect(runIdsIn().sort()).toEqual([...started.runIds].sort());
    expect(mocks.runtime.start).toHaveBeenCalledTimes(1);
    expect(mocks.runtime.start).toHaveBeenCalledWith(BOOK.id, { editorial: { runs: started.runIds } }, { signal: expect.any(AbortSignal) });
    const states = started.runIds.map(stateOf);
    expect(states.map((state) => state.config.scope.ref)).toEqual(["chapter:1", "chapter:2", "chapter:3", "chapter:4"]);
    expect(states.map((state) => state.config.scope.label)).toEqual(["Chapter 1: The Gate", "Chapter 2: The Harbour", "Chapter 3: The Vault", "Chapter 4: The Tower"]);
    expect(states.every((state) => state.config.preset === "chapter-design" && state.config.objective === "Every chapter ends on a question." && state.status === "queued")).toBe(true);
    // Every run has the same room, the same rounds, the same limits and what happens to its result.
    const { runId: _a, createdAt: _b, scope: _c, base: _d, dependencies: _e, ...first } = states[0].config;
    for (const state of states) {
      const { runId: _f, createdAt: _g, scope: _h, base: _i, dependencies: _j, ...rest } = state.config;
      expect(rest).toEqual(first);
    }
  });

  it("writes nothing and says why when the engine refuses a request: all are checked before the first is written", async () => {
    const started = await startEditorialRuns({ book: BOOK, branch: "main", requests: requests(allChapters(), { rounds: "99" }) });
    expect(started.runIds).toEqual([]);
    expect(started.problems.join(" ")).toMatch(/rounds/);
    expect(runIdsIn()).toEqual([]);
    expect(mocks.runtime.start).not.toHaveBeenCalled();
  });

  it("leaves the runs in the book when the autopilot refuses to start, with their ids: they can be continued later", async () => {
    mocks.runtime.start = vi.fn(async () => { throw new Error("The autopilot is busy."); });
    const started = await startEditorialRuns({ book: BOOK, branch: "main", requests: requests([2, 3]) });
    expect(started.runIds).toHaveLength(2);
    expect(started.error).toEqual({ kind: "refused", detail: "The autopilot is busy." });
    expect(runIdsIn()).toHaveLength(2);
  });
});
