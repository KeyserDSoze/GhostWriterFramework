import type { AiRuntimeConfig } from "../ai/config.js";
import { BookConflictError, type BookCommitResult, type BookFileChange, type BookFileContent, type BookFileEntry, type BookStore } from "../book/store.js";
import type { FrozenChapterResult, FrozenStatus } from "../autopilot/frozen.js";
import type { AiCallField, AiCallTask, AiCallTaskHeader, AiCallTaskPage } from "../autopilot/calls/types.js";
import type { PilotEdit, PilotEditResult } from "../autopilot/pilot-types.js";
import type { AcknowledgePlanningGateInput, AuthorChoicesAnswer, AutopilotSnapshot, ContinueQualityReviewInput, FrozenAction, FrozenChangeKind, InterventionInput, QuestionAnswer, StartOptions } from "../autopilot/types.js";
import { linkedSignal } from "../util/abort.js";
import {
  ServerSentEventParser,
  bookRoute,
  normalizeServerUrl,
  randomNonce,
  verifyServerIdentity,
  type AskDirectorRequest,
  type AskDirectorResponse,
  type ServerResearchAnswer,
  type ServerResearchRequest,
  type ConnectGitHubRequest,
  type KeepCallTaskRequest,
  type ErrorResponse,
  type EventsResponse,
  type FreezeChapterRequest,
  type GithubConflictsResponse,
  type ResolveFrozenChangeRequest,
  type ReviseChaptersRequest,
  type BookCorrectionsRequest,
  type ReviewBookRequest,
  type ReviseAnnotationsRequest,
  type RevisionCampaignResponse,
  type PairingRequest,
  type PairingResult,
  type PauseAutopilotMode,
  type ResolveProposalsRequest,
  type ResolveProposalsStatus,
  type ReadFilesResponse,
  type RegisterBookRequest,
  type ResolveGithubConflictsRequest,
  type ResolveGithubConflictsResponse,
  type RetryNowResponse,
  type ServerAiStatus,
  type ServerBookSummary,
  type ServerCallText,
  type ServerDeleteCallsResponse,
  type ServerGitHubConnection,
  type ServerIdentityCheck,
  type ServerInfo,
  type ServerManifest,
  type ServerSession,
  type ServerStreamMessage,
  type ServerUpdateAccepted,
  type ServerUpdateInfo,
  type ServerUpdateRequest,
  type UpdateAutopilotOptionsRequest,
  type UpdateAutopilotRuleRequest,
  type ServerMcpClient,
  type ServerMcpStatus,
  type UpdateMcpRequest,
} from "./protocol.js";

export class ServerRequestError extends Error {
  /**
   * What the server's answer said besides its `code` and its `message`: the files without a choice of a `choice_missing`, the conflicts as they are now
   * of a `conflicts_changed`, and so on. Empty when it said nothing else, and for a failure that is not an answer of the server.
   */
  readonly details: Record<string, unknown>;

  constructor(message: string, readonly status: number, readonly code: string, details: Record<string, unknown> = {}) {
    super(message);
    this.name = "ServerRequestError";
    this.details = details;
  }
}

export interface NarrariumServerClientOptions {
  baseUrl: string;
  token: string;
  fetch?: typeof fetch;
  /** Per-request timeout (default 60 s; streams are not limited). */
  timeoutMs?: number;
}

/** Typed client of the personal server API, shared by the web app and the CLI. */
export class NarrariumServerClient {
  readonly baseUrl: string;
  private readonly token: string;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;

  constructor(options: NarrariumServerClientOptions) {
    this.baseUrl = normalizeServerUrl(options.baseUrl);
    this.token = options.token.trim();
    this.fetchImpl = options.fetch ?? ((input, init) => fetch(input, init));
    this.timeoutMs = options.timeoutMs ?? 60_000;
  }

  private async request<T>(method: string, path: string, body?: unknown, options: { auth?: boolean; timeoutMs?: number; signal?: AbortSignal } = {}): Promise<T> {
    const timer = linkedSignal(options.signal, options.timeoutMs ?? this.timeoutMs);
    try {
      let response: Response;
      try {
        response = await this.fetchImpl(`${this.baseUrl}${path}`, {
          method,
          headers: {
            accept: "application/json",
            ...(body === undefined ? {} : { "content-type": "application/json" }),
            ...(options.auth === false ? {} : { authorization: `Bearer ${this.token}` }),
          },
          body: body === undefined ? undefined : JSON.stringify(body),
          signal: timer.signal,
          cache: "no-store",
          credentials: "omit",
        });
      } catch (error) {
        if (options.signal?.aborted) throw error;
        throw new ServerRequestError(timer.timedOut() ? "The personal server did not answer in time." : `The personal server is not reachable at ${this.baseUrl}.`, 0, "unreachable");
      }
      const text = await response.text();
      let payload: unknown = undefined;
      if (text) {
        try {
          payload = JSON.parse(text);
        } catch {
          throw new ServerRequestError(`Unexpected reply from the personal server (HTTP ${response.status}).`, response.status, "invalid_reply");
        }
      }
      if (!response.ok) {
        const error = (payload && typeof payload === "object" && !Array.isArray(payload) ? payload : {}) as Partial<ErrorResponse> & Record<string, unknown>;
        const { code: _code, message: _message, ...details } = error;
        throw new ServerRequestError(error.message || `The personal server answered HTTP ${response.status}.`, response.status, error.code || "http_error", details);
      }
      return payload as T;
    } finally {
      timer.dispose();
    }
  }

