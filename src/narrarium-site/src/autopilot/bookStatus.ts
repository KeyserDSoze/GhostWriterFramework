import type { ServerBookSummary } from "narrarium-engine";
import type { HandoverPlan } from "@/autopilot/handover";
import type { BookOperation } from "@/autopilot/operations";
import type { ResolutionDelivery } from "@/autopilot/proposalsResolution";
import type { BookSyncStatus } from "@/autopilot/store";
import type { ResolveProposalsStatus } from "narrarium-engine";
import { identityOf } from "@/autopilot/proposalsResolution";

/**
 * The one status of a book, in four questions: where the book lives (this browser or the personal server), what works on it now, what waits to be synced and where, and what needs the author.
 * Every long operation and every failure of the interplay between the two hosts, GitHub and the Director's jobs ends up here as one of these, so that the author keeps one picture instead of
 * reading a sync pill, a notice of «Where it runs» and the summary of a job separately.
 */
export type BookWorks = "idle" | "autopilot" | "director" | "moving" | "syncing";

/** A thing that waits, and the places it goes between. */
export interface BookWaiting {
  kind: "server-to-github" | "browser-to-server" | "server-to-browser";
  /** `failed`: tried and did not go through; `pending`: it has not been tried yet; `syncing`: on its way. */
  state: "failed" | "pending" | "syncing";
  /** The words of the failure, when there are some. */
  detail?: string;
}

/** What the author has to do, with the way to do it where it is shown. */
export type BookNeeds =
  | { kind: "github-conflict"; files: number | null }
  | { kind: "file-conflicts"; count: number }
  | { kind: "not-in-browser"; applied: number };

export interface BookStatus {
  lives: "browser" | "server";
  works: BookWorks;
  waiting: BookWaiting[];
  needs: BookNeeds | null;
}

export interface BookStatusInput {
  host: "browser" | "server";
  /** The autopilot of the book runs (here or on the server). */
  running: boolean;
  operation: BookOperation | null;
  handover: HandoverPlan | null;
  /** The server's summary of the book, when it hosts it. */
  server: ServerBookSummary | null;
  /** How the last exchange between this browser and the server ended. */
  sync: BookSyncStatus | null;
  job: ResolveProposalsStatus | undefined;
  delivery: ResolutionDelivery | undefined;
}

const MOVING: ReadonlySet<BookOperation["kind"]> = new Set(["moveToServer", "moveToBrowser"]);

export function bookStatus(input: BookStatusInput): BookStatus {
  const { host, server, sync, job } = input;
  const waiting: BookWaiting[] = [];
  let needs: BookNeeds | null = null;

  const moving = input.operation !== null && MOVING.has(input.operation.kind);
  const handing = input.handover !== null && ["moving", "returning", "starting", "pausing"].includes(input.handover.phase);
  const works: BookWorks = moving || handing ? "moving" : job?.state === "running" ? "director" : input.running ? "autopilot" : input.operation?.kind === "sync" ? "syncing" : "idle";

  // The server's own sync with GitHub: a conflict is the author's; any other failure waits for the next try.
  const last = host === "server" ? server?.lastSync : null;
  if (last && !last.ok) {
    if (typeof last.conflicts === "number" && last.conflicts >= 1) needs = { kind: "github-conflict", files: last.conflicts };
    else waiting.push({ kind: "server-to-github", state: "failed", detail: last.message });
  }
  // This browser's exchange with the server: files that changed on both sides are the author's, changes not yet published wait, a failure waits for the next try.
  if (sync?.kind === "conflicts" && sync.conflicts.length > 0 && !needs) needs = { kind: "file-conflicts", count: sync.conflicts.length };
  else if (sync?.kind === "local-changes") waiting.push({ kind: "browser-to-server", state: "pending" });
  else if (sync?.kind === "error" && host === "server") waiting.push({ kind: "browser-to-server", state: "failed", detail: sync.message });

  // What a job that ran on the server decided, on its way to this browser's copy.
  const delivery = job && input.delivery?.job === identityOf(job) ? input.delivery : undefined;
  if (host === "server" && delivery?.phase === "syncing") waiting.push({ kind: "server-to-browser", state: "syncing" });
  else if (host === "server" && delivery?.phase === "behind") {
    const applied = (job?.result?.drafts ?? []).filter((draft) => draft.outcome === "used" || draft.outcome === "kept" || draft.outcome === "merged").length;
    if (delivery.cause === "github-conflict") needs ??= { kind: "github-conflict", files: delivery.files ?? null };
    else if (delivery.cause === "file-conflicts") needs ??= { kind: "file-conflicts", count: sync?.conflicts.length ?? 0 };
    else needs ??= { kind: "not-in-browser", applied };
    waiting.push({ kind: "server-to-browser", state: "failed", ...(delivery.message ? { detail: delivery.message } : {}) });
  }
  return { lives: host, works, waiting, needs };
}
