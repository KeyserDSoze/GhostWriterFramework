import type { AutopilotSession, ResolveProposalsRequest, ResolveProposalsStatus } from "narrarium-engine";

/**
 * The resolution of the proposals that goes on in a book of this server («Resolve the proposals»: the Director, or the Director and the Brainstormer, decide the drafts of
 * the Synopsis that wait). It is a job of the book's runtime, in memory: one at a time, started by a request that answers at once and read with its status until it ends;
 * what it decided is in the book, so a server that stops loses only the report. The calls are the book's own AI (the owner's switch and caps hold), and the autopilot must not
 * be running (`AutopilotBusyError`, a `409 busy`).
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

  /** Starts the job; throws `Error` with `code: "busy"` when one is going on. The work is not awaited. */
  start(session: Pick<AutopilotSession, "resolveProposals">, request: ResolveProposalsRequest, now: () => Date = () => new Date()): ResolveProposalsStatus {
    if (this.running) throw Object.assign(new Error("The proposals of this book are being resolved already."), { code: "busy" });
    const controller = new AbortController();
    this.controller = controller;
    this.status = { state: "running", by: request.by, ...(request.rest ? { rest: true } : {}), startedAt: now().toISOString() };
    void session
      .resolveProposals({ by: request.by, ...(request.rest ? { rest: true } : {}), signal: controller.signal, onDraft: (event) => { if (this.controller === controller && event.status === "started") this.status = { ...this.status, progress: { index: event.index, total: event.total } }; } })
      .then((result) => {
        if (this.controller !== controller) return;
        this.status = { ...this.status, state: "done", finishedAt: now().toISOString(), result };
      })
      .catch((error: unknown) => {
        if (this.controller !== controller) return;
        const cancelled = controller.signal.aborted;
        this.status = { ...this.status, state: cancelled ? "cancelled" : "failed", finishedAt: now().toISOString(), ...(cancelled ? {} : { error: error instanceof Error ? error.message : String(error) }) };
      })
      .finally(() => {
        if (this.controller === controller) this.controller = null;
      });
    return this.current;
  }

  /** Stops the job that goes on; a job that is not going on stays as it is. */
  cancel(): ResolveProposalsStatus {
    this.controller?.abort();
    return this.current;
  }
}
