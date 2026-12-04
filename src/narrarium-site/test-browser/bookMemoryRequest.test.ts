import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BOOK_MEMORY_DEBOUNCE_MS, memoryEventFor, requestBookMemoryUpdate } from "@/memory/bookMemoryRequest";
import { useSettingsStore } from "@/store/settingsStore";
import { DEFAULT_SETTINGS, type BookEntry } from "@/types/settings";

vi.mock("@/memory/bookMemoryData", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/memory/bookMemoryData")>()), bookMemoryPorts: () => ({}) }));

// The events of the author outside a run that bring the book memory up to date: which files make an event, and that the request is made once, later, and only with an AI configured.

const BOOK = { id: "book-1", owner: "", repo: "", name: "The Glass Harbor", tokenIndex: null, storageMode: "local-only", addedAt: "2026-12-01T00:00:00.000Z" } as BookEntry;
const withAi = () => useSettingsStore.setState({ settings: { ...DEFAULT_SETTINGS, aiIntegrations: [{ id: "i1" }] as never } });

beforeEach(() => {
  vi.useFakeTimers();
  useSettingsStore.setState({ settings: DEFAULT_SETTINGS });
});
afterEach(() => {
  vi.useRealTimers();
  useSettingsStore.setState({ settings: DEFAULT_SETTINGS });
});

describe("the events that make a memory update", () => {
  it("are the decisions, the drafts of the Synopsis, the description and the Constitution, and nothing else", () => {
    expect(memoryEventFor(["bible/decisions.md"])).toEqual({ kind: "decision-locked" });
    expect(memoryEventFor(["outline/chapters/002.md", "editorial/candidates/synopsis/cand-a.md"])).toEqual({ kind: "synopsis-draft-used" });
    expect(memoryEventFor(["outline/book.md"])).toEqual({ kind: "design-changed" });
    expect(memoryEventFor(["bible/vision.md"])).toEqual({ kind: "design-changed" });
    expect(memoryEventFor(["outline/chapters/002.md", "bible/themes.md", "memory/book.md"])).toBeNull();
  });

  it("are asked once, a few seconds after the last one, for events that come together", async () => {
    withAi();
    const run = vi.fn(async (..._args: unknown[]) => ({ status: "current" as const }));
    requestBookMemoryUpdate(BOOK, "main", { kind: "decision-locked" }, { run: run as never });
    await vi.advanceTimersByTimeAsync(BOOK_MEMORY_DEBOUNCE_MS - 1);
    requestBookMemoryUpdate(BOOK, "main", { kind: "synopsis-draft-used" }, { run: run as never });
    await vi.advanceTimersByTimeAsync(BOOK_MEMORY_DEBOUNCE_MS - 1);
    expect(run).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2);
    expect(run).toHaveBeenCalledTimes(1);
    expect(run.mock.calls[0]?.[1]).toEqual({ kind: "synopsis-draft-used" });
  });

  it("are not asked when no AI is configured on this device, and a failure is never raised", async () => {
    const run = vi.fn(async (..._args: unknown[]) => ({ status: "current" as const }));
    requestBookMemoryUpdate(BOOK, "main", { kind: "decision-locked" }, { run: run as never });
    await vi.advanceTimersByTimeAsync(BOOK_MEMORY_DEBOUNCE_MS + 1);
    expect(run).not.toHaveBeenCalled();
    withAi();
    const failing = vi.fn(async () => { throw new Error("down"); });
    requestBookMemoryUpdate(BOOK, "main", { kind: "decision-locked" }, { run: failing as never });
    await vi.advanceTimersByTimeAsync(BOOK_MEMORY_DEBOUNCE_MS + 1);
    expect(failing).toHaveBeenCalledTimes(1);
  });
});
