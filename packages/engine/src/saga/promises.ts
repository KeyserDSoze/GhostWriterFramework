import { readRef } from "../refs/refs.js";
import { isItalian } from "../util/text.js";
import { sagaBooksInOrder, sagaBookUid, type SagaManifest } from "./manifest.js";

/**
 * What an open promise means at the end of a volume of a saga. A book on its own must pay off what it plants; a volume of a saga may leave a thread for
 * a later volume. From a minimal shape of the threads (the narrative graph keeps the full one), each open thread of a volume is:
 *
 * - `deferred_to_later_book`: it is expected to resolve, or it is paid off, in a later volume in READING order: not an error at the end of this one;
 * - `must_close_here`: it is expected in this volume, or paid off in it, or it is overdue (expected or paid in an earlier volume and still open), or it
 *   has no expectation and this is the last volume (a book without a saga is its own last volume);
 * - `intentional_open`: left open on purpose;
 * - `forgotten`: no payoff, no expectation, and volumes still to come: a warning, not an error.
 */

/** A point of a thread: its role (`setup`, `payoff`…) and what it points to (`book:<uid>/chapter:…`; a reference without a book is in the volume classified). */
export interface SagaThreadPoint {
  role: string;
  target: string;
}

/** A thread as the classification needs it. */
export interface SagaThreadInput {
  id: string;
  title: string;
  /** `open`, or a closed status (`paid`, `closed`, `resolved`, `dropped`…). */
  status: string;
  kind?: string;
  /** The volume it is expected to resolve in (`book:<uid>`, or the uid). */
  expected_resolution?: { book?: string } | null;
  outcome?: string;
  intentional_open?: boolean;
  points: readonly SagaThreadPoint[];
}

/** What an open thread is at the end of a volume (see the comment of this module). */
export type SagaPromiseClass = "deferred_to_later_book" | "must_close_here" | "intentional_open" | "forgotten";

/** Why a thread has its class. */
export type SagaPromiseReason =
  | "intentional"
  | "expected_later"
  | "expected_here"
  | "expected_earlier"
  | "payoff_later"
  | "payoff_here"
  | "payoff_earlier"
  | "last_volume"
  | "standalone"
  | "no_payoff";

/** An open thread of the volume, classified. */
export interface SagaPromiseClassification {
  id: string;
  title: string;
  kind?: string;
  /** The thread's own `outcome`, carried as it was given. */
  outcome?: string;
  class: SagaPromiseClass;
  reason: SagaPromiseReason;
  /** The uid of the volume the class depends on (where it is expected, or paid off). */
  book?: string;
  /** What it is if still open at the end of the volume: `error` (it must close here), `warning` (forgotten), `none`. */
  severity: "none" | "warning" | "error";
}

/** How many open threads of the volume are in each class, and where the volume stands in the saga. */
export interface SagaPromiseSummary {
  /** Open threads classified. */
  total: number;
  /** Threads not open, left out. */
  closed: number;
  deferredToLaterBook: number;
  mustCloseHere: number;
  intentionalOpen: number;
  forgotten: number;
  /** Whether the volume is the last in reading order (a book without a saga is). */
  lastVolume: boolean;
  /** A book without a saga: nothing is deferred, as before. */
  legacy: boolean;
}

/** The open threads of a volume classified, with the summary and what could not be classified. */
export interface SagaPromisesResult {
  items: SagaPromiseClassification[];
  summary: SagaPromiseSummary;
  /** In English: threads that cannot be read, expectations that name no volume of the saga. */
  problems: string[];
}

/** The statuses of a thread that is no longer open. */
export const SAGA_CLOSED_THREAD_STATUSES = Object.freeze(["paid", "closed", "resolved", "dropped", "abandoned", "fulfilled", "broken", "cancelled", "done"] as const);
/** The roles of a point that pays a thread off. */
export const SAGA_PAYOFF_ROLES = Object.freeze(["payoff", "resolution", "close", "closure", "fulfillment"] as const);

/** The uid of the book a thread's point is in: its `book:` scope, else the volume classified; `undefined` for a saga-level point or a broken reference. */
function pointBook(target: unknown, bookUid: string | undefined): string | undefined {
  const ref = readRef(target).ref;
  if (!ref) return undefined;
  if (!ref.scope) return bookUid;
  return ref.scope.kind === "book" ? ref.scope.id : undefined;
}

