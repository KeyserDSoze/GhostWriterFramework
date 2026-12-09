import type { AutopilotSession, ResolveProposalRow, ResolveProposalsRequest, ResolveProposalsStatus, SynopsisResolveDraftEvent } from "narrarium-engine";

/**
 * The resolution of the proposals that goes on in a book of this server («Resolve the proposals»: the Director, or the Director and the Brainstormer, decide the drafts of
 * the Synopsis that wait — all of them, or the ones the request names — judging the newest of each entry and setting the older ones aside). It is a job of the book's runtime,
 * in memory: one at a time, started by a request that answers at once and read with its status until it ends; what it decided is in the book, so a server that stops loses
 * only the report. The calls are the book's own AI (the owner's switch and caps hold), and the autopilot must not be running (`AutopilotBusyError`, a `409 busy`).
 */
export class ResolutionJob {
  private status: ResolveProposalsStatus = { state: "idle" };
  private controller: AbortController | null = null;

  /** What the job says now. */
  get current(): ResolveProposalsStatus {
    return { ...this.status };
  }

  get running(): boolean {
    return this.status.state === "running";
  }

  /** Starts the job; throws `Error` with `code: "busy"` when one is going on. The work is not awaited. `requested` says how many drafts the request named (`candidateIds`). */
  start(session: Pick<AutopilotSession, "resolveProposals">, request: ResolveProposalsRequest, now: () => Date = () => new Date()): ResolveProposalsStatus {
    if (this.running) throw Object.assign(new Error("The proposals of this book are being resolved already."), { code: "busy" });
    const controller = new AbortController();
    const startedAt = now().toISOString();
    const jobId = `resolve_${now().getTime()}`;
    const adoptMode = request.adoptMode ?? "review";
    const candidateIds = request.candidateIds ? [...new Set(request.candidateIds)] : undefined;
    this.controller = controller;
    this.status = { state: "running", host: "server", jobId, level: request.level ?? "design", by: request.by, adoptMode, ...(request.rest ? { rest: true } : {}), ...(candidateIds ? { requested: candidateIds.length } : {}), startedAt, active: 0, queued: 0, completed: 0 };
    void session
      .resolveProposals({ level: request.level ?? "design", by: request.by, adoptMode, jobId, ...(request.rest ? { rest: true } : {}), ...(candidateIds ? { candidateIds } : {}), signal: controller.signal, onDraft: (event) => {
        if (this.controller === controller) this.status = this.statusFrom(event);
      } })
      .then((result) => {
        if (this.controller !== controller) return;
        this.status = { ...this.status, state: "done", finishedAt: now().toISOString(), result, usage: result.usage };
      })
      .catch((error: unknown) => {
        if (this.controller !== controller) return;
        const cancelled = controller.signal.aborted;
        const rows = cancelled ? (this.status.rows ?? []).map((row) => row.state === "running" || (row.state === "done" && !row.outcome) ? { ...row, state: "waiting" as const, step: undefined } : row) : this.status.rows;
        const queued = rows?.filter((row) => row.state === "waiting").length ?? 0;
        this.status = { ...this.status, state: cancelled ? "cancelled" : "failed", finishedAt: now().toISOString(), ...(rows ? { rows, active: 0, queued, completed: rows.filter((row) => row.state === "done" || row.state === "error").length, current: undefined } : {}), ...(cancelled ? {} : { error: error instanceof Error ? error.message : String(error) }) };
      })
      .finally(() => {
        if (this.controller === controller) this.controller = null;
      });
    return this.current;
  }

  private statusFrom(event: SynopsisResolveDraftEvent): ResolveProposalsStatus {
    const prior = new Map((this.status.rows ?? []).map((row) => [row.id, row]));
    const rows: ResolveProposalRow[] = event.queue.map((queued) => {
      const old = prior.get(queued.id);
      if (queued.id !== event.id) return old ?? { ...queued, state: "waiting" };
      if (event.status === "done") return { ...queued, state: event.failed ? "error" : "done", step: event.step, ...(event.outcome ? { outcome: event.outcome } : {}), ...(event.failed ? { outcome: "failed" as const } : {}) };
      return { ...queued, state: "running", step: event.step };
    });
    const active = rows.filter((row) => row.state === "running").length;
    const completed = rows.filter((row) => row.state === "done" || row.state === "error").length;
    const used = rows.filter((row) => row.outcome === "used").length;
    const kept = rows.filter((row) => row.outcome === "kept").length;
    const merged = rows.filter((row) => row.outcome === "merged").length;
    const left = rows.filter((row) => row.outcome === "left").length;
    const errors = rows.filter((row) => row.state === "error").length;
    const queued = rows.filter((row) => row.state === "waiting").length;
    return { ...this.status, progress: { index: event.index, total: event.total }, active, queued, completed, rows, counts: { active, queued, completed, errors, used, kept, merged, left }, current: event.status === "done" ? undefined : { id: event.id, target: event.target, step: event.step }, usage: event.usage, result: event.result };
  }

  /** Stops the job that goes on; a job that is not going on stays as it is. */
  cancel(): ResolveProposalsStatus {
    this.controller?.abort();
    return this.current;
  }
}
