import {
  WRITING_MAINTENANCE_FILE,
  bookSagaRef,
  consolidateWriting,
  hasDraftProseCandidates,
  listProseCandidates,
  readEditorialRunFromStore,
  listWritingUnits,
  loadBookSnapshot,
  migrateProseCandidates,
  pendingWritingMaintenance,
  readWritingMaintenance,
  refreshWritingMaintenance,
  reopenWriting,
  requestGhostwriterProposal,
  resolveGhostwriter,
  sagaContextProvider,
  writingUnitStates,
  type BookStore,
  type ConsolidationResult,
  type GhostwriterRequest,
  type GhostwriterRequestResult,
  type ProseCandidateMigrationPlan,
  type ResolvedGhostwriter,
  type WritingChapter,
  type WritingMaintenanceItem,
  type WritingMaintenanceRefresh,
  type WritingUnitState,
} from "narrarium-engine";
import { createBrowserAi } from "@/autopilot/browserAi";
import { createBrowserBookStore } from "@/autopilot/browserStore";
import type { BookEntry } from "@/types/settings";

/**
 * The Writing environment's point requests in the web app (B21, B25): the engine's Ghostwriter request (`requestGhostwriterProposal`) over the book's local
 * working copy and the shared AI client (`createBrowserAi`, the router's `ghostwriter` task) — no autopilot, no second prompt of the app's own. What it
 * writes is a proposal, compared and chosen in the prose panel (`ProseDraftsCompare`).
 */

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

/** What the Writing environment shows of a book: every chapter and scene with its three objects, their consolidation, and the refreshes left to do. */
export interface WritingBook {
  chapters: WritingChapter[];
  /** The state of each unit, by its ref (`chapter:…`, `scene:…`). */
  states: Map<string, WritingUnitState>;
  maintenance: WritingMaintenanceItem[];
  /** `editorial/maintenance.yml` cannot be read (it is never written over). */
  maintenanceUnreadable: boolean;
}

/** Reads the Writing of a book from its local working copy (the engine's `listWritingUnits`, `writingUnitStates`, the pending refreshes). */
export async function loadWritingBook(input: { book: BookEntry; branch: string }): Promise<WritingBook> {
  const store = createBrowserBookStore(input.book, input.branch);
  const snapshot = await loadBookSnapshot(store);
  const chapters = await listWritingUnits(store, { snapshot });
  const states = await writingUnitStates(store, { snapshot, units: chapters });
  const record = await store.read(WRITING_MAINTENANCE_FILE);
  return {
    chapters,
    states: new Map(states.map((state) => [state.ref, state])),
    maintenance: pendingWritingMaintenance(record?.content),
    maintenanceUnreadable: Boolean(record && readWritingMaintenance(record.content) === null),
  };
}

/** Consolidates units of the Writing as the author saw them (`expected`: ref → fingerprint): the engine's `consolidateWriting`, one local commit. */
export function consolidateWritingUnits(input: { book: BookEntry; branch: string; refs: readonly string[]; expected?: Readonly<Record<string, string>> }): Promise<ConsolidationResult> {
  return consolidateWriting(createBrowserBookStore(input.book, input.branch), { refs: input.refs, ...(input.expected ? { expected: input.expected } : {}), now: new Date() });
}

/** Reopens units of the Writing (only the ledger: the prose, its draft and its Script stay as they are). */
export function reopenWritingUnits(input: { book: BookEntry; branch: string; refs: readonly string[] }): Promise<ConsolidationResult> {
  return reopenWriting(createBrowserBookStore(input.book, input.branch), { refs: input.refs, now: new Date() });
}

/** Refreshes what used proposals left (summaries, resumes, plot) through the shared AI client: the engine's `refreshWritingMaintenance`. */
export function refreshWritingBook(input: { book: BookEntry; branch: string; language?: string; signal?: AbortSignal }): Promise<WritingMaintenanceRefresh> {
  const store = createBrowserBookStore(input.book, input.branch);
  const ai = createBrowserAi({ usage: () => ({ bookId: input.book.id, bookName: input.book.name }) });
  return refreshWritingMaintenance({
    store,
    ai: (request) => ai.complete({ ...request, ...(input.signal ? { signal: input.signal } : {}) }),
    now: () => new Date(),
    bookMemory: true,
    ...(input.language ? { language: input.language } : {}),
    ...(input.signal ? { signal: input.signal } : {}),
  });
}

/** What the readers and the Director voted on a version of a chapter's prose, read from the squad run that made it. */
export interface WritingVote {
  id: string;
  created_at: string;
  origin: string;
  status: string;
  /** The run that made it; none for the Ghostwriter alone (no vote). */
  run?: string;
  score: { readers: { average: number | null; votes: number; target?: number; round: number } | null; director: number | null } | null;
}

/** The proposals of a chapter's prose with the vote of the run that made each (`null`: no run, or nobody voted), newest first. Reads the book; writes nothing. */
export async function loadWritingVotes(input: { book: BookEntry; branch: string; chapter: string }): Promise<WritingVote[]> {
  const store = createBrowserBookStore(input.book, input.branch);
  const paths = (await store.list()).map((entry) => entry.path).filter((path) => /^editorial\/candidates\/prose\/[^/]+\/candidate\.md$/.test(path));
  const files = store.readMany ? await store.readMany(paths) : (await Promise.all(paths.map((path) => store.read(path)))).filter((file): file is NonNullable<typeof file> => Boolean(file));
  const { candidates } = listProseCandidates(files, input.chapter);
  const { scriptRunScore } = await import("narrarium-engine/script");
  const votes = await Promise.all(candidates.map(async (candidate): Promise<WritingVote> => {
    let score: WritingVote["score"] = null;
    if (candidate.run) {
      try {
        const read = await readEditorialRunFromStore(store, candidate.run);
        const found = read ? scriptRunScore(read.state, candidate.round) : null;
        score = found ? { readers: found.readers, director: found.director } : null;
      } catch {
        score = null;
      }
    }
    return { id: candidate.id, created_at: candidate.created_at, origin: candidate.origin, status: candidate.status, ...(candidate.run ? { run: candidate.run } : {}), score };
  }));
  return votes.sort((left, right) => right.created_at.localeCompare(left.created_at));
}
