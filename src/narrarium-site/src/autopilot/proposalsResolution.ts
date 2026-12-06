import { create } from "zustand";
import type { ResolveProposalRow, ResolveProposalsStatus, SynopsisResolveBy, SynopsisResolveDraftEvent, SynopsisResolved } from "narrarium-engine";
import i18n from "@/i18n";
import { planningHref } from "@/autopilot/pageRoute";

/**
 * «Resolve the proposals»: after an editorial run the autopilot pauses (`editorialReady`) and the drafts of the Synopsis wait in the Studio; the author can ask the Director, or the Director
 * and the Brainstormer, to decide them (`AutopilotSession.resolveProposals` in the browser, `POST …/autopilot/resolve` on the personal server). What the page knows of that work is one
 * job for each book, in the shape the server keeps it (`ResolveProposalsStatus`): the runtime writes it, the card and its dialog read it.
 */

/** The two ways to ask, in the order the card offers them. */
export const RESOLVE_BY: readonly SynopsisResolveBy[] = ["director", "director-brainstormer"];

/** The key of the texts of one way, by the name it has in the engine. */
export const RESOLVE_KEY: Record<SynopsisResolveBy, "director" | "directorBrainstormer"> = { director: "director", "director-brainstormer": "directorBrainstormer" };

/** One browser event, in the same wire shape as the personal server: what the job had (`requested`, the drafts the request named) stays, and the result the event carries (with the older drafts set aside, `superseded`) replaces the one before. This is the single status a live panel reads. */
export function resolutionStatusFromEvent(previous: ResolveProposalsStatus, event: SynopsisResolveDraftEvent, host: "browser" | "server"): ResolveProposalsStatus {
  const prior = new Map((previous.rows ?? []).map((row) => [row.id, row]));
  const rows: ResolveProposalRow[] = event.queue.map((queued) => {
    const old = prior.get(queued.id);
    if (queued.id !== event.id) return old ?? { ...queued, state: "waiting" };
    if (event.status === "done") return { ...queued, state: event.failed ? "error" : "done", step: event.step, ...(event.outcome ? { outcome: event.outcome } : {}), ...(event.failed ? { outcome: "failed" as const } : {}) };
    return { ...queued, state: "running", step: event.step };
  });
  const active = rows.filter((row) => row.state === "running").length;
  const completed = rows.filter((row) => row.state === "done" || row.state === "error").length;
  const counts = {
    active,
    queued: rows.filter((row) => row.state === "waiting").length,
    completed,
    errors: rows.filter((row) => row.state === "error").length,
    used: rows.filter((row) => row.outcome === "used").length,
    kept: rows.filter((row) => row.outcome === "kept").length,
    merged: rows.filter((row) => row.outcome === "merged").length,
    left: rows.filter((row) => row.outcome === "left").length,
  };
  return { ...previous, host, progress: { index: event.index, total: event.total }, active, queued: counts.queued, completed, counts, rows, current: event.status === "done" ? undefined : { id: event.id, target: event.target, step: event.step }, usage: event.usage, result: event.result };
}

// Whether the autopilot is paused because its editorial runs are over lives in `editorialRound`, which the launcher and the cards read without this store.
export { editorialReady } from "@/autopilot/editorialRound";

/** How far a job is, as its summary says it: the drafts decided of those it judges (one for each entry), the one it is on, and where. */
export interface ResolutionJobProgress {
  done: number;
  total: number;
  /** The draft it is on (1-based), while it goes on and has started one. */
  index: number | null;
  current: ResolveProposalsStatus["current"] | null;
}

export function resolutionJobProgress(job: ResolveProposalsStatus): ResolutionJobProgress {
  const rows = job.rows ?? [];
  const decided = job.result?.drafts.length ?? 0;
  const total = Math.max(job.progress?.total ?? 0, rows.length, decided);
  const finished = rows.filter((row) => row.state === "done" || row.state === "error").length;
  const done = job.completed ?? (rows.length ? finished : job.state === "done" ? total : Math.max(decided, (job.progress?.index ?? 1) - 1));
  return { done: Math.min(done, total), total, index: job.state === "running" ? job.progress?.index ?? null : null, current: job.state === "running" ? job.current ?? null : null };
}

