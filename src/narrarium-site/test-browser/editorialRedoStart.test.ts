import { beforeEach, describe, expect, it, vi } from "vitest";
import { builtinReaderPersonas, builtinTeamProfiles, readEditorialRun, resolveEditorialConfig, runStatePath, type EditorialRunRequest } from "narrarium-engine";
import { MemoryBookStore, seedBookFiles } from "narrarium-engine/testing";

const mocks = vi.hoisted(() => ({ store: null as unknown, runtime: { start: null as unknown, describeError: null as unknown, assertEditorialStartReady: null as unknown } as { start: ReturnType<typeof vi.fn>; describeError: ReturnType<typeof vi.fn>; assertEditorialStartReady: ReturnType<typeof vi.fn> } }));
vi.mock("@/autopilot/loader", () => ({ loadAutopilotRuntime: async () => mocks.runtime }));
vi.mock("@/autopilot/browserStore", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/autopilot/browserStore")>()), createBrowserBookStore: () => mocks.store }));

import { startEditorialRuns } from "@/editorial/runs";
import { type EditorialFormContext, type ScopeLabeler } from "@/editorial/form";
import { redoForm, redoRequests } from "@/editorial/redoLoop";
import type { BookEntry } from "@/types/settings";

// «Redo the loop» for several chapters starts one run for each, all in the book first, and asks the autopilot once to carry them out one after the other.

const BOOK: BookEntry = { id: "book-1", owner: "local", repo: "book-1", name: "The Glass Harbor", tokenIndex: null, storageMode: "local-only", addedAt: "2026-11-21T00:00:00.000Z" };
const entry = (number: number, title: string) => ({ number, path: `outline/chapters/${String(number).padStart(3, "0")}.md`, title, body: "What happens.", origin: "author", contentDigest: `d${number}` }) as never;
const CONTEXT: EditorialFormContext = { entries: [entry(1, "The Gate"), entry(2, "The Harbour"), entry(3, "The Vault")], chapters: [], team: builtinTeamProfiles("en"), readers: builtinReaderPersonas("en"), language: "en" };
const LABELS: ScopeLabeler = { saga: () => "The saga", book: () => "The Synopsis", chapter: (number, title) => `Chapter ${number}: ${title}`, scene: (number, title) => `Scene ${number}: ${title}` };
let store: MemoryBookStore;

function requests(count: number): EditorialRunRequest[] {
  const targets = [1, 2, 3].slice(0, count).map((number) => ({ kind: "entry" as const, number }));
  return redoRequests(redoForm(null, CONTEXT, targets[0]), targets, CONTEXT, LABELS);
}

beforeEach(() => {
  store = new MemoryBookStore(seedBookFiles());
  mocks.store = store;
  mocks.runtime.start = vi.fn(async () => undefined);
  mocks.runtime.describeError = vi.fn((error: unknown) => (error instanceof Error ? error.message : String(error)));
  mocks.runtime.assertEditorialStartReady = vi.fn(async () => undefined);
});

const runIdsIn = () => [...store.files.keys()].filter((path) => /^editorial\/runs\/[^/]+\/run\.json$/.test(path)).map((path) => /runs\/([^/]+)\//.exec(path)![1]);

describe("starting the runs of a quick loop", () => {
  it("writes one run for each request in the book, then asks the autopilot once to carry them out in this order", async () => {
    const started = await startEditorialRuns({ book: BOOK, branch: "main", requests: requests(3), now: () => new Date("2026-12-01T09:00:00.000Z") });
    expect(started.problems).toEqual([]);
    expect(started.error).toBeUndefined();
    expect(started.runIds).toHaveLength(3);
    expect(runIdsIn().sort()).toEqual([...started.runIds].sort());
    expect(mocks.runtime.start).toHaveBeenCalledTimes(1);
    expect(mocks.runtime.start).toHaveBeenCalledWith(BOOK.id, { editorial: { runs: started.runIds } }, { signal: expect.any(AbortSignal) });
    const scopes = started.runIds.map((runId) => readEditorialRun(store.files.get(runStatePath(runId))!, runStatePath(runId)).config.scope.ref);
    expect(scopes).toEqual(["chapter:1", "chapter:2", "chapter:3"]);
  });

  it("writes nothing and says why when the engine refuses a request: all are checked before the first is written", async () => {
    const bad = requests(2).map((request, index) => (index === 1 ? { ...request, rounds: { count: 99, mode: "exact" as const } } : request));
    expect(resolveEditorialConfig({ request: bad[1], runId: "run-xxxxxxxx", now: "2026-12-01T09:00:00.000Z", createdBy: "author" }).problems.length).toBeGreaterThan(0);
    const started = await startEditorialRuns({ book: BOOK, branch: "main", requests: bad });
    expect(started.runIds).toEqual([]);
    expect(started.problems.join(" ")).toMatch(/rounds/);
    expect(runIdsIn()).toEqual([]);
    expect(mocks.runtime.start).not.toHaveBeenCalled();
  });

  it("leaves the runs in the book when the autopilot refuses to start, and says so with their ids: they can be continued later", async () => {
    mocks.runtime.start = vi.fn(async () => { throw new Error("The autopilot is busy."); });
    const started = await startEditorialRuns({ book: BOOK, branch: "main", requests: requests(2) });
    expect(started.runIds).toHaveLength(2);
    expect(started.error).toEqual({ kind: "refused", detail: "The autopilot is busy." });
    expect(runIdsIn()).toHaveLength(2);
  });

  it("checks a personal server before writing any batch, so an old server leaves no saved runs", async () => {
    mocks.runtime.assertEditorialStartReady = vi.fn(async () => { throw new Error("Update the personal server first."); });
    const started = await startEditorialRuns({ book: BOOK, branch: "main", requests: requests(3) });
    expect(started).toEqual({ runIds: [], problems: [], error: { kind: "failed", detail: "Update the personal server first." } });
    expect(runIdsIn()).toEqual([]);
    expect(mocks.runtime.start).not.toHaveBeenCalled();
  });

  it("times out with actionable state after saving all runs, and does not start the batch twice", async () => {
    mocks.runtime.start = vi.fn(async (_bookId, _options, control: { signal: AbortSignal }) => new Promise<never>((_resolve, reject) => control.signal.addEventListener("abort", () => reject(control.signal.reason), { once: true })));
    const started = await startEditorialRuns({ book: BOOK, branch: "main", requests: requests(3), timeoutMs: 10 });
    expect(started.runIds).toHaveLength(3);
    expect(started.error).toEqual({ kind: "timeout" });
    expect(mocks.runtime.start).toHaveBeenCalledTimes(1);
    expect(runIdsIn()).toHaveLength(3);
  });

  it("does nothing for no request", async () => {
    expect(await startEditorialRuns({ book: BOOK, branch: "main", requests: [] })).toEqual({ runIds: [], problems: [] });
    expect(mocks.runtime.start).not.toHaveBeenCalled();
  });
});
