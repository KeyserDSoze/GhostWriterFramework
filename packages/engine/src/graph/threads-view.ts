import { BIBLE_TEXT_MAX_CHARS, BIBLE_THREADS_FILE, readBibleThreads, serializeBibleThreads, type BibleThread, type BibleThreads, type ThreadPoint } from "../book/bible.js";
import { FrontmatterError } from "../markdown/frontmatter.js";
import { clipText } from "../util/text.js";
import {
  NARRATIVE_THREADS_SCHEMA_VERSION,
  bibleThreadsFromNarrative,
  newThreadPoint,
  readNarrativeThreads,
  requireNarrativeThreads,
  serializeNarrativeThreads,
  threadV1MirrorPoints,
  type NarrativeThread,
  type NarrativeThreadPoint,
  type NarrativeThreadStatus,
} from "./threads.js";

/**
 * The threads as the code written for version 1 reads and edits them — one setup, one payoff, `open`/`paid`/`dropped` —, over a file of
 * version 1 or 2. A version 1 file is read and written exactly as before (no silent upgrade). A version 2 file is shown through its mirrors, and an
 * edit of that view changes only what the view shows: the title, the status (a status of version 2 that the view calls the same is kept), the
 * point the setup or the payoff mirrors (moved, rewritten, or abandoned when the view removes it — never deleted); every other point, its
 * evidence, the kinds, the refs and the keys the engine does not know stay as they are. A new thread of the view becomes a thread of version 2
 * as the migration makes it (the same stable point ids).
 */

/** The view of `bible/threads.md`, from a file of version 1 or 2, and what could not be read of it (in English). */
export function readThreadsView(content: string | null | undefined): { value: BibleThreads; problems: string[] } {
  const reading = readNarrativeThreads(content);
  if (reading.value.schemaVersion < NARRATIVE_THREADS_SCHEMA_VERSION) return readBibleThreads(content);
  return { value: { threads: bibleThreadsFromNarrative(reading.value), notes: reading.value.notes }, problems: reading.problems };
}

/** The view as a constraint: a file with a problem is refused, never read as a shorter list. */
export function requireThreadsView(content: string | null | undefined, language?: string): BibleThreads {
  const reading = readThreadsView(content);
  if (reading.problems.length) throw new FrontmatterError(BIBLE_THREADS_FILE, reading.problems.join("; "), undefined, language);
  return reading.value;
}

function sameNote(left: string | undefined, right: string | undefined): boolean {
  return clipText(left ?? "", BIBLE_TEXT_MAX_CHARS).trim() === clipText(right ?? "", BIBLE_TEXT_MAX_CHARS).trim();
}

function statusFromView(view: BibleThread["status"], current: NarrativeThreadStatus): NarrativeThreadStatus {
  if (view === "paid") return "resolved";
  if (view === "dropped") return "dropped";
  return current === "open" || current === "active" || current === "deferred" ? current : "open";
}

/** One end of the view (the setup or the payoff) applied to the thread's points. */
function applyEnd(points: NarrativeThreadPoint[], mirror: { chapter: number; point: NarrativeThreadPoint } | undefined, view: ThreadPoint | undefined, role: "setup" | "payoff"): NarrativeThreadPoint[] {
  if (!view) {
    // The view removed it: the point it showed is abandoned, kept with its history.
    return mirror ? points.map((point) => (point.id === mirror.point.id ? { ...point, designStatus: "abandoned" as const } : point)) : points;
  }
  if (mirror && mirror.chapter === view.chapter && sameNote(mirror.point.instruction, view.note)) return points;
  if (!mirror) return [...points, newThreadPoint({ role, target: `chapter:${view.chapter}`, instruction: view.note ?? "" })];
  return points.map((point) => {
    if (point.id !== mirror.point.id) return point;
    const moved = mirror.chapter !== view.chapter;
    return {
      ...point,
      ...(moved ? { target: `chapter:${view.chapter}`, proseStatus: point.proseStatus === "not_written" ? point.proseStatus : ("to_verify" as const) } : {}),
      instruction: sameNote(point.instruction, view.note) ? point.instruction : (view.note ?? "").trim(),
    };
  });
}

function applyView(current: NarrativeThread, view: BibleThread): NarrativeThread {
  const mirrors = threadV1MirrorPoints(current);
  let points = applyEnd(current.points, mirrors.setup, view.setup, "setup");
  points = applyEnd(points, mirrors.payoff, view.payoff, "payoff");
  return { ...current, title: view.title.trim() || current.title, status: statusFromView(view.status, current.status), points };
}

/**
 * `bible/threads.md` with the threads of the view: a file of version 1 is written as version 1 (`serializeBibleThreads`), a file of version 2 as
 * version 2 with only what the view changed (see the module). A file that cannot be trusted is never rewritten.
 */
export function serializeThreadsView(value: Partial<BibleThreads>, existing?: string | null): string {
  const reading = readNarrativeThreads(existing);
  if (reading.value.schemaVersion < NARRATIVE_THREADS_SCHEMA_VERSION) return serializeBibleThreads(value, existing);
  const current = requireNarrativeThreads(existing);
  const known = new Map(current.threads.map((thread) => [thread.id, thread]));
  const fresh = (value.threads ?? []).filter((thread) => !known.has(thread.id));
  const made = fresh.length ? new Map(requireNarrativeThreads(serializeBibleThreads({ threads: fresh })).threads.map((thread) => [thread.id, thread])) : new Map<string, NarrativeThread>();
  const threads = (value.threads ?? []).flatMap((thread) => {
    const old = known.get(thread.id);
    if (old) return [applyView(old, thread)];
    const created = made.get(thread.id);
    return created ? [created] : [];
  });
  return serializeNarrativeThreads({ threads, notes: value.notes ?? current.notes }, existing);
}