/** What the Director did with the drafts so far, by outcome: from the counts of the status, else from its rows, else from its result. */
export function resolutionOutcomeCounts(job: ResolveProposalsStatus): Record<"used" | "kept" | "merged" | "left", number> {
  const outcomes: Array<string | undefined> = job.rows ? job.rows.map((row) => row.outcome) : (job.result?.drafts ?? []).map((draft) => draft.outcome);
  const count = (key: "used" | "kept" | "merged" | "left") => job.counts?.[key] ?? outcomes.filter((outcome) => outcome === key).length;
  return { used: count("used"), kept: count("kept"), merged: count("merged"), left: count("left") };
}

/** Why a resolution was not started: the autopilot works (or the server is already at it), or the personal server is older than the route. Its message is said in the words of the app. */
export class ProposalsResolveError extends Error {
  constructor(readonly code: "busy" | "server-old") {
    super(i18n.t(code === "busy" ? "autopilot.resolve.errors.busy" : "autopilot.resolve.errors.serverOld"));
    this.name = "ProposalsResolveError";
  }
}

/**
 * Whether what a job that ran on the personal server decided is in the book the author sees (this browser's working copy): `syncing` while it is being brought here, `here` once the drafts it
 * decided are decided in this copy too (checked against the copy, not assumed), `behind` when it is not, with why. `job` says which job it is about (`startedAt`): a newer job starts afresh.
 */
export interface ResolutionDelivery {
  job: string;
  phase: "syncing" | "here" | "behind";
  /** Why the choices are not here: GitHub and the server changed the same files; this browser's copy changed in a way the sync cannot join; the sync failed; or it ended without them. */
  cause?: "github-conflict" | "file-conflicts" | "failed" | "missing";
  /** How many files GitHub and the server both changed, when the server said. */
  files?: number | null;
  /** The sentence of the failure, in the words of the app. */
  message?: string;
  /** How many of the drafts it decided are not decided in this copy yet. */
  missing?: number;
  /** The book was to go back to where it was when the job ended, and could not: where it is, and why. */
  returned?: { to: "browser" | "server"; ok: boolean; message?: string };
}

interface ProposalsResolutionStore {
  jobs: Record<string, ResolveProposalsStatus>;
  deliveries: Record<string, ResolutionDelivery>;
  /** Sets what the page knows of the job of a book; `null` forgets it. */
  set: (bookId: string, job: ResolveProposalsStatus | null) => void;
  setDelivery: (bookId: string, delivery: ResolutionDelivery | null) => void;
}

export const useProposalsResolution = create<ProposalsResolutionStore>((set) => ({
  jobs: {},
  deliveries: {},
  set: (bookId, job) => set((store) => {
    const jobs = { ...store.jobs };
    if (job) jobs[bookId] = job;
    else delete jobs[bookId];
    return { jobs };
  }),
  setDelivery: (bookId, delivery) => set((store) => {
    const deliveries = { ...store.deliveries };
    if (delivery) deliveries[bookId] = delivery;
    else delete deliveries[bookId];
    return { deliveries };
  }),
}));

const SEEN_KEY = "narrarium:proposals-resolution-seen:";

/** A job is told apart from another by the moment it began. */
export const identityOf = (job: ResolveProposalsStatus): string => job.startedAt ?? "";

function storage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

/** Whether the author closed the result of this job already: the server keeps a finished job until the next one, and it is not shown again and again. */
export function resultWasSeen(bookId: string, job: ResolveProposalsStatus): boolean {
  try {
    return storage()?.getItem(`${SEEN_KEY}${bookId}`) === identityOf(job);
  } catch {
    return false;
  }
}

/** The author is done with the result of the job of the book: it goes from the page, and the same one is not offered again. A job that goes on is not touched. */
export function dismissProposalsJob(bookId: string): void {
  const job = useProposalsResolution.getState().jobs[bookId];
  if (!job || job.state === "running") return;
  try {
    storage()?.setItem(`${SEEN_KEY}${bookId}`, identityOf(job));
  } catch {
    // Without a place to remember it, the result is offered once more at the next visit.
  }
  useProposalsResolution.getState().set(bookId, null);
}

/** The Studio, where the proposals wait next to the active version. */
export function studioHref(bookId: string): string {
  return planningHref(bookId, "studio");
}

type Say = (key: string, options?: Record<string, unknown>) => string;

/** What each outcome says, in words of the app (the engine's own sentence is in the language of the book). */
const OUTCOME_TEXT = new Set(["used", "kept", "merged"]);

/**
 * The sentences the engine writes for a draft it left to the author, in the two languages it writes in, each with what the app says in its place. What does not match (a failure,
 * with the words of the provider, a refusal of the author's own choice) is shown as it came: nothing is made up.
 */