  info(nonce?: string): Promise<ServerInfo> {
    return this.request("GET", `/api/v1/info${nonce ? `?nonce=${encodeURIComponent(nonce)}` : ""}`, undefined, { auth: false, timeoutMs: 10_000 });
  }

  /** Ask the server to sign a fresh nonce and check it (see `verifyServerIdentity`). */
  async verifiedInfo(): Promise<{ info: ServerInfo; identity: ServerIdentityCheck }> {
    const nonce = randomNonce();
    const info = await this.info(nonce);
    return { info, identity: await verifyServerIdentity(info, nonce) };
  }

  session(): Promise<ServerSession> {
    return this.request("GET", "/api/v1/session", undefined, { timeoutMs: 10_000 });
  }

  /** Revoke this client's own token: the device is disconnected from the server. */
  forgetSession(): Promise<{ revoked: boolean }> {
    return this.request("DELETE", "/api/v1/session", undefined, { timeoutMs: 10_000 });
  }

  /**
   * Sign out: revoke the token this client holds, and no other (`DELETE /api/v1/session`, with a token of any permission). A
   * token that is already revoked or unknown is already signed out: it answers `{ revoked: false }` instead of an error. A server
   * that cannot be reached is an error, because the token may still be valid there.
   */
  async signOut(): Promise<{ revoked: boolean }> {
    try {
      return await this.forgetSession();
    } catch (error) {
      if (error instanceof ServerRequestError && error.status === 401) return { revoked: false };
      throw error;
    }
  }

  /** First pairing step: send the code shown in the server's admin panel. `verification` is the four digits the owner sees next to the request. */
  requestPairing(request: PairingRequest): Promise<{ id: string; verification: string }> {
    return this.request("POST", "/api/v1/pairings", request, { auth: false, timeoutMs: 15_000 });
  }

  /** Poll a pairing until the owner approves it in the admin panel; the token is delivered once. */
  pairingResult(id: string, nonce: string): Promise<PairingResult> {
    return this.request("POST", `/api/v1/pairings/${encodeURIComponent(id)}/result`, { nonce }, { auth: false, timeoutMs: 15_000 });
  }

  updates(): Promise<ServerUpdateInfo> {
    return this.request("GET", "/api/v1/updates", undefined, { timeoutMs: 30_000 });
  }

  requestUpdate(version: string, installedVersion: string): Promise<ServerUpdateAccepted> {
    return this.request("POST", "/api/v1/updates", { version, installedVersion, confirmed: true } satisfies ServerUpdateRequest, { timeoutMs: 60_000 });
  }

  aiStatus(): Promise<ServerAiStatus> {
    return this.request("GET", "/api/v1/ai");
  }

  putAiConfig(config: AiRuntimeConfig): Promise<ServerAiStatus> {
    return this.request("PUT", "/api/v1/ai", { config });
  }

  async listBooks(): Promise<ServerBookSummary[]> {
    return (await this.request<{ books: ServerBookSummary[] }>("GET", "/api/v1/books")).books;
  }

  registerBook(bookId: string, input: RegisterBookRequest): Promise<ServerBookSummary> {
    return this.request("PUT", bookRoute(bookId), input, { timeoutMs: 300_000 });
  }

  removeBook(bookId: string): Promise<{ removed: boolean }> {
    return this.request("DELETE", bookRoute(bookId));
  }

  manifest(bookId: string): Promise<ServerManifest> {
    return this.request("GET", bookRoute(bookId, "/manifest"));
  }

  async readFiles(bookId: string, paths: string[]): Promise<BookFileContent[]> {
    return (await this.request<ReadFilesResponse>("POST", bookRoute(bookId, "/files/read"), { paths })).files;
  }

  commitFiles(bookId: string, changes: BookFileChange[], message: string): Promise<{ revision: string }> {
    return this.request("POST", bookRoute(bookId, "/files/commit"), { changes, message }, { timeoutMs: 120_000 });
  }

