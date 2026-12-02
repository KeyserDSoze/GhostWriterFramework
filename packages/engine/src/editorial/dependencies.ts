import type { BookStore } from "../book/store.js";
import { isItalian } from "../util/text.js";
import { readEditorialRun, runStatePath } from "./run-store.js";
import type { EditorialRunState } from "./types.js";
import { parseProseCandidatePath, readProseCandidateManifest } from "./versions/prose.js";
import { readSynopsisCandidate, synopsisCandidatePath, type SynopsisCandidateStatus } from "./versions/synopsis.js";

/**
 * Dependencies between drafts (§9.6): a run that assumed drafts of the Synopsis not adopted yet made versions that depend on that choice. They are
 * `pending` while the choice waits (never promotable silently: the draft upstream is adopted first), `stale` once the author rejects one of them (to
 * make again from the active entry), `clear` once all are adopted — or when the run assumed nothing.
 */

export type UpstreamStateKind = "clear" | "pending" | "stale";

export interface UpstreamState {
  state: UpstreamStateKind;
  /** Each draft assumed, with where it stands now (`missing`: its file is gone). */
  upstream: Array<{ candidate: string; status: SynopsisCandidateStatus | "missing"; chapter?: number }>;
  /** Why it is not clear, in words (English or Italian). */
  reason?: string;
}

const ADOPTED: ReadonlySet<string> = new Set(["adopted", "applied"]);

/** Where the drafts a run assumed stand now, and so the versions the run made. */
export async function editorialUpstreamState(store: BookStore, run: Pick<EditorialRunState, "config">, language = run.config.language): Promise<UpstreamState> {
  const ids = run.config.assumes ?? [];
  if (!ids.length) return { state: "clear", upstream: [] };
  const italian = isItalian(language);
  const upstream: UpstreamState["upstream"] = [];
  for (const id of ids) {
    const file = await store.read(synopsisCandidatePath(id));
    const candidate = file ? readSynopsisCandidate(file.content, file.path, file.hash).value : null;
    upstream.push({ candidate: id, status: candidate?.status ?? "missing", ...(candidate?.target.number !== undefined ? { chapter: candidate.target.number } : {}) });
  }
  const rejected = upstream.filter((entry) => entry.status !== "proposed" && !ADOPTED.has(entry.status));
  if (rejected.length) {
    const list = rejected.map((entry) => `${entry.candidate} (${entry.status})`).join(", ");
    return { state: "stale", upstream, reason: italian ? `Presuppone bozze della Sinossi che non sono state adottate (scartate, mantenuta la voce attiva o superate): ${list}. Va rifatto dalla voce attiva.` : `It assumes drafts of the Synopsis that were not adopted (rejected, the active entry kept, or superseded): ${list}. It is to make again from the active entry.` };
  }
  const waiting = upstream.filter((entry) => entry.status === "proposed");
  if (waiting.length) {
    const list = waiting.map((entry) => entry.candidate).join(", ");
    return { state: "pending", upstream, reason: italian ? `Presuppone bozze della Sinossi non ancora adottate: ${list}. Adottale prima di usare questa versione.` : `It assumes drafts of the Synopsis not adopted yet: ${list}. Adopt them before using this version.` };
  }
  return { state: "clear", upstream };
}

/**
 * Where the prose proposals of a chapter stand with what their runs assumed (`editorial/candidates/prose/`, those still waiting for a choice or kept;
 * `candidate`: that proposal only): the worst state among the runs that made them (`stale` before `pending` before `clear`). A proposal no run made (a
 * request to the Ghostwriter, the author's own) is clear.
 */
export async function proseDraftUpstream(store: BookStore, chapterSlug: string, candidate?: string): Promise<UpstreamState & { runs: string[] }> {
  const paths = (await store.list()).map((entry) => entry.path).filter((path) => parseProseCandidatePath(path)?.file === "manifest" && (!candidate || parseProseCandidatePath(path)?.id === candidate));
  const runs = new Set<string>();
  for (const path of paths) {
    const file = await store.read(path);
    const proposal = file ? readProseCandidateManifest(file.content, path, file.hash).value : null;
    if (!proposal || proposal.chapter.slug !== chapterSlug || ["applied", "discarded", "superseded"].includes(proposal.status)) continue;
    const run = proposal.run;
    if (typeof run === "string" && /^run-[A-Za-z0-9._-]{1,100}$/.test(run)) runs.add(run);
  }
  let worst: UpstreamState = { state: "clear", upstream: [] };
  const rank: Record<UpstreamStateKind, number> = { clear: 0, pending: 1, stale: 2 };
  for (const runId of runs) {
    const file = await store.read(runStatePath(runId));
    let run: EditorialRunState | null = null;
    try {
      run = file ? readEditorialRun(file.content, file.path) : null;
    } catch {
      run = null;
    }
    if (!run) continue;
    const state = await editorialUpstreamState(store, run);
    if (rank[state.state] > rank[worst.state]) worst = state;
  }
  return { ...worst, runs: [...runs].sort() };
}
