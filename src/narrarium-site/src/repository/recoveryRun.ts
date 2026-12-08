import { classifyRepositoryError, type RepositoryErrorKind } from "@/repository/repositoryError";
import type { TransportObserver, TransportRequestRecord, TransportWait } from "@/repository/resilientTransport";

/**
 * The state of one recovery of the repository (take GitHub's version, send this device's version, combine the two), owned here and nowhere else: the steps
 * in words with their numbers, what the operation waits for, the point of no return, how it ended, and the technical log. The window of recovery, the
 * banner under the top bar and the «Last sync details» all read this one `RecoveryView`; the operations only report to it.
 */

export type RecoveryKind = "github" | "local" | "combine";
export type RecoveryStepId = "prepare" | "list" | "transfer" | "replace" | "publish" | "verify";
export type RecoveryStepStatus = "pending" | "current" | "done" | "failed";
export type RecoveryState = "idle" | "running" | "succeeded" | "failed" | "cancelled";

export const RECOVERY_STEPS: Record<RecoveryKind, readonly RecoveryStepId[]> = {
  github: ["prepare", "list", "transfer", "replace", "verify"],
  local: ["prepare", "list", "transfer", "replace", "verify"],
  combine: ["prepare", "list", "transfer", "replace", "publish"],
};

/** No progress for this long: the window says the operation seems stuck and offers to retry the step. */
export const RECOVERY_STALL_MS = 45_000;
/** One attempt of a recovery never runs longer than this: it ends as an explicit failure that leaves the device as it was. */
export const RECOVERY_DEADLINE_MS = 20 * 60_000;
/** Downloaded files kept in memory for a retry (the part of the transfer that is not lost when a step is retried). */
const CACHE_LIMIT_BYTES = 120 * 1024 * 1024;
const LOG_LIMIT = 400;

export interface RecoveryStepView {
  id: RecoveryStepId;
  status: RecoveryStepStatus;
  startedAt?: number;
  endedAt?: number;
  done?: number;
  total?: number;
  bytes?: number;
  totalBytes?: number;
}

export interface RecoveryWait {
  kind: "retry" | "rate-limit";
  since: number;
  until: number;
  status?: number;
  attempt: number;
  maxAttempts: number;
  path: string;
}

/** The facts the steps are told with: how many files and bytes this device has, GitHub has, and are brought. */
export interface RecoveryFacts {
  localFiles?: number;
  localBytes?: number;
  remoteFiles?: number;
  remoteBytes?: number;
  /** Files already equal on this device: they are not downloaded again. */
  unchangedFiles?: number;
  /** The last file the operation worked on. */
  path?: string;
}

export type RecoveryFailureCode = RepositoryErrorKind | "deadline" | "safety-too-large" | "changed" | "verify";

export interface RecoveryFailure {
  code: RecoveryFailureCode;
  stepId: RecoveryStepId;
  status?: number;
  path?: string;
  resetAt?: number;
  /** Whether this device's copy is as it was, or was replaced and the previous version is in a safety copy. */
  safe: "unchanged" | "safety-copy";
  technical: string;
}

export interface RecoveryView {
  kind: RecoveryKind;
  runId: number;
  state: RecoveryState;
  startedAt: number;
  endedAt?: number;
  attempt: number;
  steps: RecoveryStepView[];
  wait: RecoveryWait | null;
  lastProgressAt: number;
  facts: RecoveryFacts;
  requests: number;
  retries: number;
  failures: number;
  /** From here on this device's copy (or GitHub) is being replaced: the operation can no longer be stopped. */
  pastPointOfNoReturn: boolean;
  /** The replacement happened: the previous version is in a safety copy. */
  replaced: boolean;
  cancelling: boolean;
  failure?: RecoveryFailure;
}

export interface RecoveryLogEntry { at: number; level: "info" | "warn" | "error"; text: string }

export interface RecoverySnapshot { view: RecoveryView; log: RecoveryLogEntry[] }

export class RecoveryCancelledError extends Error {
  constructor() { super("The recovery was cancelled."); this.name = "RecoveryCancelledError"; }
}

/** A step that cannot go on and says why in the failure's own terms (the safety copy would not fit, the copy changed meanwhile). */
export class RecoveryStepError extends Error {
  constructor(readonly code: RecoveryFailureCode, message: string) { super(message); this.name = "RecoveryStepError"; }
}

export interface RecoveryContext {
  /** Aborts when the person cancels, a stall is retried, or the deadline passes. */
  signal: AbortSignal;
  step(id: RecoveryStepId, facts?: RecoveryFacts): void;
  progress(progress: { done?: number; total?: number; bytes?: number; totalBytes?: number; path?: string }): void;
  facts(facts: RecoveryFacts): void;
  /** The last moment a stop leaves everything as it was. */
  pointOfNoReturn(): void;
  /** The replacement is done: from now on a failure leaves the previous version in a safety copy. */
  replaced(): void;
  log(level: RecoveryLogEntry["level"], text: string): void;
  observer: TransportObserver;
  cacheGet(sha: string): Uint8Array | undefined;
  cachePut(sha: string, bytes: Uint8Array): void;
}