  syncGitHub(bookId: string): Promise<ServerBookSummary> {
    return this.request("POST", bookRoute(bookId, "/sync"), {}, { timeoutMs: 300_000 });
  }

  autopilot(bookId: string): Promise<AutopilotSnapshot> {
    return this.request("GET", bookRoute(bookId, "/autopilot"));
  }

  /** Intentionally acknowledge one exact planning revision: `POST …/autopilot/planning/acknowledge` (`AcknowledgePlanningGateInput`). */
  acknowledgeAutopilotPlanningGate(bookId: string, input: AcknowledgePlanningGateInput): Promise<AutopilotSnapshot> {
    return this.request("POST", bookRoute(bookId, "/autopilot/planning/acknowledge"), input);
  }

  /** Retry once with an optional prompt, or explicitly override one exact chapter/book quality request: `POST …/autopilot/review/continue` (`ContinueQualityReviewInput`). */
  continueAutopilotQualityReview(bookId: string, input: ContinueQualityReviewInput): Promise<AutopilotSnapshot> {
    return this.request("POST", bookRoute(bookId, "/autopilot/review/continue"), input);
  }

  /**
   * Start or resume the autopilot: `POST …/autopilot/start`, with the request as it is given (the brief, the options, the `limits` of this run, `force`, the editorial
   * runs to drive, the acknowledgement of a planning gate, the continuation of a quality review). What the server refuses comes back as a `ServerRequestError`.
   */
  startAutopilot(bookId: string, options: StartOptions & { force?: boolean } = {}, signal?: AbortSignal): Promise<AutopilotSnapshot> {
    return this.request("POST", bookRoute(bookId, "/autopilot/start"), options, { timeoutMs: 300_000, ...(signal ? { signal } : {}) });
  }

  /**
   * Ask the Director (or the Director and the Brainstormer) to resolve the drafts of the Synopsis that wait — all of them, or the ones `candidateIds` names; the newest of each
   * entry is judged and the older ones are set aside: `POST …/autopilot/resolve`, answers at once with the status (`requested` says how many drafts were named); `409 busy`
   * while a run is active, `400` for `candidateIds` together with `rest`.
   */
  resolveProposals(bookId: string, input: ResolveProposalsRequest): Promise<ResolveProposalsStatus> {
    return this.request("POST", bookRoute(bookId, "/autopilot/resolve"), input);
  }

  /** Edit the pilot's plan of a stopped or running pilot: `PATCH …/autopilot/pilot` (`PilotEdit`); `400 invalid_request` with the problems, `409` when a stage that is done is touched. */
  updatePilot(bookId: string, edit: PilotEdit): Promise<PilotEditResult & { snapshot: AutopilotSnapshot }> {
    return this.request("PATCH", bookRoute(bookId, "/autopilot/pilot"), edit);
  }

  /** Where the resolution of the proposals is (`GET …/autopilot/resolve`): idle, running with its progress, done with what happened to each draft, failed or cancelled. */
  resolveProposalsStatus(bookId: string): Promise<ResolveProposalsStatus> {
    return this.request("GET", bookRoute(bookId, "/autopilot/resolve"));
  }

  /** Stop the resolution that goes on (`DELETE …/autopilot/resolve`): what was decided stays decided. */
  cancelResolveProposals(bookId: string): Promise<ResolveProposalsStatus> {
    return this.request("DELETE", bookRoute(bookId, "/autopilot/resolve"));
  }

  /** Pause the autopilot (`now`, `after-step`, `after-chapter`), or take back a pause that waits (`cancel`): `POST …/autopilot/pause`. */
  pauseAutopilot(bookId: string, mode: PauseAutopilotMode): Promise<AutopilotSnapshot> {
    return this.request("POST", bookRoute(bookId, "/autopilot/pause"), { mode });
  }

  /**
   * Change where the book is published, whether the run pauses after every chapter, what to do with a change of a frozen chapter and «Resume
   * after a restart», also while a run goes on: `PUT …/autopilot/options`. `publishEvery: null` takes the choice back.
   * Answers the snapshot, like `configureAutopilot`.
   */
  updateAutopilotOptions(bookId: string, input: UpdateAutopilotOptionsRequest): Promise<AutopilotSnapshot> {
    return this.request("PUT", bookRoute(bookId, "/autopilot/options"), input);
  }

  /**
   * «Retry now»: end the wait before the next attempt of a failed step (a quick retry), so that the attempt starts at
   * once: `POST …/autopilot/retry-now`, with no body. Answers the snapshot with `skipped`: `false` when the run was not waiting, and nothing happened.
   */
  retryNow(bookId: string): Promise<RetryNowResponse> {
    return this.request("POST", bookRoute(bookId, "/autopilot/retry-now"));
  }

