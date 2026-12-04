import { updateBookMemory, type MemoryEvent } from "narrarium-engine";
import { bookMemoryPorts } from "@/memory/bookMemoryData";
import { useSettingsStore } from "@/store/settingsStore";
import type { BookEntry } from "@/types/settings";

/**
 * The book memory is always on: the engine brings it up to date after the events of a run (the autopilot, the refresh of the summaries) by itself, and this module does the same for
 * the events the author makes in the app outside a run: a decision locked in the Bible, a draft of the Synopsis used, the description or the Constitution changed. The engine reads what is
 * stale by hash, so asking after an event that changed nothing it is made from costs no call. Asked a few seconds after the last event of the book, once; never blocks, never says a failure
 * (it is in the log of the memory); and not at all when no AI is configured on this device.
 */

export const BOOK_MEMORY_DEBOUNCE_MS = 4_000;

/** The files whose change is an event of the memory: the decisions, the Constitution, the description of the book, and the drafts of the Synopsis (used or not). */
export function memoryEventFor(paths: readonly string[]): MemoryEvent | null {
  if (paths.includes("bible/decisions.md")) return { kind: "decision-locked" };
  if (paths.some((path) => path.startsWith("editorial/candidates/synopsis/"))) return { kind: "synopsis-draft-used" };
  if (paths.includes("outline/book.md") || paths.includes("bible/vision.md")) return { kind: "design-changed" };
  return null;
}

const pending = new Map<string, ReturnType<typeof setTimeout>>();

export interface BookMemoryRequestOptions {
  delayMs?: number;
  /** The update to run: the engine's; replaced in tests. */
  run?: typeof updateBookMemory;
}

/** Asks for an update of the memory of the book after `event`, after the delay, once for the events that come together. */
export function requestBookMemoryUpdate(book: BookEntry, branch: string, event: MemoryEvent, options: BookMemoryRequestOptions = {}): void {
  if (useSettingsStore.getState().settings.aiIntegrations.length === 0) return;
  const key = `${book.id}:${branch}`;
  const earlier = pending.get(key);
  if (earlier) clearTimeout(earlier);
  const run = options.run ?? updateBookMemory;
  const timer = setTimeout(() => {
    pending.delete(key);
    void Promise.resolve().then(() => run(bookMemoryPorts(book, branch), event)).catch(() => undefined);
  }, options.delayMs ?? BOOK_MEMORY_DEBOUNCE_MS);
  pending.set(key, timer);
}

/** What a commit of the Design asks of the memory: its event, when the commit changed what the memory is made from. */
export function noteBookCommit(book: BookEntry, branch: string, paths: readonly string[]): void {
  const event = memoryEventFor(paths);
  if (event) requestBookMemoryUpdate(book, branch, event);
}