export interface RecoveryRunOptions {
  kind: RecoveryKind;
  publish: (snapshot: RecoverySnapshot) => void;
  now?: () => number;
  deadlineMs?: number;
  progressThrottleMs?: number;
}

let runCounter = 0;

function abortReason(): DOMException { return new DOMException("The recovery was stopped.", "AbortError"); }

export class RecoveryRun {
  readonly kind: RecoveryKind;
  readonly runId = ++runCounter;
  private readonly now: () => number;
  private readonly publishSnapshot: (snapshot: RecoverySnapshot) => void;
  private readonly deadlineMs: number;
  private readonly throttleMs: number;
  private view: RecoveryView;
  private entries: RecoveryLogEntry[] = [];
  private controller = new AbortController();
  private cache = new Map<string, Uint8Array>();
  private cacheBytes = 0;
  private flag: "cancel" | "retry" | "deadline" | null = null;
  private deadlineTimer: ReturnType<typeof setTimeout> | undefined;
  private flushTimer: ReturnType<typeof setTimeout> | undefined;
  private lastFailingRequest: TransportRequestRecord | null = null;
  private publishedAt = 0;

  constructor(options: RecoveryRunOptions) {
    this.kind = options.kind;
    this.now = options.now ?? Date.now;
    this.publishSnapshot = options.publish;
    this.deadlineMs = options.deadlineMs ?? RECOVERY_DEADLINE_MS;
    this.throttleMs = options.progressThrottleMs ?? 150;
    const at = this.now();
    this.view = {
      kind: options.kind, runId: this.runId, state: "idle", startedAt: at, attempt: 0, steps: this.freshSteps(), wait: null, lastProgressAt: at,
      facts: {}, requests: 0, retries: 0, failures: 0, pastPointOfNoReturn: false, replaced: false, cancelling: false,
    };
  }

  snapshot(): RecoverySnapshot { return { view: this.view, log: this.entries }; }

  /** Whether the person can still stop it (nothing has been replaced yet). */
  get cancellable(): boolean { return this.view.state === "running" && !this.view.pastPointOfNoReturn; }

  cancel(): boolean {
    if (!this.cancellable || this.flag === "cancel") return false;
    this.flag = "cancel";
    this.patch({ cancelling: true }, true);
    this.addLog("info", "Cancelled by the person before anything was replaced.");
    this.controller.abort(abortReason());
    return true;
  }

  /** The step that seems stuck is tried again: what was downloaded so far is kept, only what is missing is asked again. */
  retryStep(): boolean {
    if (!this.cancellable || this.flag) return false;
    this.flag = "retry";
    this.addLog("warn", "The person asked to retry the step that seemed stuck.");
    this.controller.abort(abortReason());
    return true;
  }

  /**
   * Runs the operation. `isExpected` tells the errors that are an answer, not a failure (a conflict found, choices that went stale): the run ends as stopped
   * and the error goes on to the caller as it is.
   */
  async execute<T>(operation: (context: RecoveryContext) => Promise<T>, isExpected?: (error: unknown) => boolean): Promise<T> {
    const attempt = this.view.attempt + 1;
    const startedAt = this.now();
    this.flag = null;
    this.controller = new AbortController();
    this.lastFailingRequest = null;
    this.patch({ state: "running", attempt, steps: this.freshSteps(), wait: null, lastProgressAt: startedAt, failure: undefined, endedAt: undefined, cancelling: false, pastPointOfNoReturn: false, replaced: false, startedAt: attempt === 1 ? startedAt : this.view.startedAt }, true);
    this.addLog("info", attempt === 1 ? `Started (${this.kind}).` : `Started again (attempt ${attempt}); ${this.cache.size} downloaded files are kept.`);
    for (;;) {
      this.armDeadline();
      try {
        const result = await operation(this.context());
        this.clearTimers();
        this.completeSteps();
        this.patch({ state: "succeeded", endedAt: this.now(), wait: null }, true);
        this.addLog("info", "Finished.");
        return result;
      } catch (error) {
        this.clearTimers();
        const flag = this.flag;
        if (flag === "retry") {
          this.flag = null;
          this.controller = new AbortController();
          this.patch({ retries: this.view.retries + 1, wait: null, lastProgressAt: this.now(), steps: this.freshSteps(), pastPointOfNoReturn: false }, true);
          continue;
        }
        if (flag === "cancel") {
          this.patch({ state: "cancelled", endedAt: this.now(), wait: null, cancelling: false }, true);
          throw new RecoveryCancelledError();
        }
        if (flag !== "deadline" && isExpected?.(error)) {
          this.addLog("info", `Ended with an answer, not a failure: ${error instanceof Error ? error.name : "stopped"}.`);
          this.patch({ state: "cancelled", endedAt: this.now(), wait: null }, true);
          throw error;
        }
        const failure = this.describeFailure(error, flag === "deadline");
        this.addLog("error", failure.technical);
        const steps = this.view.steps.map((step) => (step.status === "current" ? { ...step, status: "failed" as const, endedAt: this.now() } : step));
        this.patch({ state: "failed", endedAt: this.now(), wait: null, failure, steps }, true);
        throw flag === "deadline" ? new RecoveryStepError("deadline", failure.technical) : error;
      }
    }
  }