  /**
   * The files of a GitHub book that changed both on the server and on GitHub since they parted, a page at a time: `GET …/github-conflicts?offset=&limit=`
   * (permission `read`). The server fetches GitHub first and compares without changing anything. `409 no_remote` for a book that is not on GitHub, or a
   * server without `git` (a host checks `serverSupportsGithubConflicts` before it offers this).
   */
  listGithubConflicts(bookId: string, page: { offset?: number; limit?: number } = {}): Promise<GithubConflictsResponse> {
    const query = new URLSearchParams();
    if (page.offset !== undefined) query.set("offset", String(page.offset));
    if (page.limit !== undefined) query.set("limit", String(page.limit));
    const search = query.toString();
    return this.request("GET", bookRoute(bookId, `/github-conflicts${search ? `?${search}` : ""}`));
  }

  /**
   * Resolve them: `POST …/github-conflicts/resolve` with the version to keep of each file (permission `write`). The server merges GitHub into its work (one
   * merge commit) and pushes it. A refusal is a `ServerRequestError` whose `details` carry what the server said with it: `400 choice_missing` (`paths`,
   * `missing`), `409 conflicts_changed` (the conflicts as they are now, as `listGithubConflicts` gives them), `409 not_conflicted`, `409 no_remote`,
   * `409 busy` (a run is active), `422 invalid_github_path`, `503 maintenance`.
   */
  resolveGithubConflicts(bookId: string, request: ResolveGithubConflictsRequest): Promise<ResolveGithubConflictsResponse> {
    return this.request("POST", bookRoute(bookId, "/github-conflicts/resolve"), request, { timeoutMs: 300_000 });
  }

  /**
   * The server's own GitHub connection as it is now: `GET /api/v1/github/connection` (permission `read`). While it is `pending` the answer carries the code the
   * owner types on github.com; the server finishes the connection by itself, so a page only reads this.
   */
  githubConnection(): Promise<ServerGitHubConnection> {
    return this.request("GET", "/api/v1/github/connection", undefined, { timeoutMs: 15_000 });
  }

  /**
   * Start the connection: `POST /api/v1/github/connection` (permission `write`). The server asks GitHub for a device code with the public `clientId` and answers the status `pending`
   * (with the code to type on github.com), or `disconnected` with the `problem` when GitHub refused (for example `device-flow-disabled`); it then waits for the owner by itself. The
   * `clientId` and the `broker` are pinned: `409 github_connection_exists` while a connection is connected or waiting, or when they differ from the pinned ones after a loss; `422 invalid_url`
   * for a broker that is not https (or plain http on this computer), has credentials, a query or a fragment, or is not on the owner's list (`githubConnection.allowedBrokerOrigins`).
   */
  connectGitHub(request: ConnectGitHubRequest): Promise<ServerGitHubConnection> {
    return this.request("POST", "/api/v1/github/connection", request, { timeoutMs: 60_000 });
  }

  /**
   * Disconnect: `DELETE /api/v1/github/connection` (permission `write`). The server asks the broker to revoke its own token (best effort) and deletes the stored pair; the books that used
   * the connection stop with `github_connection_required` until it is connected again. Already disconnected is not an error. Answers the status.
   */
  disconnectGitHub(): Promise<ServerGitHubConnection> {
    return this.request("DELETE", "/api/v1/github/connection", undefined, { timeoutMs: 60_000 });
  }

  /**
   * The tasks of a book whose AI calls the server kept, newest first, a page at a time: `GET …/autopilot/calls?before=&limit=` (permission `read`). Each entry is the task's
   * header (title, kind, chapter, status, times, how many calls, how many bytes, pinned or not); `next` is the cursor to give as `before` for the following page, or `null`
   * on the last one. `limit` is 1 to `SERVER_CALLS_MAX_PAGE_LIMIT` (default `SERVER_CALLS_PAGE_LIMIT`).
   */
  listCalls(bookId: string, page: { before?: string; limit?: number } = {}): Promise<AiCallTaskPage> {
    const query = new URLSearchParams();
    if (page.before !== undefined) query.set("before", page.before);
    if (page.limit !== undefined) query.set("limit", String(page.limit));
    const search = query.toString();
    return this.request("GET", bookRoute(bookId, `/autopilot/calls${search ? `?${search}` : ""}`));
  }

  /**
   * One task with its calls in the order they were made, without their texts: `GET …/autopilot/calls/tasks/:activityId` (permission `read`). Each call says what it is, which model answered, how it
   * ended, how big its texts are and what each provider attempt did. `404 call_task_not_found` when the server holds no such task.
   */
  readCallTask(bookId: string, activityId: string): Promise<AiCallTask> {
    return this.request("GET", bookRoute(bookId, `/autopilot/calls/tasks/${encodeURIComponent(activityId)}`));
  }