/** The uid of the volume an expectation names (`book:<uid>`, a reference into it, or the uid). */
function expectedBook(value: unknown): string | undefined {
  if (typeof value !== "string" || !value.trim()) return undefined;
  const uid = sagaBookUid(value);
  if (uid) return uid;
  const ref = readRef(value).ref;
  return ref?.scope?.kind === "book" ? ref.scope.id : undefined;
}

/** Where a thread is anchored: the volume of each point (`undefined`: the saga, or a reference that cannot be read) and the volume it is expected in. */
export function sagaThreadAnchors(thread: SagaThreadInput, bookUid: string | undefined): { points: Array<SagaThreadPoint & { book?: string }>; expected?: string } {
  const points = (Array.isArray(thread.points) ? thread.points : []).map((point) => {
    const book = pointBook(point?.target, bookUid);
    return { role: typeof point?.role === "string" ? point.role : "", target: typeof point?.target === "string" ? point.target : "", ...(book ? { book } : {}) };
  });
  const expected = expectedBook(thread.expected_resolution?.book);
  return { points, ...(expected ? { expected } : {}) };
}

function isOpen(thread: SagaThreadInput): boolean {
  const status = typeof thread.status === "string" ? thread.status.trim().toLowerCase() : "";
  return !(SAGA_CLOSED_THREAD_STATUSES as readonly string[]).includes(status);
}

function severityOf(kind: SagaPromiseClass): SagaPromiseClassification["severity"] {
  return kind === "must_close_here" ? "error" : kind === "forgotten" ? "warning" : "none";
}

/**
 * The open threads of a volume (`bookUid`) classified against its saga (`manifest`, `null` for a book without one). The order is the reading order:
 * a thread expected in a prequel listed later is deferred, one expected in a volume already read is overdue.
 */
export function classifySagaPromises(threads: readonly SagaThreadInput[], context: { bookUid?: string | null; manifest?: SagaManifest | null }): SagaPromisesResult {
  const problems: string[] = [];
  const manifest = context.manifest ?? null;
  const sagaRef = manifest ? `saga:${manifest.uid}` : "";
  const bookUid = typeof context.bookUid === "string" ? sagaBookUid(context.bookUid) ?? undefined : undefined;
  const order = manifest ? sagaBooksInOrder(manifest, "reading").map((book) => sagaBookUid(book.ref)) : [];
  const here = bookUid ? order.indexOf(bookUid) : -1;
  if (manifest && here < 0) problems.push(`${bookUid ? `book:${bookUid}` : "the book"} is not a volume of ${sagaRef}: its threads are classified as those of a book on its own`);
  const standalone = !manifest || here < 0;
  const lastVolume = standalone || here === order.length - 1;
  const items: SagaPromiseClassification[] = [];
  const seen = new Set<string>();
  let closed = 0;
  for (const thread of threads) {
    const id = typeof thread?.id === "string" ? thread.id.trim() : "";
    if (!id || typeof thread.title !== "string") {
      problems.push(`a thread has no ${id ? "title" : "id"}: it is not classified`);
      continue;
    }
    if (seen.has(id)) {
      problems.push(`the thread ${id} appears twice: the second is not classified`);
      continue;
    }
    seen.add(id);
    if (!isOpen(thread)) {
      closed += 1;
      continue;
    }
    const outcome = typeof thread.outcome === "string" ? thread.outcome.trim() : "";
    const base = { id, title: thread.title.trim(), ...(typeof thread.kind === "string" && thread.kind.trim() ? { kind: thread.kind.trim() } : {}), ...(outcome ? { outcome } : {}) };
    const classify = (kind: SagaPromiseClass, reason: SagaPromiseReason, book?: string) => items.push({ ...base, class: kind, reason, ...(book ? { book } : {}), severity: severityOf(kind) });
    if (thread.intentional_open === true) {
      classify("intentional_open", "intentional");
      continue;
    }
    if (standalone) {
      classify("must_close_here", "standalone");
      continue;
    }
    const anchors = sagaThreadAnchors(thread, bookUid);
    if (anchors.expected !== undefined) {
      const at = order.indexOf(anchors.expected);
      if (at < 0) problems.push(`the thread ${id} is expected in book:${anchors.expected}, which is not a volume of ${sagaRef}`);
      else {
        if (at > here) classify("deferred_to_later_book", "expected_later", anchors.expected);
        else if (at === here) classify("must_close_here", "expected_here", anchors.expected);
        else classify("must_close_here", "expected_earlier", anchors.expected);
        continue;
      }
    }
    const payoffs = anchors.points.filter((point) => (SAGA_PAYOFF_ROLES as readonly string[]).includes(point.role.trim().toLowerCase()) && point.book !== undefined);
    const places = payoffs.map((point) => ({ book: point.book as string, at: order.indexOf(point.book as string) })).filter((place) => place.at >= 0);
    for (const point of payoffs) if (order.indexOf(point.book as string) < 0) problems.push(`the thread ${id} is paid off in book:${point.book}, which is not a volume of ${sagaRef}`);
    const paidHere = places.find((place) => place.at === here);
    const paidLater = places.filter((place) => place.at > here).sort((left, right) => left.at - right.at)[0];
    const paidEarlier = places.find((place) => place.at < here);
    if (paidHere) classify("must_close_here", "payoff_here", paidHere.book);
    else if (paidLater) classify("deferred_to_later_book", "payoff_later", paidLater.book);
    else if (paidEarlier) classify("must_close_here", "payoff_earlier", paidEarlier.book);
    else if (lastVolume) classify("must_close_here", "last_volume");
    else classify("forgotten", "no_payoff");
  }
  const count = (kind: SagaPromiseClass) => items.filter((item) => item.class === kind).length;
  return {
    items,
    summary: {
      total: items.length,
      closed,
      deferredToLaterBook: count("deferred_to_later_book"),
      mustCloseHere: count("must_close_here"),
      intentionalOpen: count("intentional_open"),
      forgotten: count("forgotten"),
      lastVolume,
      legacy: !manifest,
    },
    problems,
  };
}