  /** What the operation says it did, as the text of «Copy the technical details». */
  technicalDetails(label: string): string {
    const { view } = this;
    const iso = (at: number) => new Date(at).toISOString();
    const lines = [
      `Narrarium recovery: ${view.kind} · ${label}`,
      `Outcome: ${view.state}${view.failure ? ` (${view.failure.code}${view.failure.status ? ` ${view.failure.status}` : ""} at step ${view.failure.stepId}${view.failure.path ? `, ${view.failure.path}` : ""})` : ""}`,
      `Started: ${iso(view.startedAt)}${view.endedAt ? ` · ended: ${iso(view.endedAt)}` : ""} · attempts: ${view.attempt} · requests: ${view.requests} · retries: ${view.retries} · request failures: ${view.failures}`,
      `Files: this device ${view.facts.localFiles ?? "?"}, GitHub ${view.facts.remoteFiles ?? "?"}, unchanged ${view.facts.unchangedFiles ?? "?"}`,
      ...view.steps.map((step) => `Step ${step.id}: ${step.status}${step.startedAt ? ` ${iso(step.startedAt)}` : ""}${step.endedAt && step.startedAt ? ` (${Math.round((step.endedAt - step.startedAt) / 1000)} s)` : ""}${step.total !== undefined ? ` ${step.done ?? 0}/${step.total}` : ""}`),
      "",
      ...this.entries.map((entry) => `${iso(entry.at)} ${entry.level.toUpperCase()} ${entry.text}`),
    ];
    return lines.join("\n");
  }

  private freshSteps(): RecoveryStepView[] { return RECOVERY_STEPS[this.kind].map((id) => ({ id, status: "pending" as const })); }

  private context(): RecoveryContext {
    const observer: TransportObserver = {
      request: (record) => this.onRequest(record),
      waiting: (wait) => this.onWait(wait),
      alive: () => this.touch(),
    };
    return {
      signal: this.controller.signal,
      step: (id, facts) => this.startStep(id, facts),
      progress: (progress) => this.onProgress(progress),
      facts: (facts) => this.patch({ facts: { ...this.view.facts, ...facts } }, true),
      pointOfNoReturn: () => this.crossPointOfNoReturn(),
      replaced: () => { this.patch({ replaced: true }, true); this.addLog("info", "Replaced: the previous version is kept as a safety copy."); },
      log: (level, text) => this.addLog(level, text),
      observer,
      cacheGet: (sha) => this.cache.get(sha),
      cachePut: (sha, bytes) => {
        if (this.cache.has(sha) || this.cacheBytes + bytes.byteLength > CACHE_LIMIT_BYTES) return;
        this.cache.set(sha, bytes);
        this.cacheBytes += bytes.byteLength;
      },
    };
  }

  private startStep(id: RecoveryStepId, facts?: RecoveryFacts): void {
    const at = this.now();
    const index = RECOVERY_STEPS[this.kind].indexOf(id);
    if (index < 0) return;
    const steps = this.view.steps.map((step, position): RecoveryStepView => {
      if (position < index) return step.status === "done" ? step : { ...step, status: "done", startedAt: step.startedAt ?? at, endedAt: step.endedAt ?? at };
      if (position === index) return step.status === "current" ? step : { id, status: "current", startedAt: at };
      return step;
    });
    this.patch({ steps, wait: null, lastProgressAt: at, ...(facts ? { facts: { ...this.view.facts, ...facts } } : {}) }, true);
    this.addLog("info", `Step ${id}.`);
  }

  private onProgress(progress: { done?: number; total?: number; bytes?: number; totalBytes?: number; path?: string }): void {
    const steps = this.view.steps.map((step) => (step.status === "current"
      ? { ...step, ...(progress.done !== undefined ? { done: progress.done } : {}), ...(progress.total !== undefined ? { total: progress.total } : {}), ...(progress.bytes !== undefined ? { bytes: progress.bytes } : {}), ...(progress.totalBytes !== undefined ? { totalBytes: progress.totalBytes } : {}) }
      : step));
    this.patch({ steps, lastProgressAt: this.now(), ...(progress.path ? { facts: { ...this.view.facts, path: progress.path } } : {}) });
  }