  /**
   * The kept text of one call, a piece at a time: `GET …/autopilot/calls/:callId/text?field=&attempt=&from=&limit=` (permission `read`). `field` is `system`, `user` or `response`; `attempt` names the
   * response of a provider attempt (from 1; the last one that has text when it is left out); `from` is a byte offset (default 0) and `limit` at most `SERVER_CALL_TEXT_MAX_BYTES`. The answer says where it
   * starts, where the next piece does, how much is kept now and whether the call is over (`ServerCallText`): a view that follows a running call asks again from `next` once a second.
   * `404 call_not_found` when the server does not hold the call.
   */
  readCallText(bookId: string, callId: string, options: { field: AiCallField; attempt?: number; from?: number; limit?: number }): Promise<ServerCallText> {
    const query = new URLSearchParams({ field: options.field });
    if (options.attempt !== undefined) query.set("attempt", String(options.attempt));
    if (options.from !== undefined) query.set("from", String(options.from));
    if (options.limit !== undefined) query.set("limit", String(options.limit));
    return this.request("GET", bookRoute(bookId, `/autopilot/calls/${encodeURIComponent(callId)}/text?${query.toString()}`));
  }

  /**
   * Keep a task (`pinned: true`: it is never dropped to make room, but it counts against the budget) or let it go: `PUT …/autopilot/calls/tasks/:activityId/keep` (permission `run`). Answers the task's header
   * as it is now. `404 call_task_not_found` when the server holds no such task.
   */
  keepCallTask(bookId: string, activityId: string, pinned: boolean): Promise<AiCallTaskHeader> {
    const body: KeepCallTaskRequest = { pinned };
    return this.request("PUT", bookRoute(bookId, `/autopilot/calls/tasks/${encodeURIComponent(activityId)}/keep`), body);
  }

  /**
   * Delete every AI call record of the book on the server, the pinned tasks too: `DELETE …/autopilot/calls` (permission `run`). Answers what it removed. What a browser or an account copied stays where
   * it was copied. Never touches the book itself.
   */
  deleteCalls(bookId: string): Promise<ServerDeleteCallsResponse> {
    return this.request("DELETE", bookRoute(bookId, "/autopilot/calls"));
  }

  /** The short name of `updateAutopilotOptions`. */
  updateOptions(bookId: string, input: UpdateAutopilotOptionsRequest): Promise<AutopilotSnapshot> {
    return this.updateAutopilotOptions(bookId, input);
  }

  /**
   * Replace the text of the permanent rule at `index`: `PUT …/autopilot/rules/:index` with `{ text, expectedText? }`. `expectedText` is the rule as the
   * author saw it: when the rule is no longer that, nothing is written and the server answers 409 `rule_changed`. Answers the snapshot, like
   * `configureAutopilot`; a rule it refuses is a `ServerRequestError` with the status and the code of the server (`rule_empty`, `rule_too_long`,
   * `rule_duplicate`, `rule_not_found`).
   */
  updateRule(bookId: string, index: number, text: string, expectedText?: string): Promise<AutopilotSnapshot> {
    const body: UpdateAutopilotRuleRequest = { text, ...(expectedText === undefined ? {} : { expectedText }) };
    return this.request("PUT", bookRoute(bookId, `/autopilot/rules/${encodeURIComponent(String(index))}`), body);
  }

  /** Remove the permanent rule at `index`, with the same check of `expectedText` (in the query): `DELETE …/autopilot/rules/:index?expectedText=…`. Answers the snapshot. */
  removeRule(bookId: string, index: number, expectedText?: string): Promise<AutopilotSnapshot> {
    const query = expectedText === undefined ? "" : `?expectedText=${encodeURIComponent(expectedText)}`;
    return this.request("DELETE", bookRoute(bookId, `/autopilot/rules/${encodeURIComponent(String(index))}${query}`));
  }

  intervene(bookId: string, input: InterventionInput): Promise<AutopilotSnapshot> {
    return this.request("POST", bookRoute(bookId, "/autopilot/intervene"), input);
  }

  answer(bookId: string, input: QuestionAnswer): Promise<AutopilotSnapshot> {
    return this.request("POST", bookRoute(bookId, "/autopilot/answer"), input);
  }

  /**
   * Answer the questions the director asked at a checkpoint (`AutopilotSnapshot.state.authorChoices`): `POST …/autopilot/choices` with `{ setId, answers }` (permission `run`), one answer per
   * question (`optionId` or `text`; a question left out accepts the recommended option). Answers the snapshot; `409 choices_closed` when the choices are no longer open.
   */
  answerChoices(bookId: string, input: AuthorChoicesAnswer): Promise<AutopilotSnapshot> {
    return this.request("POST", bookRoute(bookId, "/autopilot/choices"), input);
  }

