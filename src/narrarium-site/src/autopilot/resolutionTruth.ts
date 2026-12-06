import type { ResolveProposalsStatus } from "narrarium-engine";
import { identityOf, resolutionOutcomeCounts, type ResolutionDelivery } from "@/autopilot/proposalsResolution";

/**
 * What a finished «Resolve the proposals» job really did to the book, per place, so that «N applied» is never said unless the choices are in the book the author sees. The counts of a job
 * come from its own outcomes (what the Director decided, where it ran); whether they are committed there, published to GitHub and in this browser's copy are three other facts, told here.
 *
 * - `where`: where the job ran (the book's copy that holds the choices).
 * - `applied`: the drafts it decided (used, kept the entry, new versions): the Director's choices that changed the book.
 * - `here`: whether those choices are in the copy the author reads (the Studio's): `yes`, `syncing` (being brought from the server), `no` (they are on the server only) or `nothing` to bring.
 * - `github`: whether the choices were published: `published`, `failed` (with the words of the host), or `unknown` (the host did not say: the book is not published, or the job did not decide anything).
 * - `action`: what the author can do about what is not as it should be.
 */
export interface ResolutionTruth {
  where: "browser" | "server";
  applied: number;
  here: "yes" | "syncing" | "no" | "nothing";
  github: "published" | "failed" | "unknown";
  githubError?: string;
  /** `sync`: bring the choices to this browser again; `conflict`: GitHub and the server changed the same files, settle them here. */
  action: "sync" | "conflict" | null;
  /** How many files conflict, when it is known. */
  conflictFiles: number | null;
  /** The drafts of the job that are not decided in this browser yet, when the check found some. */
  missing: number;
  /** The words of the failure of the sync that brings the choices here. */
  syncError?: string;
  returned?: ResolutionDelivery["returned"];
}

export function resolutionTruth(job: ResolveProposalsStatus, delivery: ResolutionDelivery | undefined): ResolutionTruth {
  const where = job.host === "server" ? "server" : "browser";
  const counts = resolutionOutcomeCounts(job);
  const applied = counts.used + counts.kept + counts.merged;
  const decided = applied + (job.result?.superseded?.length ?? 0);
  const publication = job.result?.publication;
  const github: ResolutionTruth["github"] = decided === 0 || !publication ? "unknown" : publication.published ? "published" : "failed";
  const mine = delivery && delivery.job === identityOf(job) ? delivery : undefined;
  const base = { where, applied, github, ...(publication && !publication.published && publication.error ? { githubError: publication.error } : {}), conflictFiles: mine?.files ?? null, missing: mine?.missing ?? 0, ...(mine?.returned ? { returned: mine.returned } : {}) } as const;
  if (where === "browser") return { ...base, here: decided === 0 ? "nothing" : "yes", action: null };
  if (decided === 0) return { ...base, here: "nothing", action: null };
  if (!mine || mine.phase === "behind") {
    const conflict = mine?.cause === "github-conflict";
    return { ...base, here: "no", action: conflict ? "conflict" : "sync", ...(mine?.message ? { syncError: mine.message } : {}) };
  }
  return { ...base, here: mine.phase === "here" ? "yes" : "syncing", action: null };
}