  private touch(): void {
    this.view = { ...this.view, lastProgressAt: this.now() };
    if (this.now() - this.publishedAt >= 1_000) this.schedulePublish();
  }

  private onRequest(record: TransportRequestRecord): void {
    const failed = record.outcome !== "ok" && record.outcome !== "aborted";
    if (failed) this.lastFailingRequest = record;
    this.view = { ...this.view, requests: this.view.requests + 1, failures: this.view.failures + (failed ? 1 : 0) };
    if (failed) this.addLog("warn", `${record.method} ${record.path} → ${record.status ?? record.outcome} after ${record.ms} ms (try ${record.attempt})`);
    else if (this.entries.length < 60 || record.ms > 5_000) this.addLog("info", `${record.method} ${record.path} → ${record.status} in ${record.ms} ms`);
    this.schedulePublish();
  }

  private onWait(wait: TransportWait | null): void {
    // A pause is not progress: the time without news keeps counting through it.
    if (!wait) { this.patch({ wait: null }, true); return; }
    this.addLog("warn", wait.kind === "rate-limit" ? `GitHub asks to slow down (${wait.status}); waiting until ${new Date(wait.until).toISOString()}.` : `Trying ${wait.path} again at ${new Date(wait.until).toISOString()} (try ${wait.attempt} of ${wait.maxAttempts}).`);
    this.patch({ wait: { kind: wait.kind, since: this.now(), until: wait.until, status: wait.status, attempt: wait.attempt, maxAttempts: wait.maxAttempts, path: wait.path } }, true);
  }

  private crossPointOfNoReturn(): void {
    this.clearTimers();
    this.patch({ pastPointOfNoReturn: true, lastProgressAt: this.now() }, true);
    this.addLog("info", "Point of no return: the copy is being replaced; the previous version is kept as a safety copy.");
  }

  private armDeadline(): void {
    clearTimeout(this.deadlineTimer);
    this.deadlineTimer = setTimeout(() => {
      if (this.view.state !== "running" || this.view.pastPointOfNoReturn) return;
      this.flag = "deadline";
      this.controller.abort(abortReason());
    }, this.deadlineMs);
  }

  private clearTimers(): void { clearTimeout(this.deadlineTimer); }

  private completeSteps(): void {
    const at = this.now();
    this.view = { ...this.view, steps: this.view.steps.map((step) => (step.status === "done" ? step : { ...step, status: "done", startedAt: step.startedAt ?? at, endedAt: at })) };
  }

  private describeFailure(error: unknown, deadline: boolean): RecoveryFailure {
    const current = this.view.steps.find((step) => step.status === "current")?.id ?? RECOVERY_STEPS[this.kind][0];
    const safe: RecoveryFailure["safe"] = this.view.replaced ? "safety-copy" : "unchanged";
    if (deadline) return { code: "deadline", stepId: current, safe, technical: `Stopped: no end after ${Math.round(this.deadlineMs / 60_000)} minutes at step ${current}.` };
    if (error instanceof RecoveryStepError) return { code: error.code, stepId: current, safe, technical: `${error.code}: ${error.message}` };
    const classified = classifyRepositoryError(error, "read");
    const request = this.lastFailingRequest;
    const resetAt = classified.details?.rateLimitReset ? Date.parse(classified.details.rateLimitReset) : request?.resetAt;
    const message = error instanceof Error ? error.message.slice(0, 300) : String(error).slice(0, 300);
    return {
      code: classified.kind,
      stepId: current,
      safe,
      status: classified.status ?? request?.status,
      ...(request ? { path: request.path } : {}),
      ...(resetAt ? { resetAt } : {}),
      technical: `${classified.kind}${classified.status ? ` ${classified.status}` : ""} at step ${current}${request ? ` (${request.method} ${request.path})` : ""}: ${message}`,
    };
  }

  private addLog(level: RecoveryLogEntry["level"], text: string): void {
    this.entries = [...this.entries.slice(-(LOG_LIMIT - 1)), { at: this.now(), level, text }];
    this.schedulePublish();
  }

  private patch(change: Partial<RecoveryView>, immediate = false): void {
    this.view = { ...this.view, ...change };
    if (immediate) this.flush(); else this.schedulePublish();
  }

  private schedulePublish(): void {
    if (this.flushTimer !== undefined) return;
    this.flushTimer = setTimeout(() => this.flush(), this.throttleMs);
  }

  private flush(): void {
    clearTimeout(this.flushTimer);
    this.flushTimer = undefined;
    this.publishedAt = this.now();
    this.publishSnapshot({ view: this.view, log: this.entries });
  }
}