  /** The changes of frozen chapters (and of the outline of written ones) and what can be done with each: `GET …/autopilot/frozen`. */
  frozenStatus(bookId: string): Promise<FrozenStatus> {
    return this.request("GET", bookRoute(bookId, "/autopilot/frozen"));
  }

  /**
   * Decide about the change of a chapter: `POST …/autopilot/frozen/:number` with `{ action, kind?, note? }` (`ResolveFrozenChangeRequest`).
   * Answers the status after it. A refusal is a `ServerRequestError` with the code of the engine's `FrozenChapterError`
   * (`chapter_not_found`, `not_changed`, `invalid_action`).
   */
  resolveFrozenChange(bookId: string, number: number, action: FrozenAction, options: { kind?: FrozenChangeKind; note?: string } = {}): Promise<FrozenStatus> {
    const body: ResolveFrozenChangeRequest = { action, ...(options.kind ? { kind: options.kind } : {}), ...(options.note !== undefined ? { note: options.note } : {}) };
    return this.request("POST", bookRoute(bookId, `/autopilot/frozen/${encodeURIComponent(String(number))}`), body);
  }

  /**
   * Revise these chapters now, for this reason, in order, then go on with the plan: `POST …/autopilot/campaign` (`ReviseChaptersRequest`, the engine's
   * `AutopilotSession.reviseChapters`). A refusal is a `ServerRequestError` with the code of the engine's `RevisionCampaignError` (`invalid_request`,
   * `campaign_active`, `not_changed`, `stale`).
   */
  reviseChapters(bookId: string, request: ReviseChaptersRequest): Promise<RevisionCampaignResponse> {
    return this.request("POST", bookRoute(bookId, "/autopilot/campaign"), request);
  }

  /**
   * Review the finished book again to a target: `POST …/autopilot/review` (`ReviewBookRequest`, the engine's `AutopilotSession.reviewBook`). A refusal carries
   * the code of the engine's `RevisionCampaignError` (`invalid_request`, `not_finished`, `campaign_active`, `nothing_to_review`). Nothing is started.
   */
  reviewBook(bookId: string, request: ReviewBookRequest): Promise<RevisionCampaignResponse> {
    return this.request("POST", bookRoute(bookId, "/autopilot/review"), request);
  }

  /**
   * Decide about the corrections of the whole book that wait for the author: `POST …/autopilot/review/corrections` (`BookCorrectionsRequest`, the engine's
   * `AutopilotSession.decideBookCorrections`). A refusal carries the code of the engine's `RevisionCampaignError` (`invalid_request`, `no_proposal`, `stale`).
   * Nothing is started.
   */
  decideBookCorrections(bookId: string, request: BookCorrectionsRequest): Promise<RevisionCampaignResponse> {
    return this.request("POST", bookRoute(bookId, "/autopilot/review/corrections"), request);
  }

  /**
   * Rewrite the passages the author marked: `POST …/autopilot/annotations` (`ReviseAnnotationsInput`, the engine's `AutopilotSession.reviseAnnotations`). A refusal
   * carries the code of the engine's `RevisionCampaignError`. Nothing is started.
   */
  reviseAnnotations(bookId: string, request: ReviseAnnotationsRequest): Promise<RevisionCampaignResponse> {
    return this.request("POST", bookRoute(bookId, "/autopilot/annotations"), request);
  }

  /** Cancel the chapters of the campaign that wait (the one being worked finishes; a review of the book ends with it): `DELETE …/autopilot/campaign`. */
  cancelRevisionCampaign(bookId: string): Promise<RevisionCampaignResponse> {
    return this.request("DELETE", bookRoute(bookId, "/autopilot/campaign"));
  }

  /** Freeze a chapter by hand (`frozen: true`), or take its record away: `POST …/chapters/:slug/freeze` with `{ frozen }`. Answers the chapter's record now. */
  freezeChapter(bookId: string, slug: string, frozen = true): Promise<FrozenChapterResult> {
    const body: FreezeChapterRequest = { frozen };
    return this.request("POST", bookRoute(bookId, `/chapters/${encodeURIComponent(slug)}/freeze`), body);
  }

  /** Change the brief or the options while the autopilot is not running: `POST …/autopilot/configure`, with the request as it is given. */
  configureAutopilot(bookId: string, input: StartOptions): Promise<AutopilotSnapshot> {
    return this.request("POST", bookRoute(bookId, "/autopilot/configure"), input);
  }

  resetAutopilot(bookId: string): Promise<AutopilotSnapshot> {
    return this.request("POST", bookRoute(bookId, "/autopilot/reset"), {});
  }

  events(bookId: string, since = 0): Promise<EventsResponse> {
    return this.request("GET", bookRoute(bookId, `/autopilot/events?since=${since}`));
  }

