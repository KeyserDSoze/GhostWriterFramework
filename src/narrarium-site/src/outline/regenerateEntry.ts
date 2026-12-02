import { requestSynopsisEntry, type AiRequest, type AiResponse, type BookStore, type SynopsisEntryRequest, type SynopsisEntryResult } from "narrarium-engine";
import { createBrowserAi } from "@/autopilot/browserAi";
import { createBrowserBookStore } from "@/autopilot/browserStore";
import type { BookEntry } from "@/types/settings";

/**
 * «Regenerate with a prompt» of one entry of the Synopsis, or of the description of the book (B05), in the web app: the engine's point request to the
 * Brainstormer (`requestSynopsisEntry`) over the book's working copy and the shared AI client (`createBrowserAi`, the router's `brainstormer` capability).
 * It writes one proposal of the Synopsis and, when the author asks, an instruction of the unit; never the entry.
 */
export interface RegenerateHost {
  book: BookEntry;
  branch: string;
  /** The book's store (the tests give a memory one); absent: the working copy in this browser. */
  store?: BookStore;
  /** The AI client (the tests give a fake one); absent: the shared one. */
  ai?: (request: AiRequest) => Promise<AiResponse>;
  language?: string;
  signal?: AbortSignal;
}

export function regenerateSynopsisEntry(host: RegenerateHost, request: SynopsisEntryRequest): Promise<SynopsisEntryResult> {
  const shared = host.ai ? null : createBrowserAi({ usage: () => ({ bookId: host.book.id, bookName: host.book.name }) });
  return requestSynopsisEntry({
    store: host.store ?? createBrowserBookStore(host.book, host.branch),
    ai: host.ai ?? ((call) => shared!.complete({ ...call, ...(host.signal ? { signal: host.signal } : {}) })),
    now: () => new Date(),
    ...(host.language ? { language: host.language } : {}),
    ...(host.signal ? { signal: host.signal } : {}),
  }, request);
}
