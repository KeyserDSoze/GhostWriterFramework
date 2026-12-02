import {
  bookSagaRef,
  hasDraftProseCandidates,
  loadBookSnapshot,
  migrateProseCandidates,
  requestGhostwriterProposal,
  resolveGhostwriter,
  sagaContextProvider,
  type BookStore,
  type GhostwriterRequest,
  type GhostwriterRequestResult,
  type ProseCandidateMigrationPlan,
  type ResolvedGhostwriter,
  type WritingScriptPort,
} from "narrarium-engine";
import { createBrowserAi } from "@/autopilot/browserAi";
import { createBrowserBookStore } from "@/autopilot/browserStore";
import type { BookEntry } from "@/types/settings";

/**
 * The Writing environment's point requests in the web app (B21, B25): the engine's Ghostwriter request (`requestGhostwriterProposal`) over the book's local
 * working copy and the shared AI client (`createBrowserAi`, the router's `ghostwriter` task) — no autopilot, no second prompt of the app's own. What it
 * writes is a proposal, compared and chosen in the prose panel (`ProseDraftsCompare`).
 */

/**
 * The Script of a scene as the Scripting makes it safe for the Ghostwriter (WS6's safe writing context: never the writer-only truths). The seam stays empty
 * until that context exists: a request from the Script is then refused with its reason, and no raw Script file is ever sent.
 */
export const ghostwriterScriptSource: WritingScriptPort | undefined = undefined;

/** Whether a request from the Script can be made here (the Scripting's safe context is there). */
export function canWriteFromScript(): boolean {
  return ghostwriterScriptSource !== undefined;
}

/** Asks the Ghostwriter for a proposal of the book's chapter (see the engine's `requestGhostwriterProposal`), each reply committed as it arrives. */
export async function runGhostwriterRequest(input: {
  book: BookEntry;
  branch: string;
  request: GhostwriterRequest;
  language?: string;
  signal?: AbortSignal;
  onScene?: (event: { slot: string; index: number; total: number; status: "writing" | "done" | "failed" }) => void;
}): Promise<GhostwriterRequestResult> {
  const store = createBrowserBookStore(input.book, input.branch);
  const ai = createBrowserAi({ usage: () => ({ bookId: input.book.id, bookName: input.book.name }) });
  return requestGhostwriterProposal({
    store,
    ai: (request) => ai.complete({ ...request, ...(input.signal ? { signal: input.signal } : {}) }),
    now: () => new Date(),
    ...(input.language ? { language: input.language } : {}),
    ...(input.signal ? { signal: input.signal } : {}),
    ...(ghostwriterScriptSource ? { script: ghostwriterScriptSource } : {}),
    saga: () => sagaOf(store),
    ...(input.onScene ? { onScene: input.onScene } : {}),
  }, input.request);
}

/**
 * The saga of the book as the Ghostwriter is told it: the same provider the editorial runs of this browser use (`sagaContextProvider`: only a saga of this
 * library, opened from its working copy on this device, whose manifest is the one the book names; never guessed), asked for the Ghostwriter's role. The
 * provider reads only the book's snapshot and the role of the reader.
 */
async function sagaOf(store: BookStore): Promise<string> {
  // A book that belongs to no saga has nothing to tell: the snapshot is read only for one that does.
  if (!bookSagaRef((await store.read("book.md"))?.content)) return "";
  let members: ReadonlySet<string> = new Set();
  const provider = sagaContextProvider({
    bookStore: store,
    allowedBooks: () => members,
    sagaStore: async (ref) => {
      const { openSagaByRef } = await import("@/saga/sagaOpen");
      const opened = await openSagaByRef(ref);
      if (!opened) return null;
      members = new Set(opened.manifest.books.map((volume) => volume.ref.replace(/^book:/, "")));
      return opened.store;
    },
  });
  const input = { snapshot: await loadBookSnapshot(store), role: "ghostwriter" } as Parameters<typeof provider>[0];
  return provider(input);
}

/** The Ghostwriter the shared order gives a chapter or a scene (the author's pick first, when there is one), with the level that chose it. */
export function resolveWritingGhostwriter(input: { book: BookEntry; branch: string; chapter: string; scene?: string; request?: string }): Promise<ResolvedGhostwriter> {
  return resolveGhostwriter(createBrowserBookStore(input.book, input.branch), { chapter: input.chapter, ...(input.scene ? { scene: input.scene } : {}), ...(input.request ? { request: input.request } : {}) });
}

/** Whether the working drafts of a chapter (or of the book) still hold proposals of the previous engine, to move out of them. */
export function hasProposalsInDrafts(input: { book: BookEntry; branch: string; chapter?: string }): Promise<boolean> {
  return hasDraftProseCandidates(createBrowserBookStore(input.book, input.branch), input.chapter);
}

/** Moves them out (one commit, idempotent): the drafts go back to the author, the proposals to their own folders. */
export function moveProposalsOutOfDrafts(input: { book: BookEntry; branch: string; chapter?: string; language?: string }): Promise<ProseCandidateMigrationPlan & { revision?: string }> {
  return migrateProseCandidates(createBrowserBookStore(input.book, input.branch), { now: new Date(), ...(input.chapter ? { chapter: input.chapter } : {}), ...(input.language ? { language: input.language } : {}) });
}