  askDirector(bookId: string, input: AskDirectorRequest, signal?: AbortSignal): Promise<AskDirectorResponse> {
    return this.request("POST", bookRoute(bookId, "/director/ask"), input, { timeoutMs: 600_000, signal });
  }

  /** A research of the book made on the server, through its network and its keys (`POST …/research`, needs `run`); its report is saved in the book there. */
  research(bookId: string, input: ServerResearchRequest, signal?: AbortSignal): Promise<ServerResearchAnswer> {
    return this.request("POST", bookRoute(bookId, "/research"), input, { timeoutMs: 300_000, signal });
  }

  /**
   * The MCP endpoint of a book: `GET …/mcp` needs `read` and answers whether it is on, its slug, the address an assistant connects to, how many apps are connected
   * through OAuth and where the OAuth server is. The answer is passed on as the server gave it; `404 book_not_found` for a book that is not there.
   */
  mcpStatus(bookId: string): Promise<ServerMcpStatus> {
    return this.request("GET", bookRoute(bookId, "/mcp"));
  }

  /**
   * Switch a book's MCP on or off and/or give it another slug: `PUT …/mcp` with `{ enabled?, slug? }` (needs `write`). Only what is given is sent, and only those two
   * things; a `false` is a value. Answers the status after the change. Switching off, or a new slug, disconnects the apps of the book. The server refuses with
   * `400 invalid_slug`, `409 slug_taken` (another book has it), `400 invalid_request` (nothing to change), `404 book_not_found` and `503 maintenance`: each is a
   * `ServerRequestError` with the status and the code of the server.
   */
  updateMcp(bookId: string, input: UpdateMcpRequest): Promise<ServerMcpStatus> {
    const body: UpdateMcpRequest = { ...(input.enabled === undefined ? {} : { enabled: input.enabled }), ...(input.slug === undefined ? {} : { slug: input.slug }) };
    return this.request("PUT", bookRoute(bookId, "/mcp"), body);
  }

  /**
   * The apps connected to a book through OAuth: `GET …/mcp/clients` needs `write`, because it says who may change the book. Answers the list, which is empty when
   * nothing is connected (and for an answer that has no list: a host never has to guard for it). Each entry is as the server gave it.
   */
  async listMcpClients(bookId: string): Promise<ServerMcpClient[]> {
    const answer = await this.request<{ clients?: unknown } | null | undefined>("GET", bookRoute(bookId, "/mcp/clients"));
    const clients = answer?.clients;
    return Array.isArray(clients) ? (clients as ServerMcpClient[]) : [];
  }

  /**
   * Disconnect an app: `DELETE …/mcp/clients/:id` (needs `write`), with the `id` of the entry that `listMcpClients` gave (the connection's, not the app's). Its next call is
   * refused and its tokens are useless; the app has to ask the owner again. Answers `{ revoked: true }`; `404 client_missing` when the book has no such connection (it was
   * revoked already, or belongs to another book), told apart from `404 book_not_found` by the code.
   */
  revokeMcpClient(bookId: string, id: string): Promise<{ revoked: boolean }> {
    return this.request("DELETE", bookRoute(bookId, `/mcp/clients/${encodeURIComponent(id)}`));
  }

  /**
   * Follow the live stream of every book until the signal aborts or the server closes it.
   * Uses `fetch` so the token travels in a header, never in the URL.
   */
  async stream(onMessage: (message: ServerStreamMessage) => void, signal: AbortSignal): Promise<void> {
    const response = await this.fetchImpl(`${this.baseUrl}/api/v1/events`, {
      headers: { accept: "text/event-stream", authorization: `Bearer ${this.token}` },
      signal,
      cache: "no-store",
      credentials: "omit",
    });
    if (!response.ok || !response.body) throw new ServerRequestError(`The live stream is not available (HTTP ${response.status}).`, response.status, "stream_unavailable");
    const parser = new ServerSentEventParser((event, data) => {
      try {
        onMessage({ event, data: JSON.parse(data) } as ServerStreamMessage);
      } catch {
        // Ignore malformed frames.
      }
    });
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      parser.push(decoder.decode(value, { stream: true }));
    }
  }
}

/** Paths asked of the server in one request: it answers up to 100 and 16 MiB. */
const READ_CHUNK_PATHS = 50;

/** The server refuses what it was asked to read in one request: too many bytes (`413`), or too many paths (`too_many_paths`). */
function isTooMuchToRead(error: unknown): boolean {
  return error instanceof ServerRequestError && (error.status === 413 || error.code === "too_many_paths");
}

