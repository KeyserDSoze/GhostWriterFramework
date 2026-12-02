import {
  IDEAS_ARCHIVE_FILE,
  IDEAS_JOURNAL_FILE,
  IdeasMemoryError,
  forgetIdeas,
  ideasAwaitingArchive,
  ideasMemoryCompactionChanges,
  reopenIdea,
  requireIdeasArchive,
  serializeIdeasArchive,
  serializeIdeasJournal,
  setIdeaStatus,
  type BookFileChange,
  type IdeaStatus,
  type IdeaStatusInput,
  type IdeasArchive,
} from "narrarium-engine";
import type { EditorialMemorySnapshot } from "@/memory/memoryData";

/**
 * What a decision of the author does to the memory, as the engine computes it from the files as they were read: the changes to commit (each
 * expecting the file it was made on), what the engine refuses (in its words), or that a file that cannot be read holds it back (never written over).
 */

export type MemoryPlan =
  | { changes: BookFileChange[]; message: string; count: number }
  | { problem: string }
  | { held: "journal" | "archive" };

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isMemoryError(error: unknown): boolean {
  return error instanceof IdeasMemoryError || (typeof error === "object" && error !== null && (error as { name?: unknown }).name === "IdeasMemoryError");
}

function journalChange(snapshot: EditorialMemorySnapshot, content: string): BookFileChange {
  return { path: IDEAS_JOURNAL_FILE, content, expectedHash: snapshot.journalFile?.hash ?? null };
}

/** What the author says with a change of status. */
export interface MemoryStatusInput {
  reason: string;
  /** For `adapted`: the version of the idea that is kept. */
  adaptation?: string;
  /** For `implemented`: what implemented it. */
  changeset?: string;
  candidate?: string;
  /** For `verified`: what shows it is in the book. */
  evidence?: string;
}

/** The author's change of the status of an idea of the journal (`setIdeaStatus`, by the author). */
export function planStatus(snapshot: EditorialMemorySnapshot, id: string, status: IdeaStatus, input: MemoryStatusInput, now: Date): MemoryPlan {
  if (snapshot.journalProblem) return { held: "journal" };
  const raw = snapshot.journalFile?.content ?? null;
  const at = now.toISOString();
  const changeset = input.changeset?.trim();
  const candidate = input.candidate?.trim();
  const evidence = input.evidence?.trim();
  const request: IdeaStatusInput = {
    by: "author",
    reason: input.reason.trim(),
    at,
    ...(status === "adapted" ? { adaptation: input.adaptation?.trim() ?? "" } : {}),
    ...(status === "implemented" ? { implemented_by: { ...(changeset ? { changeset } : {}), ...(candidate ? { candidate } : {}) } } : {}),
    ...(status === "verified" ? { verified_by: { at, by: "author", ...(evidence ? { evidence } : {}) } } : {}),
  };
  const result = setIdeaStatus(raw, id, status, request);
  if ("problem" in result) return { problem: result.problem };
  if (result.content === (raw ?? "")) return { changes: [], message: "", count: 0 };
  return { changes: [journalChange(snapshot, result.content)], message: `Editorial memory: ${status} ${id}`, count: 1 };
}

/** The author reopens a decided idea, of the journal or of the archive (`reopenIdea`): its decision stays in its history. */
export function planReopen(snapshot: EditorialMemorySnapshot, id: string, input: { reason: string; evidence?: string }, now: Date): MemoryPlan {
  if (snapshot.journalProblem) return { held: "journal" };
  const evidence = input.evidence?.trim();
  const result = reopenIdea(snapshot.journalFile?.content ?? null, id, { by: "author", reason: input.reason.trim(), at: now.toISOString(), ...(evidence ? { evidence } : {}) }, snapshot.archive);
  if ("problem" in result) return { problem: result.problem };
  return { changes: [journalChange(snapshot, result.content)], message: `Editorial memory: reopen ${id}`, count: 1 };
}

/**
 * The author forgets ideas (`forgetIdeas`, by the author only): out of the journal and out of the archive, each leaving the mark of its deletion, in
 * one commit. Held back while either file cannot be read: forgetting rewrites both, and neither is ever written over a reading that lost a part.
 */
export function planForget(snapshot: EditorialMemorySnapshot, ids: readonly string[], now: Date): MemoryPlan {
  if (snapshot.journalProblem) return { held: "journal" };
  let archive: IdeasArchive;
  try {
    archive = requireIdeasArchive(snapshot.archiveFile?.content);
  } catch {
    return { held: "archive" };
  }
  let result: ReturnType<typeof forgetIdeas>;
  try {
    result = forgetIdeas({ journal: snapshot.journal, archive }, ids, "author", now);
  } catch (error) {
    return { problem: messageOf(error) };
  }
  if (!result.forgotten.length) return { problem: `There is no idea ${ids.join(", ")} in the memory.` };
  const inJournal = new Set(snapshot.journal.entries.flatMap((entry) => entry.ideas.map((idea) => idea.id)));
  const changes: BookFileChange[] = [];
  if (result.forgotten.some((id) => inJournal.has(id))) changes.push(journalChange(snapshot, serializeIdeasJournal(result.journal)));
  changes.push({ path: IDEAS_ARCHIVE_FILE, content: serializeIdeasArchive(result.archive), expectedHash: snapshot.archiveFile?.hash ?? null });
  return { changes, message: `Editorial memory: forget ${result.forgotten.join(", ")}`, count: result.forgotten.length };
}

/**
 * The decided ideas of consultations past retention, moved to the archive (`ideasMemoryCompactionChanges`): the journal and the archive in one
 * commit, each expecting the file as it was read; nothing when no decision waits.
 */
export function planCompaction(snapshot: EditorialMemorySnapshot, now: Date): MemoryPlan {
  if (snapshot.journalProblem) return { held: "journal" };
  if (snapshot.archiveProblems.length) return { held: "archive" };
  try {
    const changes = ideasMemoryCompactionChanges({ journal: snapshot.journalFile, archive: snapshot.archiveFile }, now);
    return { changes, message: "Editorial memory: archive the decisions of old consultations", count: changes.length ? ideasAwaitingArchive(snapshot.journal, now) : 0 };
  } catch (error) {
    if (isMemoryError(error)) return { held: snapshot.archiveProblems.length ? "archive" : "journal" };
    return { problem: messageOf(error) };
  }
}
