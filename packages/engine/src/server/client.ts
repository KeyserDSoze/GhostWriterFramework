import type { AiRuntimeConfig } from "../ai/config.js";
import { BookConflictError, type BookCommitResult, type BookFileChange, type BookFileContent, type BookFileEntry, type BookStore } from "../book/store.js";
import type { FrozenChapterResult, FrozenStatus } from "../autopilot/frozen.js";
import type { AiCallField, AiCallTask, AiCallTaskHeader, AiCallTaskPage } from "../autopilot/calls/types.js";
import type { AcknowledgePlanningGateInput, AutopilotSnapshot, ContinueQualityReviewInput, FrozenAction, FrozenChangeKind, InterventionInput, QuestionAnswer, StartOptions } from "../autopilot/types.js";
import { linkedSignal } from "../util/abort.js";
import { asksEditorialRuns, serverSupportsEditorialRuns } from "./protocol-editorial.js";
import {
  ServerSentEventParser,
  bookRoute,
  normalizeServerUrl,
  randomNonce,
  serverCompatibility,
  serverHasCalls,
  serverHasOutlineBrief,
  serverSupportsAutopilotAutoResume,
  serverSupportsAutopilotRetry,
  serverSupportsDesign,
  serverSupportsGitHubConnection,
  serverSupportsDesignReview,
  serverSupportsDesignComplete,
  serverSupportsSynopsisMerge,
  serverSupportsGithubConflicts,
  serverSupportsOutlineApply,
  serverSupportsReviewBook,
  serverSupportsAnnotations,
  serverSupportsReviewPolicy,
  serverSupportsReviewTargets,
  serverSupportsPlanningGates,
  asksReviewQuality,
  serverSupportsReviewBookRound,
  serverSupportsWildcards,
  asksReviewTargets,
  asksReviewBookRound,
  asksWildcards,
  asksDesignReview,
  asksDesignFinalDecision,
  serverSupportsDesignFinalDecision,
  CAMPAIGN_FEATURES,
  verifyServerIdentity,
  type AskDirectorRequest,
  type AskDirectorResponse,
  type ConnectGitHubRequest,
  type KeepCallTaskRequest,
  type ErrorResponse,
  type EventsResponse,
  type FreezeChapterRequest,
  type GithubConflictsResponse,
  type ResolveFrozenChangeRequest,
  type ReviseChaptersRequest,
  type BookCorrectionsRequest,
  type DesignFindingRequest,
  type DesignPitchRequest,
  type DesignProposalsRequest,
  type DesignProposalsResponse,
  type ReviewBookRequest,
  type ReviseAnnotationsRequest,
  type RevisionCampaignResponse,
  type PairingRequest,
  type PairingResult,
  type PauseAutopilotMode,
  type ReadFilesResponse,
  type RegisterBookRequest,
  type ResolveGithubConflictsRequest,
  type ResolveGithubConflictsResponse,
  type RetryNowResponse,
  type ServerAiStatus,
  type ServerBookSummary,
  type ServerCallText,
  type ServerCompatibility,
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
import { asksReviewRewrite, serverSupportsDesignReviewRewrite } from "./protocol-review-rewrite.js";
import { serverSupportsFindingsResolve, serverSupportsFindingsSolutions } from "./protocol-findings-solutions.js";
import { asksDesignWildcards, serverSupportsDesignWildcards } from "./design-wildcards.js";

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

  /** First pairing step: send the code shown in the server's admin panel. `verification` (four digits the owner sees next to the request) is absent from older servers. */
  requestPairing(request: PairingRequest): Promise<{ id: string; verification?: string }> {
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

  /** Intentionally acknowledge one exact planning revision. The server must advertise `autopilot-planning-gates`. */
  async acknowledgeAutopilotPlanningGate(bookId: string, input: AcknowledgePlanningGateInput): Promise<AutopilotSnapshot> {
    const info = await this.info();
    if (!serverSupportsPlanningGates(info)) throw new ServerRequestError("This personal server cannot acknowledge planning gates (it does not announce autopilot-planning-gates).", 501, "feature_unavailable");
    return this.request("POST", bookRoute(bookId, "/autopilot/planning/acknowledge"), input);
  }

  /** Retry once with an optional prompt, or explicitly override one exact chapter/book quality request. */
  async continueAutopilotQualityReview(bookId: string, input: ContinueQualityReviewInput): Promise<AutopilotSnapshot> {
    const info = await this.info();
    if (!serverSupportsPlanningGates(info)) throw new ServerRequestError("This personal server cannot continue a quality review (it does not announce autopilot-planning-gates).", 501, "feature_unavailable");
    return this.request("POST", bookRoute(bookId, "/autopilot/review/continue"), input);
  }

  /**
   * Starting and configuring the autopilot need a server that takes the length of the book from its Scaletta (`SERVER_FEATURE_AUTOPILOT_OUTLINE_BRIEF`):
   * an older one would plan the default number of chapters and write them, ignoring the outline. The client asks the server's features and refuses
   * before anything is sent: a `ServerRequestError` with status 501 and code `feature_unavailable`, which says to update the server.
   */
  private async assertOutlineBriefSupported(info: ServerInfo): Promise<void> {
    if (!serverHasOutlineBrief(info)) {
      throw new ServerRequestError(`This personal server is too old to take the length of the book from its synopsis (it does not announce the feature autopilot-outline-brief): it would plan the default number of chapters and ignore the synopsis. Update the server, then start the autopilot again.`, 501, "feature_unavailable");
    }
  }

  /**
   * The settings that only a newer server knows go only to a server that announces them: `options.longRetry` («Retry later») to one that announces
   * `SERVER_FEATURE_AUTOPILOT_RETRY`, `options.resumeAfterRestart` («Resume after a restart») to one that announces `SERVER_FEATURE_AUTOPILOT_AUTO_RESUME`,
   * `options.review.wildcards` that turns the room on to one that announces `SERVER_FEATURE_AUTOPILOT_WILDCARDS`, and at the other points of a design
   * (`pitches`, `designPlateau`, `review`, `complete`) to one that announces `SERVER_FEATURE_AUTOPILOT_WILDCARDS_DESIGN`. An older one refuses them in the options route, and drops them from `configure` and `start` without a word. With such a setting in a request
   * (`null` and `false` included) the client asks the server's features first, and refuses for a server without it before anything is sent: a
   * `ServerRequestError` with status 501 and code `feature_unavailable`. A request without them asks nothing more.
   */
  private async assertOptionsSupported(options: unknown, known?: ServerInfo): Promise<void> {
    if (!options || typeof options !== "object") return;
    const { longRetry, resumeAfterRestart, review } = options as { longRetry?: unknown; resumeAfterRestart?: unknown; review?: unknown };
    if (longRetry === undefined && resumeAfterRestart === undefined && review === undefined) return;
    const info = known ?? await this.info();
    if (review !== undefined && !serverSupportsReviewPolicy(info)) {
      throw new ServerRequestError(`This personal server does not know the review policy of a run (it does not announce the feature autopilot-review-policy): update the server, or leave review out.`, 501, "feature_unavailable");
    }
    if (asksReviewTargets(review) && !serverSupportsReviewTargets(info)) {
      throw new ServerRequestError(`This personal server does not know the targets for the readers (it does not announce the feature autopilot-review-targets): it would review as if you had set none. Update the server, or leave readersTarget, readerTargets and readersExcluded out.`, 501, "feature_unavailable");
    }
    if (asksReviewQuality(review) && !serverSupportsPlanningGates(info)) {
      throw new ServerRequestError("This personal server does not know the versioned chapter/book quality contract (it does not announce autopilot-planning-gates): it could close below the configured target. Update the server, or leave review.quality out.", 501, "feature_unavailable");
    }
    if (asksReviewBookRound(review) && !serverSupportsReviewBookRound(info)) {
      throw new ServerRequestError(`This personal server does not know the book-level round of a review (it does not announce the feature autopilot-review-book-round): it would end the review where it always did. Update the server, or leave bookRound out.`, 501, "feature_unavailable");
    }
    if (asksWildcards(review) && !serverSupportsWildcards(info)) {
      throw new ServerRequestError(`This personal server does not know the room of the wildcards (it does not announce the feature autopilot-wildcards): it would consult nobody. Update the server, or leave wildcards out.`, 501, "feature_unavailable");
    }
    if (asksDesignWildcards(review) && !serverSupportsDesignWildcards(info)) {
      throw new ServerRequestError(`This personal server does not know the room of the wildcards before the pitches, at a stall of the reviews of a design, before a review on request or before «Review and complete» (it does not announce the feature autopilot-wildcards-design): it would consult nobody there. Update the server, or leave pitches, designPlateau, review and complete out of wildcards.`, 501, "feature_unavailable");
    }
    if (asksDesignFinalDecision({ options: { review } }) && !serverSupportsDesignFinalDecision(info)) {
      throw new ServerRequestError("This personal server does not have the final Brainstormer/Director decision round (it does not announce autopilot-design-final-decision). Update the server, or leave forceFinalDecision out.", 501, "feature_unavailable");
    }
    if (longRetry !== undefined && !serverSupportsAutopilotRetry(info)) {
      throw new ServerRequestError(`This personal server does not have "Retry later" (it does not announce the feature autopilot-retry): update the server, or leave longRetry out.`, 501, "feature_unavailable");
    }
    if (resumeAfterRestart !== undefined && !serverSupportsAutopilotAutoResume(info)) {
      throw new ServerRequestError(`This personal server does not resume the autopilot by itself after a restart (it does not announce the feature autopilot-auto-resume): update the server, or leave resumeAfterRestart out.`, 501, "feature_unavailable");
    }
  }

  /**
   * Start or resume the autopilot: `POST …/autopilot/start`. `limits` (`{ steps?, chapters? }`: pause after that many steps or chapters
   * of this run) need a server that announces `SERVER_FEATURE_AUTOPILOT_CONTROLS`: an older one ignores them and runs on. `options.longRetry`
   * needs `SERVER_FEATURE_AUTOPILOT_RETRY` and `options.resumeAfterRestart` `SERVER_FEATURE_AUTOPILOT_AUTO_RESUME` (see `assertOptionsSupported`); a design
   * (`design`, other than `false`) needs `SERVER_FEATURE_AUTOPILOT_DESIGN`, and is refused before anything is sent to a server without it.
   */
  async startAutopilot(bookId: string, options: StartOptions & { force?: boolean } = {}): Promise<AutopilotSnapshot> {
    const info = await this.info();
    await this.assertOutlineBriefSupported(info);
    await this.assertOptionsSupported(options?.options, info);
    if ((options.acknowledgePlanningGate || options.continueQualityReview) && !serverSupportsPlanningGates(info)) {
      throw new ServerRequestError("This personal server does not support explicit author continuation across planning/quality gates (it does not announce autopilot-planning-gates): update the server before continuing.", 501, "feature_unavailable");
    }
    // A design goes only to a server that designs: an older one would start a run that writes. Ending a design (`false`) is safe anywhere.
    if (options?.design !== undefined && options.design !== false && !serverSupportsDesign(info)) {
      throw new ServerRequestError("This personal server cannot design a book (it does not announce the feature autopilot-design): it would start a run that writes. Update the server, or design the book in the browser.", 501, "feature_unavailable");
    }
    // The reviews of a design go only to a server that has them: an older one refuses a design with a key it does not know.
    if (asksDesignReview(options?.design) && !serverSupportsDesignReview(info)) {
      throw new ServerRequestError("This personal server does not have the reviews of a design (it does not announce the feature autopilot-design-review): it would refuse the design. Update the server, or leave the workflow and the review on request out.", 501, "feature_unavailable");
    }
    if (asksDesignFinalDecision(options) && !serverSupportsDesignFinalDecision(info)) {
      throw new ServerRequestError("This personal server does not have the final Brainstormer/Director decision round (it does not announce autopilot-design-final-decision). Update the server, or turn that option off.", 501, "feature_unavailable");
    }
    // Editorial runs go only to a server whose engine drives them: an older one would ignore the key and start a run that writes.
    if (asksEditorialRuns(options) && !serverSupportsEditorialRuns(info)) {
      throw new ServerRequestError("This personal server cannot drive editorial runs (it does not announce the feature editorial-runs): update the server, or run them in the browser.", 501, "feature_unavailable");
    }
    // A review on request with a target, rounds or a rewrite goes only to a server whose engine has them: an older one refuses them.
    if (asksReviewRewrite(options?.design) && !serverSupportsDesignReviewRewrite(info)) {
      throw new ServerRequestError("This personal server cannot review the design to a target nor write its chapters again (it does not announce the feature autopilot-design-review-rewrite). Update the server, or ask the review without them.", 501, "feature_unavailable");
    }
    // Findings resolved together go only to a server whose engine resolves them (#134): an older one would not know the key, and would start a run of the book.
    if (options?.resolve !== undefined && !serverSupportsFindingsResolve(info)) {
      throw new ServerRequestError("This personal server cannot resolve the findings of the design together (it does not announce the feature autopilot-design-findings-resolve): it would start a run of the book. Update the server, or resolve them in the browser.", 501, "feature_unavailable");
    }
    // Solutions for findings go only to a server whose engine proposes them (#134): an older one would not know the key, and would start a run of the book.
    if (options?.solutions !== undefined && !serverSupportsFindingsSolutions(info)) {
      throw new ServerRequestError("This personal server cannot propose solutions for the findings of the design (it does not announce the feature autopilot-design-findings-solutions): it would start a run of the book. Update the server, or ask them in the browser.", 501, "feature_unavailable");
    }
    // The prompts of «Before and after» go only to a server that carries them out: an older one would not know the key, and would start a run of the book.
    if (options?.merge !== undefined && !serverSupportsSynopsisMerge(info)) {
      throw new ServerRequestError("This personal server cannot carry out the prompts of Before and after (it does not announce the feature synopsis-merge): it would start a run of the book. Update the server, or carry them out in the browser.", 501, "feature_unavailable");
    }
    const design = typeof options?.design === "object" && options.design !== null ? options.design : null;
    // «Review and complete» goes only to a server that knows it (`autopilot-design-complete`); the mode of a plan is the design as it always was, and is not sent to one that does not.
    if (design?.mode === "complete" && !serverSupportsDesignComplete(info)) {
      throw new ServerRequestError("This personal server cannot review and complete a book (it does not announce the feature autopilot-design-complete): update the server, or review the book in the browser.", 501, "feature_unavailable");
    }
    if (design?.mode === "plan" && !serverSupportsDesignComplete(info)) {
      const { mode: _plan, ...rest } = design;
      return this.request("POST", bookRoute(bookId, "/autopilot/start"), { ...options, design: rest }, { timeoutMs: 300_000 });
    }
    return this.request("POST", bookRoute(bookId, "/autopilot/start"), options, { timeoutMs: 300_000 });
  }

  /**
   * Pause the autopilot (`now`, `after-step`, `after-chapter`), or take back a pause that waits (`cancel`): `POST …/autopilot/pause`.
   * `after-chapter` and `cancel` need a server that announces `SERVER_FEATURE_AUTOPILOT_CONTROLS`: an older one takes them for `after-step`.
   */
  pauseAutopilot(bookId: string, mode: PauseAutopilotMode): Promise<AutopilotSnapshot> {
    return this.request("POST", bookRoute(bookId, "/autopilot/pause"), { mode });
  }

  /**
   * Change where the book is published, whether the run pauses after every chapter, what to do with a change of a frozen chapter and «Retry
   * later», also while a run goes on: `PUT …/autopilot/options` (a server that announces `SERVER_FEATURE_AUTOPILOT_CONTROLS`; `longRetry` one
   * that announces `SERVER_FEATURE_AUTOPILOT_RETRY`, `resumeAfterRestart` one that announces `SERVER_FEATURE_AUTOPILOT_AUTO_RESUME`, see
   * `assertOptionsSupported`). `publishEvery: null` takes the choice back, `longRetry: null`
   * turns it off. Answers the snapshot, like `configureAutopilot`.
   */
  async updateAutopilotOptions(bookId: string, input: UpdateAutopilotOptionsRequest): Promise<AutopilotSnapshot> {
    await this.assertOptionsSupported(input);
    return this.request("PUT", bookRoute(bookId, "/autopilot/options"), input);
  }

  /**
   * «Retry now»: end the wait before the next attempt of a failed step (a quick retry, or a cycle of «Retry later»), so that the attempt starts at
   * once: `POST …/autopilot/retry-now`, with no body (a server that announces `SERVER_FEATURE_AUTOPILOT_RETRY`; an older one answers 404). Answers
   * the snapshot with `skipped`: `false` when the run was not waiting, and nothing happened.
   */
  retryNow(bookId: string): Promise<RetryNowResponse> {
    return this.request("POST", bookRoute(bookId, "/autopilot/retry-now"));
  }

  /** The server announced `SERVER_FEATURE_GITHUB_CONFLICTS`: asked once, and again until it says yes (a server that is updated meanwhile is found). */
  private githubConflictsSupported = false;

  /** The routes of the conflicts with GitHub go only to a server that announces them: an older one is refused here, before anything is sent. */
  private async assertGithubConflicts(): Promise<void> {
    if (this.githubConflictsSupported) return;
    if (!serverSupportsGithubConflicts(await this.info())) {
      throw new ServerRequestError("This personal server cannot resolve the conflicts with GitHub (it does not announce the feature github-conflicts): update the server.", 501, "feature_unavailable");
    }
    this.githubConflictsSupported = true;
  }

  /**
   * The files of a GitHub book that changed both on the server and on GitHub since they parted, a page at a time: `GET …/github-conflicts?offset=&limit=`
   * (permission `read`; a server that announces `SERVER_FEATURE_GITHUB_CONFLICTS`, else `feature_unavailable` before anything is sent). The server
   * fetches GitHub first and compares without changing anything. `409 no_remote` for a book that is not on GitHub.
   */
  async listGithubConflicts(bookId: string, page: { offset?: number; limit?: number } = {}): Promise<GithubConflictsResponse> {
    await this.assertGithubConflicts();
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
  async resolveGithubConflicts(bookId: string, request: ResolveGithubConflictsRequest): Promise<ResolveGithubConflictsResponse> {
    await this.assertGithubConflicts();
    return this.request("POST", bookRoute(bookId, "/github-conflicts/resolve"), request, { timeoutMs: 300_000 });
  }

  /** The server announced `SERVER_FEATURE_GITHUB_CONNECTION`: asked once, and again until it says yes (a server that is updated meanwhile is found). */
  private githubConnectionSupported = false;

  /** The routes of the server's own GitHub connection go only to a server that announces them: an older one is refused here, before anything is sent. */
  private async assertGitHubConnection(): Promise<void> {
    if (this.githubConnectionSupported) return;
    if (!serverSupportsGitHubConnection(await this.info())) {
      throw new ServerRequestError("This personal server cannot connect to GitHub by itself (it does not announce the feature server-github-connection): update the server.", 501, "feature_unavailable");
    }
    this.githubConnectionSupported = true;
  }

  /**
   * The server's own GitHub connection as it is now: `GET /api/v1/github/connection` (permission `read`; a server that announces `SERVER_FEATURE_GITHUB_CONNECTION`, else
   * `feature_unavailable` before anything is sent). While it is `pending` the answer carries the code the owner types on github.com; the server finishes the connection by itself,
   * so a page only reads this.
   */
  async githubConnection(): Promise<ServerGitHubConnection> {
    await this.assertGitHubConnection();
    return this.request("GET", "/api/v1/github/connection", undefined, { timeoutMs: 15_000 });
  }

  /**
   * Start the connection: `POST /api/v1/github/connection` (permission `write`). The server asks GitHub for a device code with the public `clientId` and answers the status `pending`
   * (with the code to type on github.com), or `disconnected` with the `problem` when GitHub refused (for example `device-flow-disabled`); it then waits for the owner by itself. The
   * `clientId` and the `broker` are pinned: `409 github_connection_exists` while a connection is connected or waiting, or when they differ from the pinned ones after a loss; `422 invalid_url`
   * for a broker that is not https (or plain http on this computer), has credentials, a query or a fragment, or is not on the owner's list (`githubConnection.allowedBrokerOrigins`).
   */
  async connectGitHub(request: ConnectGitHubRequest): Promise<ServerGitHubConnection> {
    await this.assertGitHubConnection();
    return this.request("POST", "/api/v1/github/connection", request, { timeoutMs: 60_000 });
  }

  /**
   * Disconnect: `DELETE /api/v1/github/connection` (permission `write`). The server asks the broker to revoke its own token (best effort) and deletes the stored pair; the books that used
   * the connection stop with `github_connection_required` until it is connected again. Already disconnected is not an error. Answers the status.
   */
  async disconnectGitHub(): Promise<ServerGitHubConnection> {
    await this.assertGitHubConnection();
    return this.request("DELETE", "/api/v1/github/connection", undefined, { timeoutMs: 60_000 });
  }

  /** The server announced `SERVER_FEATURE_AUTOPILOT_CALLS`: asked once, and again until it says yes (a server that is updated meanwhile is found). */
  private callsSupported = false;

  /** The routes of the AI call records go only to a server that announces them: an older one is refused here, before anything is sent. */
  private async assertCalls(): Promise<void> {
    if (this.callsSupported) return;
    if (!serverHasCalls(await this.info())) {
      throw new ServerRequestError("This personal server does not keep the records of the AI calls of the autopilot (it does not announce the feature autopilot-calls): update the server.", 501, "feature_unavailable");
    }
    this.callsSupported = true;
  }

  /**
   * The tasks of a book whose AI calls the server kept, newest first, a page at a time: `GET …/autopilot/calls?before=&limit=` (permission `read`; a server that announces
   * `SERVER_FEATURE_AUTOPILOT_CALLS`, else `feature_unavailable` before anything is sent). Each entry is the task's header (title, kind, chapter, status, times, how many calls, how many
   * bytes, pinned or not); `next` is the cursor to give as `before` for the following page, or `null` on the last one. `limit` is 1 to `SERVER_CALLS_MAX_PAGE_LIMIT` (default `SERVER_CALLS_PAGE_LIMIT`).
   */
  async listCalls(bookId: string, page: { before?: string; limit?: number } = {}): Promise<AiCallTaskPage> {
    await this.assertCalls();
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
  async readCallTask(bookId: string, activityId: string): Promise<AiCallTask> {
    await this.assertCalls();
    return this.request("GET", bookRoute(bookId, `/autopilot/calls/tasks/${encodeURIComponent(activityId)}`));
  }

  /**
   * The kept text of one call, a piece at a time: `GET …/autopilot/calls/:callId/text?field=&attempt=&from=&limit=` (permission `read`). `field` is `system`, `user` or `response`; `attempt` names the
   * response of a provider attempt (from 1; the last one that has text when it is left out); `from` is a byte offset (default 0) and `limit` at most `SERVER_CALL_TEXT_MAX_BYTES`. The answer says where it
   * starts, where the next piece does, how much is kept now and whether the call is over (`ServerCallText`): a view that follows a running call asks again from `next` once a second.
   * `404 call_not_found` when the server does not hold the call.
   */
  async readCallText(bookId: string, callId: string, options: { field: AiCallField; attempt?: number; from?: number; limit?: number }): Promise<ServerCallText> {
    await this.assertCalls();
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
  async keepCallTask(bookId: string, activityId: string, pinned: boolean): Promise<AiCallTaskHeader> {
    await this.assertCalls();
    const body: KeepCallTaskRequest = { pinned };
    return this.request("PUT", bookRoute(bookId, `/autopilot/calls/tasks/${encodeURIComponent(activityId)}/keep`), body);
  }

  /**
   * Delete every AI call record of the book on the server, the pinned tasks too: `DELETE …/autopilot/calls` (permission `run`). Answers what it removed. What a browser or an account copied stays where
   * it was copied. Never touches the book itself.
   */
  async deleteCalls(bookId: string): Promise<ServerDeleteCallsResponse> {
    await this.assertCalls();
    return this.request("DELETE", bookRoute(bookId, "/autopilot/calls"));
  }

  /** The short name of `updateAutopilotOptions`. */
  updateOptions(bookId: string, input: UpdateAutopilotOptionsRequest): Promise<AutopilotSnapshot> {
    return this.updateAutopilotOptions(bookId, input);
  }

  /**
   * Replace the text of the permanent rule at `index`: `PUT …/autopilot/rules/:index` with `{ text, expectedText? }` (a server that announces
   * `SERVER_FEATURE_AUTOPILOT_RULES`; an older one answers 404). `expectedText` is the rule as the author saw it: when the rule is no longer
   * that, nothing is written and the server answers 409 `rule_changed`. Answers the snapshot, like `configureAutopilot`; a rule it refuses
   * is a `ServerRequestError` with the status and the code of the server (`rule_empty`, `rule_too_long`, `rule_duplicate`, `rule_not_found`).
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
   * The changes of frozen chapters (and of the outline of written ones) and what can be done with each: `GET …/autopilot/frozen` (a server
   * that announces `SERVER_FEATURE_AUTOPILOT_FROZEN`; an older one answers 404).
   */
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
   * `AutopilotSession.reviseChapters`). The reason `outline-change` needs `SERVER_FEATURE_AUTOPILOT_OUTLINE_APPLY`, else `feature_unavailable` before anything is
   * sent. A refusal is a `ServerRequestError` with the code of the engine's `RevisionCampaignError` (`invalid_request`, `campaign_active`, `not_changed`, `stale`).
   */
  async reviseChapters(bookId: string, request: ReviseChaptersRequest): Promise<RevisionCampaignResponse> {
    // The feature of the reason: a server announces each reason it has (`CAMPAIGN_FEATURES`); one nobody knows is refused by the server itself.
    const feature = CAMPAIGN_FEATURES[request?.reason as keyof typeof CAMPAIGN_FEATURES] ?? CAMPAIGN_FEATURES["outline-change"];
    if (!((await this.info()).features ?? []).includes(feature)) {
      throw new ServerRequestError(`This personal server cannot revise chapters for this reason (it does not announce the feature ${feature}): update the server.`, 501, "feature_unavailable");
    }
    return this.request("POST", bookRoute(bookId, "/autopilot/campaign"), request);
  }

  /**
   * Review the finished book again to a target: `POST …/autopilot/review` (`ReviewBookRequest`, the engine's `AutopilotSession.reviewBook`). Needs
   * `SERVER_FEATURE_AUTOPILOT_REVIEW_BOOK`, else `feature_unavailable` before anything is sent. A refusal carries the code of the engine's `RevisionCampaignError`
   * (`invalid_request`, `not_finished`, `campaign_active`, `nothing_to_review`). Nothing is started.
   */
  async reviewBook(bookId: string, request: ReviewBookRequest): Promise<RevisionCampaignResponse> {
    const info = await this.info();
    if (!serverSupportsReviewBook(info)) {
      throw new ServerRequestError("This personal server cannot review a finished book again (it does not announce the feature autopilot-review-book): update the server.", 501, "feature_unavailable");
    }
    if (asksReviewTargets(request) && !serverSupportsReviewTargets(info)) {
      throw new ServerRequestError("This personal server does not know the targets for the readers (it does not announce the feature autopilot-review-targets): it would review as if you had set none. Update the server, or leave readersTarget, readerTargets and readersExcluded out.", 501, "feature_unavailable");
    }
    if (asksReviewBookRound(request) && !serverSupportsReviewBookRound(info)) {
      throw new ServerRequestError("This personal server does not know the book-level round of a review (it does not announce the feature autopilot-review-book-round): it would end the review where it always did. Update the server, or leave bookRound out.", 501, "feature_unavailable");
    }
    return this.request("POST", bookRoute(bookId, "/autopilot/review"), request);
  }

  /**
   * Decide about the corrections of the whole book that wait for the author: `POST …/autopilot/review/corrections` (`BookCorrectionsRequest`, the engine's
   * `AutopilotSession.decideBookCorrections`). Needs `SERVER_FEATURE_AUTOPILOT_REVIEW_BOOK_ROUND`, else `feature_unavailable` before anything is sent. A refusal carries the code of the
   * engine's `RevisionCampaignError` (`invalid_request`, `no_proposal`, `stale`). Nothing is started.
   */
  async decideBookCorrections(bookId: string, request: BookCorrectionsRequest): Promise<RevisionCampaignResponse> {
    const info = await this.info();
    if (!serverSupportsReviewBookRound(info)) {
      throw new ServerRequestError("This personal server does not know the book-level round of a review (it does not announce the feature autopilot-review-book-round): update the server.", 501, "feature_unavailable");
    }
    return this.request("POST", bookRoute(bookId, "/autopilot/review/corrections"), request);
  }

  /**
   * Rewrite the passages the author marked: `POST …/autopilot/annotations` (`ReviseAnnotationsInput`, the engine's `AutopilotSession.reviseAnnotations`). Needs
   * `SERVER_FEATURE_AUTOPILOT_ANNOTATIONS`, else `feature_unavailable` before anything is sent. A refusal carries the code of the engine's `RevisionCampaignError`.
   * Nothing is started.
   */
  async reviseAnnotations(bookId: string, request: ReviseAnnotationsRequest): Promise<RevisionCampaignResponse> {
    const info = await this.info();
    if (!serverSupportsAnnotations(info)) {
      throw new ServerRequestError("This personal server cannot rewrite the passages you annotated (it does not announce the feature autopilot-annotations): update the server.", 501, "feature_unavailable");
    }
    return this.request("POST", bookRoute(bookId, "/autopilot/annotations"), request);
  }

  /**
   * Choose the pitch the book is designed from, among the alternatives the design proposed: `POST …/autopilot/design/pitch` (`DesignPitchRequest`, the engine's
   * `AutopilotSession.chooseDesignPitch`). Needs `SERVER_FEATURE_AUTOPILOT_DESIGN_REVIEW`, else `feature_unavailable` before anything is sent. A refusal carries the code of the
   * engine's `AutopilotDesignError` (`no_pitches`, `unknown_pitch`, `pitch_locked`). Nothing is started: the author starts the autopilot to go on.
   */
  async chooseDesignPitch(bookId: string, request: DesignPitchRequest): Promise<AutopilotSnapshot> {
    const info = await this.info();
    if (!serverSupportsDesignReview(info)) {
      throw new ServerRequestError("This personal server does not have the reviews of a design (it does not announce the feature autopilot-design-review): update the server.", 501, "feature_unavailable");
    }
    return this.request("POST", bookRoute(bookId, "/autopilot/design/pitch"), request);
  }

  /**
   * Decide about a finding of the analysis of a design: ask the autopilot to fix it, take it, say it is not a problem, or take the decision back: `POST …/autopilot/design/finding`
   * (`DesignFindingRequest`, the engine's `AutopilotSession.decideDesignFinding`). Needs `SERVER_FEATURE_AUTOPILOT_DESIGN_REVIEW`, else `feature_unavailable` before anything is sent.
   * A refusal carries the code of the engine's `AutopilotDesignError` (`no_findings`, `unknown_finding`, `not_fixable`, `invalid_request`). Nothing is started.
   */
  async decideDesignFinding(bookId: string, request: DesignFindingRequest): Promise<AutopilotSnapshot> {
    const info = await this.info();
    if (!serverSupportsDesignReview(info)) {
      throw new ServerRequestError("This personal server does not have the reviews of a design (it does not announce the feature autopilot-design-review): update the server.", 501, "feature_unavailable");
    }
    // Choosing a solution goes only to a server that keeps them (#134): an older one refuses the action.
    if (request.action === "choose" && !serverSupportsFindingsSolutions(info)) {
      throw new ServerRequestError("This personal server does not keep the solutions of the findings (it does not announce the feature autopilot-design-findings-solutions): update the server.", 501, "feature_unavailable");
    }
    return this.request("POST", bookRoute(bookId, "/autopilot/design/finding"), request);
  }

  /**
   * Apply the proposals of «Review and complete» the author chose: `POST …/autopilot/design/proposals` (`DesignProposalsRequest`, the engine's `AutopilotSession.applyDesignProposals`).
   * Needs `SERVER_FEATURE_AUTOPILOT_DESIGN_COMPLETE`, else `feature_unavailable` before anything is sent. A refusal carries the code of the engine's `AutopilotDesignError`
   * (`invalid_request`, `no_proposals`, `stale`), or `busy` while a run goes on. Nothing is started.
   */
  async applyDesignProposals(bookId: string, request: DesignProposalsRequest): Promise<DesignProposalsResponse> {
    const info = await this.info();
    if (!serverSupportsDesignComplete(info)) {
      throw new ServerRequestError("This personal server cannot review and complete a book (it does not announce the feature autopilot-design-complete): update the server.", 501, "feature_unavailable");
    }
    return this.request("POST", bookRoute(bookId, "/autopilot/design/proposals"), request);
  }

  /** Cancel the chapters of the campaign that wait (the one being worked finishes; a review of the book ends with it): `DELETE …/autopilot/campaign`. A server with the campaigns of any reason has it. */
  async cancelRevisionCampaign(bookId: string): Promise<RevisionCampaignResponse> {
    const info = await this.info();
    if (!serverSupportsOutlineApply(info) && !serverSupportsReviewBook(info)) {
      throw new ServerRequestError("This personal server cannot apply the Synopsis to a book or review it again (it announces neither autopilot-outline-apply nor autopilot-review-book): update the server.", 501, "feature_unavailable");
    }
    return this.request("DELETE", bookRoute(bookId, "/autopilot/campaign"));
  }

  /** Freeze a chapter by hand (`frozen: true`), or take its record away: `POST …/chapters/:slug/freeze` with `{ frozen }`. Answers the chapter's record now. */
  freezeChapter(bookId: string, slug: string, frozen = true): Promise<FrozenChapterResult> {
    const body: FreezeChapterRequest = { frozen };
    return this.request("POST", bookRoute(bookId, `/chapters/${encodeURIComponent(slug)}/freeze`), body);
  }

  /**
   * Change the brief or the options while the autopilot is not running: `POST …/autopilot/configure`. `options.longRetry` needs
   * `SERVER_FEATURE_AUTOPILOT_RETRY` and `options.resumeAfterRestart` `SERVER_FEATURE_AUTOPILOT_AUTO_RESUME` (see `assertOptionsSupported`).
   */
  async configureAutopilot(bookId: string, input: StartOptions): Promise<AutopilotSnapshot> {
    const info = await this.info();
    await this.assertOutlineBriefSupported(info);
    await this.assertOptionsSupported(input?.options, info);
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

  /**
   * The MCP endpoint of a book (a server that announces `SERVER_FEATURE_MCP`; an older one answers `404 not_found`): `GET …/mcp` needs `read` and answers whether it is
   * on, its slug and the address an assistant connects to. From a server that announces `SERVER_FEATURE_MCP_OAUTH` it also says how many apps are connected and where
   * the OAuth server is. The answer is passed on as the server gave it; `404 book_not_found` for a book that is not there.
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
   * The apps connected to a book through OAuth (a server that announces `SERVER_FEATURE_MCP_OAUTH`; one that has only the endpoint answers `404 not_found`): `GET …/mcp/clients`
   * needs `write`, because it says who may change the book. Answers the list, which is empty when nothing is connected (and for an answer that has no list: a host never
   * has to guard for it). Each entry is as the server gave it, with what a newer server adds.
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

/** The server refuses what it was asked to read in one request: too many bytes, or (older and newer servers differ) too many paths. */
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
  /** The four digits the owner sees next to the request in the admin panel: show them, so that the owner can tell this device's request from another one. Absent from older servers. */
  verification?: string;
  /** Whether the server speaks an API this app supports; absent when the server did not answer `info`. */
  compatibility?: ServerCompatibility;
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
  /** Called with everything the pairing found out (the token, the verification digits, the compatibility) just before `pairWithServer` answers the token. */
  onPaired?: (pairing: ServerPairing) => void;
  pollMs?: number;
  fetch?: typeof fetch;
}

/** Everything a pairing found out, not only the token. */
export interface ServerPairing {
  token: string;
  /** The four digits the admin panel shows next to this client (derived from the token). Absent from older servers. */
  verification?: string;
  /** The four digits the owner saw next to the request while approving it. Absent from older servers. */
  requestVerification?: string;
  /** Whether the server speaks an API this app supports; absent when the server did not answer `info`. */
  compatibility?: ServerCompatibility;
}

/** Four digits as the server derives them, or `undefined` for anything else: a server that sends nothing, or something odd, is not an error. */
function verificationOf(value: unknown): string | undefined {
  return typeof value === "string" && /^\d{4}$/.test(value) ? value : undefined;
}

/**
 * Pair this client with a server and return what the pairing found out: send the code, wait for the owner's approval, and
 * return the token with the verification digits and the server's compatibility. Nothing here throws for a server that is older
 * or newer than the app, or that sends no verification: the host decides how to say it.
 */
export async function pairWithServerDetailed(options: PairWithServerOptions): Promise<ServerPairing> {
  const client = new NarrariumServerClient({ baseUrl: options.baseUrl, token: "", fetch: options.fetch });
  options.signal?.throwIfAborted();
  const compatibility = await client.info().then((info) => serverCompatibility(info), () => undefined);
  const nonce = randomNonce();
  const requested = await client.requestPairing({ code: options.code.replace(/\D/g, ""), nonce, label: options.label.trim().slice(0, 80) || "Narrarium" });
  const requestVerification = verificationOf(requested.verification);
  options.onWaitingApproval?.({ ...(requestVerification ? { verification: requestVerification } : {}), ...(compatibility ? { compatibility } : {}) });
  const deadline = Date.now() + 5 * 60_000;
  while (Date.now() < deadline) {
    options.signal?.throwIfAborted();
    const result = await client.pairingResult(requested.id, nonce);
    if ("token" in result) {
      const verification = verificationOf(result.verification);
      const pairing: ServerPairing = { token: result.token, ...(verification ? { verification } : {}), ...(requestVerification ? { requestVerification } : {}), ...(compatibility ? { compatibility } : {}) };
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