/** A `BookStore` backed by the files of a book hosted on the personal server. */
export function remoteBookStore(client: NarrariumServerClient, bookId: string): BookStore {
  /** One request for the paths; a refusal because it is too much splits it in halves, down to one path. */
  async function readChunk(paths: string[]): Promise<BookFileContent[]> {
    try {
      const rank = (file: BookFileContent) => paths.indexOf(file.path) + 1 || paths.length + 1;
      return (await client.readFiles(bookId, paths)).sort((left, right) => rank(left) - rank(right));
    } catch (error) {
      if (!isTooMuchToRead(error) || paths.length <= 1) throw error;
      const middle = Math.ceil(paths.length / 2);
      return [...await readChunk(paths.slice(0, middle)), ...await readChunk(paths.slice(middle))];
    }
  }

  return {
    async list(): Promise<BookFileEntry[]> {
      return (await client.manifest(bookId)).files;
    },
    async read(path: string): Promise<BookFileContent | null> {
      return (await client.readFiles(bookId, [path]))[0] ?? null;
    },
    async readMany(paths: string[]): Promise<BookFileContent[]> {
      const unique = [...new Set(paths)];
      const files: BookFileContent[] = [];
      for (let start = 0; start < unique.length; start += READ_CHUNK_PATHS) files.push(...await readChunk(unique.slice(start, start + READ_CHUNK_PATHS)));
      return files;
    },
    async commit(changes: BookFileChange[], message: string): Promise<BookCommitResult> {
      try {
        return await client.commitFiles(bookId, changes, message);
      } catch (error) {
        if (error instanceof ServerRequestError && error.status === 409) throw new BookConflictError(error.message);
        throw error;
      }
    },
  };
}

/** What is known while the owner is asked to approve a pairing. */
export interface PairingWaiting {
  /** The four digits the owner sees next to the request in the admin panel: show them, so that the owner can tell this device's request from another one. */
  verification: string;
}

export interface PairWithServerOptions {
  baseUrl: string;
  /** Nine-digit code generated in the server's admin panel. */
  code: string;
  /** Name of this client as the owner will see it. */
  label: string;
  signal?: AbortSignal;
  /** Called once the code is accepted, while the owner has to approve the request. */
  onWaitingApproval?: (request: PairingWaiting) => void;
  /** Called with everything the pairing found out (the token and the verification digits) just before `pairWithServer` answers the token. */
  onPaired?: (pairing: ServerPairing) => void;
  pollMs?: number;
  fetch?: typeof fetch;
}

/** Everything a pairing found out, not only the token. */
export interface ServerPairing {
  token: string;
  /** The four digits the admin panel shows next to this client (derived from the token). */
  verification: string;
  /** The four digits the owner saw next to the request while approving it. */
  requestVerification: string;
}

/** The four digits the server derives for a pairing (`what`: the request, or the token). An answer without them is not the personal server's: an invalid reply. */
function verificationOf(value: unknown, what: string): string {
  if (typeof value === "string" && /^\d{4}$/.test(value)) return value;
  throw new ServerRequestError(`The personal server answered the pairing without the four verification digits of the ${what}.`, 502, "invalid_reply");
}

/**
 * Pair this client with a server and return what the pairing found out: send the code, wait for the owner's approval, and
 * return the token with the verification digits of the request and of the token. An answer without them is refused (`invalid_reply`).
 */
export async function pairWithServerDetailed(options: PairWithServerOptions): Promise<ServerPairing> {
  const client = new NarrariumServerClient({ baseUrl: options.baseUrl, token: "", fetch: options.fetch });
  options.signal?.throwIfAborted();
  const nonce = randomNonce();
  const requested = await client.requestPairing({ code: options.code.replace(/\D/g, ""), nonce, label: options.label.trim().slice(0, 80) || "Narrarium" });
  const requestVerification = verificationOf(requested.verification, "request");
  options.onWaitingApproval?.({ verification: requestVerification });
  const deadline = Date.now() + 5 * 60_000;
  while (Date.now() < deadline) {
    options.signal?.throwIfAborted();
    const result = await client.pairingResult(requested.id, nonce);
    if ("token" in result) {
      const pairing: ServerPairing = { token: result.token, verification: verificationOf(result.verification, "token"), requestVerification };
      options.onPaired?.(pairing);
      return pairing;
    }
    await new Promise<void>((resolve, reject) => {
      const onAbort = () => {
        clearTimeout(timer);
        reject(options.signal?.reason);
      };
      const timer = setTimeout(() => {
        options.signal?.removeEventListener("abort", onAbort);
        resolve();
      }, options.pollMs ?? 2000);
      options.signal?.addEventListener("abort", onAbort, { once: true });
    });
  }
  throw new ServerRequestError("The pairing expired before it was approved.", 408, "pairing_expired");
}

/** Pair this client with a server: send the code, wait for the owner's approval, return the token (`pairWithServerDetailed` returns more). */
export async function pairWithServer(options: PairWithServerOptions): Promise<string> {
  return (await pairWithServerDetailed(options)).token;
}