const LEFT: ReadonlyArray<{ key: string; pattern: RegExp; param?: { name: string; group: number } }> = [
  { key: "locked", pattern: /^(?:Using it would contradict a locked decision|Usarla contraddirebbe una decisione bloccata): ([\s\S]*)\.$/, param: { name: "locks", group: 1 } },
  { key: "frozen", pattern: /^(?:The chapter is written and frozen: its entry changes only with your approval|Il capitolo è scritto e congelato: la sua voce cambia solo con la tua approvazione)\.$/ },
  { key: "deletion", pattern: /^(?:It deletes the entry: that is for you to approve|Cancella la voce: la approvi tu)\.$/ },
  { key: "unreadable", pattern: /^(?:The Director's choice could not be read: nothing was applied|La scelta del Direttore non si è potuta leggere: non è stato applicato nulla)\.$/ },
  { key: "needsWork", pattern: /^(?:The Director prefers the draft but says it needs work first: it is left to you|Il Direttore preferisce la bozza ma dice che va prima lavorata: la lascia a te)\.$/ },
  { key: "asksYou", pattern: /^(?:The Director asks you to choose|Il Direttore chiede a te di scegliere)\.$/ },
  { key: "recommendsCurrent", pattern: /^(?:The Director recommends keeping the current entry: it waits for your approval|Il Direttore raccomanda di tenere la voce attuale: aspetta la tua approvazione)\.$/ },
  { key: "recommendsDraft", pattern: /^(?:The Director recommends using the draft: it waits for your approval|Il Direttore raccomanda di usare la bozza: aspetta la tua approvazione)\.$/ },
  { key: "mergedForReview", pattern: /^(?:The Director and the Brainstormer made a version from both: it waits for your approval|Il Direttore e il Brainstormer hanno fatto una versione da entrambe: aspetta la tua approvazione)\.$/ },
  { key: "mergedNotAdopted", pattern: /^(?:The Director and the Brainstormer made a version from both, but it was not adopted(?: \(([\s\S]*)\))?: it waits for you|Il Direttore e il Brainstormer hanno fatto una versione da entrambe, ma non è stata adottata(?: \(([\s\S]*)\))?: ti aspetta)\.$/ },
];

/** One draft as the dialog shows it, in the words of the app. */
export interface ResolvedRow {
  id: string;
  target: string;
  outcome: SynopsisResolved["outcome"];
  outcomeLabel: string;
  detail: string;
  rationale?: string;
}

/** «book» and «chapter N», as the engine lists the drafts, in the words of the app. */
export function targetText(target: string, t: Say = (key, options) => i18n.t(key, options) as string): string {
  const chapter = /^chapter (\d+)$/.exec(target.trim());
  if (chapter) return t("autopilot.resolve.target.chapter", { number: Number(chapter[1]) });
  if (target.trim() === "book") return t("autopilot.resolve.target.book");
  return target;
}

/** A completed batch row the Director deliberately left because neither version was decidable as it stood. */
export function resolutionNeedsAuthor(item: Pick<SynopsisResolved, "outcome" | "detail">): boolean {
  if (item.outcome !== "left") return false;
  return /^(?:The Director asks you to choose|The Director prefers the draft but says it needs work first|Il Direttore chiede a te di scegliere|Il Direttore preferisce la bozza ma dice che va prima lavorata)[:.]/.test(item.detail.trim());
}

/** What happened to a draft, in the words of the app: its outcome and the detail the engine supplied. */
export function resolvedRow(item: SynopsisResolved, t: Say = (key, options) => i18n.t(key, options) as string): ResolvedRow {
  let detail = item.detail;
  if (item.outcome !== "left" && OUTCOME_TEXT.has(item.outcome)) detail = t(`autopilot.resolve.outcomeText.${item.outcome}`);
  else {
    for (const known of LEFT) {
      const match = known.pattern.exec(item.detail);
      if (!match) continue;
      if (known.key === "mergedNotAdopted") {
        const why = match[1] ?? match[2];
        detail = t("autopilot.resolve.left.mergedNotAdopted", { why: why ? ` (${why})` : "" });
      } else if (known.param) detail = t(`autopilot.resolve.left.${known.key}`, { [known.param.name]: match[known.param.group] });
      else detail = t(`autopilot.resolve.left.${known.key}`);
      break;
    }
  }
  return { id: item.id, target: targetText(item.target, t), outcome: item.outcome, outcomeLabel: t(`autopilot.resolve.outcome.${item.outcome}`), detail, ...(item.rationale ? { rationale: item.rationale } : {}) };
}