/** A classified thread in words, in English or in Italian (the language of the interface); `manifest` names the volume it depends on. */
export function sagaPromiseText(item: SagaPromiseClassification, language: string, manifest?: Pick<SagaManifest, "books"> | null): string {
  const it = isItalian(language);
  const volume = item.book && manifest ? manifest.books.find((book) => book.ref === `book:${item.book}`)?.title : undefined;
  const named = volume ? ` («${volume}»)` : "";
  const thread = `«${item.title}»`;
  switch (item.reason) {
    case "intentional":
      return it ? `Il filo ${thread} resta aperto per scelta.` : `The thread ${thread} is left open on purpose.`;
    case "expected_later":
    case "payoff_later":
      return it
        ? `Il filo ${thread} si chiude in un libro successivo della saga${named}: non è un errore che resti aperto alla fine di questo volume.`
        : `The thread ${thread} closes in a later book of the saga${named}: it is not an error that it is still open at the end of this volume.`;
    case "expected_here":
    case "payoff_here":
      return it ? `Il filo ${thread} deve chiudersi in questo volume.` : `The thread ${thread} must close in this volume.`;
    case "expected_earlier":
    case "payoff_earlier":
      return it
        ? `Il filo ${thread} doveva chiudersi in un libro precedente${named} ed è ancora aperto: chiudilo qui, o sposta l'attesa.`
        : `The thread ${thread} was due in an earlier book${named} and is still open: close it here, or move what is expected of it.`;
    case "last_volume":
      return it ? `Il filo ${thread} è aperto e questo è l'ultimo volume della saga: deve chiudersi qui.` : `The thread ${thread} is open and this is the last volume of the saga: it must close here.`;
    case "standalone":
      return it ? `Il filo ${thread} è aperto: un libro fuori da una saga lo chiude da sé.` : `The thread ${thread} is open: a book outside a saga pays it off itself.`;
    case "no_payoff":
      return it
        ? `Il filo ${thread} è aperto senza una chiusura né un libro che la attenda: dagliene una, o chiudilo.`
        : `The thread ${thread} is open with no payoff and no book expected to give one: give it one, or close it.`;
  }
}
