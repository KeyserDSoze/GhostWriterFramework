import type { AutopilotCheckpointInfo, AutopilotStats, ServerBookSync } from "narrarium-engine";

/**
 * What the band says of what the run saved last (`summary.checkpoint`, D13): when, what — a reply of the step in progress or a whole step — and where it is,
 * so that «saved on this device» and «synced to GitHub» are never confused. Pure: the component reads what the page knows (where the book runs, where it is
 * kept, the local commits that are not on GitHub yet, the server's last sync) and draws what is here.
 */

/**
 * Where what was saved last is: on this device only (a book kept here) or not on GitHub yet (`device`), on GitHub (`github`), on the personal server only or not
 * on GitHub yet (`server`), on the server and on GitHub (`server-github`), on the server with the last sync to GitHub failed (`sync-failed`), or not saved at all
 * yet because the storage does not answer (`unsaved`).
 */
export type CheckpointSync = "device" | "device-only" | "github" | "server" | "server-only" | "server-github" | "sync-failed" | "unsaved";

export interface CheckpointView {
  kind: AutopilotCheckpointInfo["kind"];
  at: string;
  /** The title of the step, or the label of the call that was answered. */
  label: string;
  /** Replies of the step in progress saved so far, and replies of an earlier execution it reused. */
  replies: number;
  reused: number;
  unsaved: number;
  sync: CheckpointSync;
  /** Why the last sync failed, in the server's words. */
  syncError?: string;
}

export interface CheckpointInput {
  checkpoint: AutopilotCheckpointInfo | null | undefined;
  host: "browser" | "server";
  /** Where the book is kept: on GitHub, or on this device / the server only. */
  storage: "github" | "local";
  /** The local commits of this browser that are not on GitHub yet (their ids), when they were read; `null` while they are not known. */
  unpushed: ReadonlySet<string> | null;
  /** The personal server's last sync of the book with GitHub, for a book the server runs. */
  serverSync?: ServerBookSync | null;
}

const later = (left: string, right: string): boolean => {
  const a = Date.parse(left);
  const b = Date.parse(right);
  return Number.isFinite(a) && Number.isFinite(b) && a >= b;
};

/** The view of what the run saved last, or `null` when it saved nothing the page knows of. */
export function checkpointView(input: CheckpointInput): CheckpointView | null {
  const { checkpoint } = input;
  if (!checkpoint) return null;
  const base = { kind: checkpoint.kind, at: checkpoint.at, label: checkpoint.label, replies: checkpoint.replies ?? 0, reused: checkpoint.reused ?? 0, unsaved: checkpoint.unsaved ?? 0 };
  if (base.unsaved > 0) return { ...base, sync: "unsaved" };
  if (input.host === "server") {
    if (input.storage !== "github") return { ...base, sync: "server-only" };
    const sync = input.serverSync;
    if (sync && later(sync.at, checkpoint.at)) return sync.ok ? { ...base, sync: "server-github" } : { ...base, sync: "sync-failed", syncError: sync.message };
    return { ...base, sync: "server" };
  }
  if (input.storage !== "github") return { ...base, sync: "device-only" };
  // A local commit that is not in the list of the unpushed ones went to GitHub (a sync folds the unpushed commits into one it pushes).
  if (checkpoint.revision && input.unpushed && !input.unpushed.has(checkpoint.revision)) return { ...base, sync: "github" };
  return { ...base, sync: "device" };
}

/** How many AI requests of the book may have been billed twice (`stats.possibleDuplicateCalls`): never a claim that the others happened exactly once. */
export function possibleDuplicates(stats: Pick<AutopilotStats, "possibleDuplicateCalls"> | null | undefined): number {
  const count = stats?.possibleDuplicateCalls;
  return typeof count === "number" && Number.isFinite(count) && count > 0 ? Math.floor(count) : 0;
}

/** When a checkpoint was saved, as the band says it: the time alone for one of today, the day and the time for an earlier one; nothing for a time that cannot be read. */
export function checkpointTime(at: string, now: Date, language: string): string {
  const date = new Date(at);
  if (Number.isNaN(date.getTime())) return "";
  return date.toDateString() === now.toDateString() ? date.toLocaleTimeString(language, { hour: "2-digit", minute: "2-digit" }) : date.toLocaleString(language, { dateStyle: "medium", timeStyle: "short" });
}
