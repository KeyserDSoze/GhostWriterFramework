import type { AiRuntimeConfig, RedactedAiIntegration, RedactedAiTaskRoute } from "../ai/config.js";
import type { EvaluationTarget } from "../book/paths.js";
import type { BookFileChange, BookFileContent, BookFileEntry } from "../book/store.js";
import type { DirectorOpinion } from "../director/opinion.js";
import type { FrozenChapterResult, FrozenStatus } from "../autopilot/frozen.js";
import type { BookCorrectionsDecision, ReviewBookInput, ReviseChaptersInput, RevisionCampaignResult } from "../autopilot/campaign.js";
import type { ReviseAnnotationsInput } from "../autopilot/annotations.js";
import type { FindingDecisionInput } from "../autopilot/design-coherence.js";
import type { DesignPitchChoice } from "../autopilot/design-alternatives.js";
import type { RevisionReason } from "../autopilot/types.js";
import type { DesignProposalsDecision, DesignProposalsResult } from "../autopilot/design-complete-apply.js";
import type { AutopilotEvent, AutopilotLiveOptions, AutopilotPauseMode, AutopilotSnapshot, AutopilotStateSummary, FrozenAction, FrozenChangeKind, InterventionInput, QuestionAnswer, StartOptions } from "../autopilot/types.js";
import type { AiCallField } from "../autopilot/calls/types.js";

export const SERVER_API_VERSION = 1;
/** The oldest and the newest `ServerInfo.apiVersion` a server may speak for this engine to talk to it (see `serverCompatibility`). */
export const MIN_SUPPORTED_SERVER_API = 1;
export const MAX_SUPPORTED_SERVER_API = 1;
export const DEFAULT_SERVER_PORT = 24242;
/** Loopback port of the server's admin panel. */
export const DEFAULT_ADMIN_PORT = 24243;
export const SERVER_PACKAGE_NAME = "narrarium-server";

/** Permissions of a client token. `update` (replace the server version) is granted only explicitly by the owner. */
export const SERVER_SCOPES = ["read", "write", "run", "update"] as const;
export type ServerScope = (typeof SERVER_SCOPES)[number];

export interface ServerInfo {
  name: typeof SERVER_PACKAGE_NAME;
  apiVersion: number;
  serverVersion: string;
  engineVersion: string;
  serverId: string;
  label: string;
  /** Whether `git` is available for GitHub-backed books. */
  git: boolean;
  features: string[];
  /** Ed25519 public key of the server (SPKI DER, base64) and its SHA-256 fingerprint (hex). */
  publicKey?: string;
  fingerprint?: string;
  /** Echo of the request nonce and the Ed25519 signature of `nonce\nserverId\npublicKey` (base64). */
  nonce?: string;
  signature?: string;
  /** Started with `npx narrarium-server start`: the supervisor can install a new version on request. */
  supervised?: boolean;
}

/** Whether this engine and a server speak the same API: `server-older` (the server must be updated) or `server-newer` (this app must be). */
export type ServerCompatibilityStatus = "ok" | "server-older" | "server-newer";

export interface ServerCompatibility {
  status: ServerCompatibilityStatus;
  /** What to tell the author, in English: which version the server speaks, which this engine supports, and what to update. */
  message: string;
}

/**
 * Whether the server that answered `info` speaks an API this engine supports (`MIN_SUPPORTED_SERVER_API` to
 * `MAX_SUPPORTED_SERVER_API`). It never throws: a server that does not say which API it speaks (or says it oddly) is an older one,
 * and what to do about each answer is for the host to decide.
 */
export function serverCompatibility(info: Pick<ServerInfo, "apiVersion"> | null | undefined): ServerCompatibility {
  const version = info?.apiVersion;
  if (typeof version !== "number" || !Number.isFinite(version)) {
    return { status: "server-older", message: "The personal server does not say which API version it speaks, so it is older than this app supports: update the server." };
  }
  const supported = MIN_SUPPORTED_SERVER_API === MAX_SUPPORTED_SERVER_API ? `${MIN_SUPPORTED_SERVER_API}` : `${MIN_SUPPORTED_SERVER_API} to ${MAX_SUPPORTED_SERVER_API}`;
  if (version < MIN_SUPPORTED_SERVER_API) return { status: "server-older", message: `The personal server speaks API version ${version}; this app supports ${supported}: update the server.` };
  if (version > MAX_SUPPORTED_SERVER_API) return { status: "server-newer", message: `The personal server speaks API version ${version}; this app supports ${supported}: update Narrarium.` };
  return { status: "ok", message: `The personal server speaks API version ${version}, which this app supports.` };
}

export interface ServerSession {
  serverId: string;
  label: string;
  clientLabel: string;
  clientId: string;
  scopes: ServerScope[];
}

export interface PairingRequest {
  /** Nine-digit code shown in the server's admin panel. */
  code: string;
  /** 64 hex characters chosen by the client; only its hash is kept by the server. */
  nonce: string;
  label: string;
}

/**
 * What polling a pairing answers: still waiting for the owner, or the token (delivered once), with the four digits the owner
 * sees next to the client in the admin panel when the server sends them (`verification`: older servers do not).
 */
export type PairingResult = { pending: true } | { token: string; verification?: string };

export type ServerUpdateReason = "not_published" | "no_trusted_release" | "unavailable" | "up_to_date" | "no_supervisor" | "missing_scope";

export interface ServerUpdateResult {
  requestId: string;
  state: "completed" | "failed";
  /** `completed`, or why the update did not happen. */
  outcome: "completed" | "failed" | "limited" | "stopping";
  version: string;
  fromVersion: string;
  at: string;
  message: string;
}

export interface ServerUpdateInfo {
  packageName: typeof SERVER_PACKAGE_NAME;
  installedVersion: string;
  latestVersion?: string;
  /** A newer release exists, signed by the npm registry and attested by the publishing workflow. */
  available: boolean;
  /** This client may ask for the update now. */
  canRequest: boolean;
  signed: boolean;
  supervised: boolean;
  hasUpdateScope: boolean;
  reason?: ServerUpdateReason;
  message: string;
  lastUpdate?: ServerUpdateResult;
  /** An update already requested and waiting for the supervisor. */
  pending?: { version: string; requestedAt: string };
}

export interface ServerUpdateRequest {
  version: string;
  installedVersion: string;
  confirmed: true;
}

export interface ServerUpdateAccepted {
  accepted: true;
  version: string;
  message: string;
}

export type ServerBookStorage =
  | { kind: "github"; owner: string; repo: string; branch: string }
  | { kind: "local" };

/**
 * How a GitHub book of the server proves itself to GitHub: `token` keeps a copy of a token the browser sent (a personal access token, or the GitHub App token of
 * the browser, which lasts eight hours and which the server cannot renew), `connection` uses the server's own connection to GitHub (`ServerGitHubConnection`),
 * which renews itself and is independent from the browser's sign-in. A request that says nothing keeps what the book has (a new book: `token`).
 */
export const GITHUB_AUTH_MODES = ["token", "connection"] as const;
export type GitHubAuthMode = (typeof GITHUB_AUTH_MODES)[number];

export interface RegisterBookRequest {
  title: string;
  storage: ServerBookStorage;
  /** GitHub token for this book, sent only with the author's consent. `null` removes it. Not sent with `githubAuth: "connection"`, which keeps no copy of any token. */
  githubToken?: string | null;
  /**
   * `connection`: the book uses the server's own GitHub connection (`412 github_connection_required` while it is not `connected`; the book keeps no token). `token`: a token
   * copy, as every server always did. Absent: the book keeps its way (a new book: `token`). Only a server that announces `SERVER_FEATURE_GITHUB_CONNECTION` knows `connection`.
   */
  githubAuth?: GitHubAuthMode;
}

export interface ServerBookSync {
  at: string;
  ok: boolean;
  message: string;
  head?: string;
  /** Set when the last sync failed because the book conflicts with GitHub: how many files the author has to decide about (`GET …/github-conflicts`). */
  conflicts?: number;
}

export interface ServerBookSummary {
  bookId: string;
  title: string;
  storage: ServerBookStorage;
  /** Whether the server holds a token copy for this book (never true for a book on the server's own GitHub connection). */
  hasGithubToken: boolean;
  /** For a book on GitHub, how it proves itself (`GitHubAuthMode`); absent from a book that is not on GitHub and from a server that does not announce `SERVER_FEATURE_GITHUB_CONNECTION`. */
  githubAuth?: GitHubAuthMode;
  ready: boolean;
  /** Changes whenever a file of the book changes on the server. */
  revision: string;
  autopilot: AutopilotStateSummary | null;
  running: boolean;
  lastSync: ServerBookSync | null;
  error?: string;
}

export interface ServerManifest {
  revision: string;
  files: BookFileEntry[];
}

export interface CommitFilesRequest {
  changes: BookFileChange[];
  message: string;
}

export interface ReadFilesResponse {
  files: BookFileContent[];
}

export interface AskDirectorRequest {
  target: EvaluationTarget;
  question?: string;
  save?: boolean;
}

export interface AskDirectorResponse {
  opinion: DirectorOpinion;
  path: string;
  saved: boolean;
  /** Problems of `director.md`, when the server's engine reports them (older servers send none). */
  warnings?: string[];
}

export interface ServerAiStatus {
  configured: boolean;
  /** Every integration, without its key; an integration that sets a thinking level says it (`thinking`). */
  integrations: RedactedAiIntegration[];
  routedTasks: string[];
  updatedAt: string | null;
  /** AI endpoint origins the server owner still has to approve in the admin panel before they can be called. */
  pendingApproval?: string[];
  /** Whether "Tools only" is in force (`AiRuntimeConfig.toolsOnly`: true unless the configuration turned it off). Absent from a server that does not say. */
  toolsOnly?: boolean;
  /** Whether the hints that help a provider find its cache are sent (`AiRuntimeConfig.promptCacheHints`: true unless the configuration turned them off). Absent from a server that does not say. */
  promptCacheHints?: boolean;
  /** The route of every routed task, with the thinking level of each target when it sets one (`redactAiRuntimeConfig(...).taskRouting`). Absent from a server that does not say. */
  taskRouting?: Record<string, RedactedAiTaskRoute>;
}

export interface PutAiConfigRequest {
  config: AiRuntimeConfig;
}

/**
 * The `ServerInfo.features` entry of a server that implements the quick controls of the autopilot: the pause modes `after-chapter` and
 * `cancel`, the `limits` of `start`, and `PUT /api/v1/books/:id/autopilot/options` (see `AutopilotLiveOptions`). A server without it
 * ignores `limits` (the run would not stop after the step or the chapter that was asked for) and takes every pause mode but `now` for
 * `after-step` (a `cancel` would pause): a client checks `serverSupportsAutopilotControls` before it sends them.
 */
export const SERVER_FEATURE_AUTOPILOT_CONTROLS = "autopilot-controls";

/** Whether the server announces that it implements the quick controls of the autopilot. Never throws: an older server, or an odd answer, says no. */
export function serverSupportsAutopilotControls(info: { features?: unknown } | null | undefined): boolean {
  const features = info?.features;
  return Array.isArray(features) && features.includes(SERVER_FEATURE_AUTOPILOT_CONTROLS);
}

/**
 * The `ServerInfo.features` entry of a server that implements the routes that edit the permanent rules of the autopilot:
 * `PUT` and `DELETE /api/v1/books/:id/autopilot/rules/:index` (see `UpdateAutopilotRuleRequest`). A server without it answers 404 to them:
 * a client checks `serverSupportsAutopilotRules` before it offers to edit or remove a rule.
 */
export const SERVER_FEATURE_AUTOPILOT_RULES = "autopilot-rules";

/** Whether the server announces that it implements the routes that edit the permanent rules. Never throws: an older server, or an odd answer, says no. */
export function serverSupportsAutopilotRules(info: { features?: unknown } | null | undefined): boolean {
  const features = info?.features;
  return Array.isArray(features) && features.includes(SERVER_FEATURE_AUTOPILOT_RULES);
}

/**
 * The `ServerInfo.features` entry of a server that implements the routes of the frozen chapters: `GET /api/v1/books/:id/autopilot/frozen`
 * (the changes and what can be done with them), `POST /api/v1/books/:id/autopilot/frozen/:number` (a decision about one, see
 * `ResolveFrozenChangeRequest`) and `POST /api/v1/books/:id/chapters/:slug/freeze` (`FreezeChapterRequest`). A server without it answers
 * 404 to them: a client checks `serverSupportsFrozenChapters` before it offers them. The answer to the question about a change needs no
 * new route: the `id` of a choice travels as the `answer` of `POST …/autopilot/answer`, as an older server forwards it.
 */
export const SERVER_FEATURE_AUTOPILOT_FROZEN = "autopilot-frozen";

/** Whether the server announces the routes of the frozen chapters. Never throws: an older server, or an odd answer, says no. */
export function serverSupportsFrozenChapters(info: { features?: unknown } | null | undefined): boolean {
  const features = info?.features;
  return Array.isArray(features) && features.includes(SERVER_FEATURE_AUTOPILOT_FROZEN);
}

/**
 * The `ServerInfo.features` entry of a server that has «Retry later» and «Retry now»: it takes `options.longRetry` (`AutopilotLongRetry`, or `null`
 * to turn it off) in `PUT /api/v1/books/:id/autopilot/options`, `configure` and `start`, and answers `POST /api/v1/books/:id/autopilot/retry-now`.
 * A server without it refuses `longRetry` in the options route (400) and drops it from `configure` and `start` (its engine does not know it), and
 * answers 404 to `retry-now`: the engine's client never sends `longRetry` to such a server (it refuses with `feature_unavailable`).
 */
export const SERVER_FEATURE_AUTOPILOT_RETRY = "autopilot-retry";

/** Whether the server announces «Retry later» and «Retry now». Takes its info or the list of its features. Never throws: an older server, or an odd answer, says no. */
export function serverSupportsAutopilotRetry(info: { features?: unknown } | readonly unknown[] | null | undefined): boolean {
  const features = Array.isArray(info) ? info : (info as { features?: unknown } | null | undefined)?.features;
  return Array.isArray(features) && features.includes(SERVER_FEATURE_AUTOPILOT_RETRY);
}

/** The answer of `POST /api/v1/books/:id/autopilot/retry-now`: the snapshot after it, and whether the run was waiting (`skipped`: the wait was ended). */
export type RetryNowResponse = AutopilotSnapshot & { skipped: boolean };

/**
 * The `ServerInfo.features` entry of a server that resumes a run by itself when it starts again, for the books whose author turned «Resume after a
 * restart» on (`options.resumeAfterRestart`): a run that was going on when the server stopped (paused with `stoppedBy: "server-shutdown"`, or left
 * `running` by a process that ended), at most three times a day per book; a run the author paused never. It takes `resumeAfterRestart` (`true` or
 * `false`) in `PUT /api/v1/books/:id/autopilot/options`, `configure` and `start`. A server without it refuses the option in the options route (400)
 * and drops it from `configure` and `start` (its engine does not know it): the engine's client never sends it to such a server (it refuses with
 * `feature_unavailable`).
 */
export const SERVER_FEATURE_AUTOPILOT_AUTO_RESUME = "autopilot-auto-resume";

/** Whether the server announces that it resumes runs by itself after a restart. Takes its info or the list of its features. Never throws: an older server, or an odd answer, says no. */
export function serverSupportsAutopilotAutoResume(info: { features?: unknown } | readonly unknown[] | null | undefined): boolean {
  const features = Array.isArray(info) ? info : (info as { features?: unknown } | null | undefined)?.features;
  return Array.isArray(features) && features.includes(SERVER_FEATURE_AUTOPILOT_AUTO_RESUME);
}

/**
 * The `ServerInfo.features` entry of a server that takes the length of a book from its Scaletta: the chapters are the chapter entries of
 * `outline/` and the brief is `outline/_brief.md` (with the idea in `outline/book.md`). A server without it plans the default number of chapters and
 * ignores the outline, so the engine's client never starts or configures the autopilot of such a server (`ServerRequestError`, `feature_unavailable`).
 */
export const SERVER_FEATURE_AUTOPILOT_OUTLINE_BRIEF = "autopilot-outline-brief";

/** Whether the server announces that the length of a book comes from its Scaletta. Takes its info or the list of its features. Never throws: an older server, or an odd answer, says no. */
export function serverHasOutlineBrief(info: { features?: unknown } | readonly unknown[] | null | undefined): boolean {
  const features = Array.isArray(info) ? info : (info as { features?: unknown } | null | undefined)?.features;
  return Array.isArray(features) && features.includes(SERVER_FEATURE_AUTOPILOT_OUTLINE_BRIEF);
}

/**
 * The `ServerInfo.features` entry of a server that lists the conflicts of a GitHub book with GitHub and resolves them: `GET /api/v1/books/:id/github-conflicts`
 * and `POST /api/v1/books/:id/github-conflicts/resolve`. A server without it answers 404 to them: the engine's client refuses before sending
 * (`feature_unavailable`).
 */
export const SERVER_FEATURE_GITHUB_CONFLICTS = "github-conflicts";

/** Whether the server announces that it resolves the conflicts with GitHub. Takes its info or the list of its features. Never throws: an older server, or an odd answer, says no. */
export function serverSupportsGithubConflicts(info: { features?: unknown } | readonly unknown[] | null | undefined): boolean {
  const features = Array.isArray(info) ? info : (info as { features?: unknown } | null | undefined)?.features;
  return Array.isArray(features) && features.includes(SERVER_FEATURE_GITHUB_CONFLICTS);
}

/**
 * The `ServerInfo.features` entry of a server that can connect to GitHub on its own, through the GitHub App's device authorization, and renew that connection without any browser:
 * `GET`, `POST` and `DELETE /api/v1/github/connection` (see `ServerGitHubConnection`), and `githubAuth: "connection"` in `RegisterBookRequest`. A server without it answers 404 to the routes
 * and ignores `githubAuth`: the engine's client refuses before sending (`feature_unavailable`).
 */
export const SERVER_FEATURE_GITHUB_CONNECTION = "server-github-connection";

/** Whether the server announces its own GitHub connection. Takes its info or the list of its features. Never throws: an older server, or an odd answer, says no. */
export function serverSupportsGitHubConnection(info: { features?: unknown } | readonly unknown[] | null | undefined): boolean {
  const features = Array.isArray(info) ? info : (info as { features?: unknown } | null | undefined)?.features;
  return Array.isArray(features) && features.includes(SERVER_FEATURE_GITHUB_CONNECTION);
}

/** The states of the server's GitHub connection: nothing, waiting for the owner to type the code on github.com, working, or lost (GitHub refused to renew it) until it is connected again. */
export const GITHUB_CONNECTION_STATES = ["disconnected", "pending", "connected", "needs-reconnect"] as const;
export type GitHubConnectionState = (typeof GITHUB_CONNECTION_STATES)[number];

/**
 * Why the connection is not working or could not be made, as a code the app translates (the `message` is in English, built by the server, and says what to switch on or do):
 * the GitHub App has «Enable Device Flow» off, or «Expire user authorization tokens» off; the owner refused or let the code expire on github.com; GitHub refused a renewal;
 * the broker (the Worker that holds the client secret) cannot be reached, or is not configured for GitHub; GitHub cannot be reached; GitHub does not know the client id, or answered
 * with an error the server has no word for.
 */
export const GITHUB_CONNECTION_PROBLEM_CODES = [
  "device-flow-disabled",
  "expiring-tokens-off",
  "access-denied",
  "code-expired",
  "renewal-failed",
  "broker-unreachable",
  "broker-not-configured",
  "github-unreachable",
  "client-id-rejected",
  "github-rejected",
] as const;
export type GitHubConnectionProblemCode = (typeof GITHUB_CONNECTION_PROBLEM_CODES)[number];

/**
 * The server's own connection to GitHub (`GET /api/v1/github/connection`, permission `read`). It carries only what is public: the code the owner types on github.com, the address
 * where to type it and the dates; never the device code, the access token or the refresh token, which stay on the server.
 */
export interface ServerGitHubConnection {
  state: GitHubConnectionState;
  /** The GitHub account that authorized the server, once known. */
  login?: string;
  connectedAt?: string;
  /** When the access token was last renewed by the server itself. */
  renewedAt?: string;
  /** The access token lasts eight hours; the server renews it ahead. */
  accessTokenExpiresAt?: string;
  /** The refresh token lasts about six months from the last renewal. */
  refreshTokenExpiresAt?: string;
  /** The origin of the broker the server renews through (pinned when the connection was made: changing it needs a disconnect first). */
  broker?: string;
  /** While `pending`: what the owner does on github.com. `interval` is how often (seconds) the server asks GitHub whether the owner has finished. */
  pending?: { userCode: string; verificationUri: string; expiresAt: string; interval: number };
  problem?: { code: GitHubConnectionProblemCode; message: string };
}

/** The body of `POST /api/v1/github/connection` (permission `write`): the public client id of the GitHub App and the broker that holds its client secret, both pinned until a disconnect. */
export interface ConnectGitHubRequest {
  clientId: string;
  broker: string;
}

/** The codes of the refusals that the connection and the books that use it answer, in the same style as `github_token_required`. */
export const GITHUB_CONNECTION_ERROR_CODES = {
  /** `412` on registering a book with `githubAuth: "connection"` (or using one) while the connection is not `connected`. */
  required: "github_connection_required",
  /** `409` on connecting while a connection exists or is waiting (disconnect first), or with a client id or broker other than the pinned ones. */
  exists: "github_connection_exists",
  /** `502` when a book's access token is expired and the broker cannot renew it. */
  unavailable: "github_connection_unavailable",
} as const;

/**
 * The `ServerInfo.features` entry of a server that keeps the records of the AI calls of its autopilot runs (what was sent as the system and the user message, and what came back, also
 * while it streams) and serves them, read-only, to the clients that may read the book: `GET /api/v1/books/:id/autopilot/calls`, `…/calls/tasks/:activityId` and
 * `…/calls/:callId/text`, and, for the clients that may run its autopilot, `PUT …/calls/tasks/:activityId/keep` and `DELETE …/calls`. The records hold the book's text and its notes:
 * an app that connected through MCP never reaches them. A server without it answers 404 to these routes: the engine's client refuses before sending (`feature_unavailable`).
 */
export const SERVER_FEATURE_AUTOPILOT_CALLS = "autopilot-calls";

/** Whether the server announces that it keeps and serves the records of its AI calls. Takes its info or the list of its features. Never throws: an older server, or an odd answer, says no. */
export function serverHasCalls(info: { features?: unknown } | readonly unknown[] | null | undefined): boolean {
  const features = Array.isArray(info) ? info : (info as { features?: unknown } | null | undefined)?.features;
  return Array.isArray(features) && features.includes(SERVER_FEATURE_AUTOPILOT_CALLS);
}

/** Task headers in one page of `GET …/autopilot/calls` when the request says nothing, and the most it may ask for. */
export const SERVER_CALLS_PAGE_LIMIT = 20;
export const SERVER_CALLS_MAX_PAGE_LIMIT = 100;

/** The most bytes of text that one answer of `GET …/calls/:callId/text` holds (the text is read in pieces; the live view asks for what is new once a second). */
export const SERVER_CALL_TEXT_MAX_BYTES = 256 * 1024;

/** The fields of a call whose text a server keeps, in the order a page shows them. */
export const SERVER_CALL_FIELDS: readonly AiCallField[] = ["system", "user", "response"];

/**
 * One piece of the kept text of a call: the bytes from `from` (UTF-8, on a character boundary: it can be lower than the offset that was asked for) to `next`. `size` is how much is kept now,
 * and `attempt` the response it came from (the last one that has text when the request names none; null for the system and the user message). `done` is true once the call has ended and
 * `next` has reached `size`: nothing more will come. A reader that follows a call asks again from `next`; if `size` is lower than the `next` it holds, or `attempt` changed, the call began another
 * answer (a retry, a fallback) and the reader starts over.
 */
export interface ServerCallText {
  text: string;
  from: number;
  next: number;
  size: number;
  attempt: number | null;
  done: boolean;
}

/** The body of `PUT …/calls/tasks/:activityId/keep`: pin a task (it is never dropped to make room, but it counts against the budget) or let it go. */
export interface KeepCallTaskRequest {
  pinned: boolean;
}

/** What `DELETE …/autopilot/calls` removed: every record of the book, the pinned ones too (this is the owner's choice). */
export interface ServerDeleteCallsResponse {
  deleted: true;
  tasks: number;
  calls: number;
  bytes: number;
}

/**
 * The `code` of a conflict with GitHub: the server's commits and GitHub's changed the same files, and git cannot bring them together by itself. It is the
 * code of the error a server's run stops with (which the engine classifies as a `conflict` with `errorDetail.githubConflicts`), and of the answer of a
 * sync that meets one (`409`).
 */
export const GITHUB_CONFLICT_CODE = "github_conflict";

/** What happened to a file on one side since the version both sides started from. */
export type GithubConflictChange = "modified" | "added" | "deleted";

/** The version a resolution keeps of a file: the server's, or GitHub's (for a file deleted on that side, the deletion). */
export type GithubConflictChoice = "server" | "github";

export const GITHUB_CONFLICT_CHOICES: readonly GithubConflictChoice[] = ["server", "github"];

/** Conflicts in one page of `GET …/github-conflicts` when the request says nothing, and the most it may ask for. */
export const GITHUB_CONFLICTS_PAGE_LIMIT = 100;
export const GITHUB_CONFLICTS_MAX_PAGE_LIMIT = 500;

/** One file that changed on both sides. Its name only, and the size of each version: never what it holds. */
export interface GithubConflict {
  path: string;
  server: GithubConflictChange;
  github: GithubConflictChange;
  /** Bytes of each version, when the file is there on that side. */
  serverBytes?: number;
  githubBytes?: number;
  /**
   * `false`: the server cannot choose for this file, and a resolution keeps the server's version of it whatever is asked (`reason`: a name the server does
   * not read or write, `unsafe-path`, shown cleaned; a file on one side where the other has a folder, `file-directory`; or not a plain file, `not-a-file`).
   */
  resolvable: boolean;
  reason?: "unsafe-path" | "file-directory" | "not-a-file";
}

/** The answer of `GET /api/v1/books/:id/github-conflicts?offset=&limit=`: one page of the conflicts, in the order of their paths, and the whole picture. */
export interface GithubConflictsResponse {
  conflicts: GithubConflict[];
  /** All the conflicts, this page included. */
  total: number;
  offset: number;
  limit: number;
  /** Commits of the server that GitHub does not have, and commits of GitHub that the server does not have. */
  ahead: number;
  behind: number;
  branch: string;
  /** The server's commit and GitHub's, as compared (`githubHead` absent when the branch is not on GitHub yet). */
  head?: string;
  githubHead?: string;
  /** What these conflicts are, file by file and version by version: a resolution sends it back, and is refused (`409 conflicts_changed`) if they changed since. */
  fingerprint: string;
  /** Present when both sides changed the autopilot's own files (state, log, plan): the version a resolution keeps of them, never asked (see the server's README). */
  autopilotFiles?: GithubConflictChoice;
}

/**
 * The body of `POST /api/v1/books/:id/github-conflicts/resolve`. `choices` names a version for each file (by the `path` the list gave), `default` the
 * version of every other one; with neither for a file the answer is `400 choice_missing` and nothing is written. `fingerprint` is the one of the list the
 * author chose from: without it the server compares with the last list it gave for the book. `message` is the subject of the merge commit.
 */
export interface ResolveGithubConflictsRequest {
  choices?: Record<string, GithubConflictChoice>;
  default?: GithubConflictChoice;
  message?: string;
  fingerprint?: string;
}

/** The answer of a resolution: the commit the book is at now (a merge of the server's work and GitHub's), whether GitHub has it, and what was decided. */
export interface ResolveGithubConflictsResponse {
  head: string;
  /** `false` when the push failed (the reason in `pushError`, without a token): the book is resolved on the server, and the next publish or sync pushes it. */
  pushed: boolean;
  pushError?: string;
  /** The files resolved, with the version kept (the first ones: `counts` says how many in all). */
  resolved: Array<{ path: string; choice: GithubConflictChoice }>;
  /** Choices for files that do not conflict (any more): left aside. */
  ignored: string[];
  /** Files the server cannot choose for: kept as the server has them. */
  unresolvable: string[];
  counts: { total: number; server: number; github: number; ignored: number; unresolvable: number };
  /** The version kept of the autopilot's own files, when both sides had changed them. */
  autopilotFiles?: GithubConflictChoice;
}

/** The body of `POST /api/v1/books/:id/autopilot/frozen/:number`: what to do with the change of that chapter (`AutopilotSession.resolveFrozenChange`). */
export interface ResolveFrozenChangeRequest {
  action: FrozenAction;
  /** `frozen` (the chapter's text) or `outline` (its outline entry), for a chapter that has both; without it the action says it. */
  kind?: FrozenChangeKind;
  /** The author's words for the director. */
  note?: string;
}

/** The body of `POST /api/v1/books/:id/chapters/:slug/freeze`: freeze the chapter by hand, or take its record away. */
export interface FreezeChapterRequest {
  frozen: boolean;
}

/** The answer of `GET …/autopilot/frozen` and of `POST …/autopilot/frozen/:number`. */
export type FrozenStatusResponse = FrozenStatus;

/**
 * The `ServerInfo.features` entry of a server that applies the Synopsis to a book: `POST /api/v1/books/:id/autopilot/campaign` with a campaign of reason
 * `outline-change` (`ReviseChaptersRequest`: revise these chapters now, in order, then go on with the plan) and `DELETE` of the same route (cancel what waits).
 * A server without it answers 404 to them: the engine's client refuses before sending (`feature_unavailable`). A later reason of the campaigns announces a
 * feature of its own.
 */
export const SERVER_FEATURE_AUTOPILOT_OUTLINE_APPLY = "autopilot-outline-apply";

/** Whether the server announces that it applies the Synopsis to a book. Takes its info or the list of its features. Never throws: an older server, or an odd answer, says no. */
export function serverSupportsOutlineApply(info: { features?: unknown } | readonly unknown[] | null | undefined): boolean {
  const features = Array.isArray(info) ? info : (info as { features?: unknown } | null | undefined)?.features;
  return Array.isArray(features) && features.includes(SERVER_FEATURE_AUTOPILOT_OUTLINE_APPLY);
}

/**
 * The `ServerInfo.features` entry of a server that reviews a finished book again to a target (`POST /api/v1/books/:id/autopilot/review`, the campaign of reason
 * `review-target`: `AutopilotSession.reviewBook`); `DELETE …/autopilot/campaign` cancels it. A server without it answers 404: the engine's client refuses before sending.
 */
export const SERVER_FEATURE_AUTOPILOT_REVIEW_BOOK = "autopilot-review-book";

/**
 * The `ServerInfo.features` entry of a server whose engine knows the review policy of a run (`AutopilotOptions.review`: the target, the rounds of a chapter, the
 * readers' rounds, the rounds of a review of the book) and says the limit that stopped a run (`state.limitReached`). An older one drops `options.review` from
 * `configure` and `start` without a word: the engine's client refuses to send it there.
 */
export const SERVER_FEATURE_AUTOPILOT_REVIEW_POLICY = "autopilot-review-policy";

/**
 * The `ServerInfo.features` entry of a server whose engine knows the targets for the readers of the review policy (`ReviewPolicy.readersTarget`, `readerTargets`,
 * `readersExcluded`, and the same fields of a review of the book): the readers read a chapter again after its corrections and the chapter is closed only when the
 * director's target, the readers' average and each reader's target are reached. An older one drops them from `configure`, `start` and the review of the book without a
 * word, and would review as if the author had set no target for the readers: the engine's client refuses to send them there.
 */
export const SERVER_FEATURE_AUTOPILOT_REVIEW_TARGETS = "autopilot-review-targets";
/** Versioned human gates, author review continuation and strict chapter/book quality contracts. */
export const SERVER_FEATURE_AUTOPILOT_PLANNING_GATES = "autopilot-planning-gates";

export function announces(info: { features?: unknown } | readonly unknown[] | null | undefined, feature: string): boolean {
  const features = Array.isArray(info) ? info : (info as { features?: unknown } | null | undefined)?.features;
  return Array.isArray(features) && features.includes(feature);
}

/** Whether the server announces that it reviews a finished book again (`autopilot-review-book`). Never throws: an older server, or an odd answer, says no. */
export function serverSupportsReviewBook(info: { features?: unknown } | readonly unknown[] | null | undefined): boolean {
  return announces(info, SERVER_FEATURE_AUTOPILOT_REVIEW_BOOK);
}

/** Whether the server announces the review policy of a run (`autopilot-review-policy`). Never throws. */
export function serverSupportsReviewPolicy(info: { features?: unknown } | readonly unknown[] | null | undefined): boolean {
  return announces(info, SERVER_FEATURE_AUTOPILOT_REVIEW_POLICY);
}

/** Whether the server announces the targets for the readers (`autopilot-review-targets`). Never throws: an older server, or an odd answer, says no. */
export function serverSupportsReviewTargets(info: { features?: unknown } | readonly unknown[] | null | undefined): boolean {
  return announces(info, SERVER_FEATURE_AUTOPILOT_REVIEW_TARGETS);
}

/** Whether the server can safely acknowledge planning gates and continue/override quality reviews. */
export function serverSupportsPlanningGates(info: { features?: unknown } | readonly unknown[] | null | undefined): boolean {
  return announces(info, SERVER_FEATURE_AUTOPILOT_PLANNING_GATES);
}

/** Whether a review policy uses the versioned strict chapter/book quality contract. */
export function asksReviewQuality(policy: unknown): boolean {
  return Boolean(policy && typeof policy === "object" && "quality" in (policy as object));
}

/**
 * The `ServerInfo.features` entry of a server whose engine has the book-level round of a review (#113): when every chapter has its targets and the director's vote of the whole book
 * does not, the director lists the corrections of the whole book (which chapters to change, what in each and why) and the review carries them out, or shows them to the author first
 * (`ReviewPolicy.bookRound`, and `bookRound` of a review of the book); the author decides on them with `POST …/autopilot/review/corrections` (`BookCorrectionsRequest`). An older one drops
 * `bookRound` from `configure`, `start` and the review of the book without a word, and would end the review where it always did: the engine's client refuses to send it there.
 */
export const SERVER_FEATURE_AUTOPILOT_REVIEW_BOOK_ROUND = "autopilot-review-book-round";

/** Whether the server announces the book-level round of a review (`autopilot-review-book-round`). Never throws: an older server, or an odd answer, says no. */
export function serverSupportsReviewBookRound(info: { features?: unknown } | readonly unknown[] | null | undefined): boolean {
  return announces(info, SERVER_FEATURE_AUTOPILOT_REVIEW_BOOK_ROUND);
}

/**
 * Whether a review policy (or a review of the book) turns the book-level round on (`apply` or `ask`). `off` and `null` take it back, which an older server has nothing of to take back:
 * they are sent anywhere.
 */
export function asksReviewBookRound(policy: unknown): boolean {
  if (!policy || typeof policy !== "object") return false;
  const mode = (policy as { bookRound?: unknown }).bookRound;
  return mode === "apply" || mode === "ask";
}

/**
 * The room of the wildcards in the autopilot (#127, `ReviewPolicy.wildcards`): the step `wildcards` before the review of a design, and the plateau breaker of a review of the book,
 * which the server registers when it starts. An older server drops `review.wildcards` and consults nobody.
 */
export const SERVER_FEATURE_AUTOPILOT_WILDCARDS = "autopilot-wildcards";

/** Whether the server announces the room of the wildcards in the autopilot (`autopilot-wildcards`). Never throws: an older server, or an odd answer, says no. */
export function serverSupportsWildcards(info: { features?: unknown } | readonly unknown[] | null | undefined): boolean {
  return announces(info, SERVER_FEATURE_AUTOPILOT_WILDCARDS);
}

/**
 * Whether a review policy turns the room of the wildcards on (before the review of a design, or at a plateau). `null`, or a room with both off, takes it back, which an older server has
 * nothing of to take back: it is sent anywhere.
 */
export function asksWildcards(policy: unknown): boolean {
  if (!policy || typeof policy !== "object") return false;
  const room = (policy as { wildcards?: unknown }).wildcards;
  if (!room || typeof room !== "object") return false;
  return (room as { design?: unknown }).design === true || (room as { plateau?: unknown }).plateau === true;
}


/** The fields of a review policy (or of a review of the book) that need `autopilot-review-targets`. */
export const REVIEW_TARGET_FIELDS = ["readersTarget", "readerTargets", "readersExcluded"] as const;

/**
 * Whether a review policy (or a review of the book) gives one of the targets for the readers a value: a vote, a reader with a target, a reader that does not count. `null`
 * and an empty list take one back, which an older server has nothing of to take back: they are sent anywhere.
 */
export function asksReviewTargets(policy: unknown): boolean {
  if (!policy || typeof policy !== "object") return false;
  const source = policy as Record<string, unknown>;
  const said = (value: unknown): boolean => typeof value === "number" || (Array.isArray(value) ? value.length > 0 : Boolean(value) && typeof value === "object" && Object.keys(value as object).length > 0);
  return REVIEW_TARGET_FIELDS.some((field) => said(source[field]));
}

/**
 * The `ServerInfo.features` entry of a server whose engine designs a book (`StartOptions.design`: the design run of the autopilot, which writes no prose and stops when
 * the director approves the design; `AutopilotStateSummary.design` says how far it got). An older one would drop `design` from `start` without a word and start a run
 * that writes: the engine's client refuses to send it there.
 */
export const SERVER_FEATURE_AUTOPILOT_DESIGN = "autopilot-design";

/** Whether the server announces the design run of the autopilot (`autopilot-design`). Never throws: an older server, or an odd answer, says no. */
export function serverSupportsDesign(info: { features?: unknown } | readonly unknown[] | null | undefined): boolean {
  return announces(info, SERVER_FEATURE_AUTOPILOT_DESIGN);
}

/**
 * The `ServerInfo.features` entry of a server whose engine respects the decisions of a book (`bible/decisions.md`: a locked decision is in every request of the autopilot, and a step
 * that contradicts one is not committed) and that reads the checks of the design (`designFindings`). An older server runs the autopilot without them: the app says so where the
 * author locks a decision, instead of letting a lock look binding when the server that writes the book does not know it.
 */
export const SERVER_FEATURE_BIBLE_DECISIONS = "bible-decisions";

/** Whether the server announces that its autopilot respects the locked decisions of a book (`bible-decisions`). Never throws: an older server, or an odd answer, says no. */
export function serverSupportsDecisions(info: { features?: unknown } | readonly unknown[] | null | undefined): boolean {
  return announces(info, SERVER_FEATURE_BIBLE_DECISIONS);
}

/**
 * The `ServerInfo.features` entry of a server that rewrites the passages the author marked (`POST /api/v1/books/:id/autopilot/annotations`, the campaign of reason
 * `annotations`: `AutopilotSession.reviseAnnotations`) and closes the notes it answered. A server without it answers 404: the engine's client refuses before sending.
 */
export const SERVER_FEATURE_AUTOPILOT_ANNOTATIONS = "autopilot-annotations";

/** Whether the server announces that it works on the author's annotations (`autopilot-annotations`). Never throws: an older server, or an odd answer, says no. */
export function serverSupportsAnnotations(info: { features?: unknown } | readonly unknown[] | null | undefined): boolean {
  return announces(info, SERVER_FEATURE_AUTOPILOT_ANNOTATIONS);
}

/**
 * The `ServerInfo.features` entry of a server whose engine reviews and completes a book whose chapters the author wrote (#125): a design start with `mode: "complete"`
 * (`DesignStartInput.mode`), and `POST /api/v1/books/:id/autopilot/design/proposals` (`DesignProposalsRequest`, `AutopilotSession.applyDesignProposals`). An older server
 * refuses the mode, or would design the book from scratch: the engine's client refuses to send it there.
 */
export const SERVER_FEATURE_AUTOPILOT_DESIGN_COMPLETE = "autopilot-design-complete";

/** Whether the server announces «Review and complete» (`autopilot-design-complete`). Never throws: an older server, or an odd answer, says no. */
export function serverSupportsDesignComplete(info: { features?: unknown } | readonly unknown[] | null | undefined): boolean {
  return announces(info, SERVER_FEATURE_AUTOPILOT_DESIGN_COMPLETE);
}

/**
 * The `ServerInfo.features` entry of a server whose engine carries out the prompts of «Before and after» (#131): `merge` in `POST …/autopilot/start`
 * (`StartOptions.merge`, the steps `synopsis-merge`). An older server does not know the key and would start a run of the book: the engine's client refuses to send it there.
 */
export const SERVER_FEATURE_SYNOPSIS_MERGE = "synopsis-merge";

/** Whether the server announces the prompts of «Before and after» (`synopsis-merge`). Never throws: an older server, or an odd answer, says no. */
export function serverSupportsSynopsisMerge(info: { features?: unknown } | readonly unknown[] | null | undefined): boolean {
  return announces(info, SERVER_FEATURE_SYNOPSIS_MERGE);
}

/** The body of `POST …/autopilot/design/proposals`: the author's decision about the proposals of «Review and complete», and what applying them did. */
export type DesignProposalsRequest = DesignProposalsDecision;
export type DesignProposalsResponse = DesignProposalsResult;

/** The feature a server announces for the campaigns of a reason: the routes of a campaign are there for it. */
export const CAMPAIGN_FEATURES: Readonly<Record<RevisionReason, string>> = {
  "outline-change": SERVER_FEATURE_AUTOPILOT_OUTLINE_APPLY,
  "review-target": SERVER_FEATURE_AUTOPILOT_REVIEW_BOOK,
  annotations: SERVER_FEATURE_AUTOPILOT_ANNOTATIONS,
};

/** The body of `POST /api/v1/books/:id/autopilot/campaign` (`AutopilotSession.reviseChapters`). */
export type ReviseChaptersRequest = ReviseChaptersInput;
/** The body of `POST /api/v1/books/:id/autopilot/review` (`AutopilotSession.reviewBook`). */
export type ReviewBookRequest = ReviewBookInput;
/**
 * The `ServerInfo.features` entry of a server whose engine has the reviews of a design (#108, phase 3): a design run that proposes alternative pitches, reviews every chapter with its
 * neighbours on the twelve criteria of the rubric and analyses the whole structure (`StartOptions.design.workflow`), a review of the design on request (`design.reviewOnly`), the
 * author's choice among the pitches (`POST …/autopilot/design/pitch`) and her decisions about the findings (`POST …/autopilot/design/finding`). An older one refuses a `design` with a
 * key it does not know (a misspelt one would design another book): the engine's client refuses to send it there, with the reason.
 */
export const SERVER_FEATURE_AUTOPILOT_DESIGN_REVIEW = "autopilot-design-review";

/** Whether the server announces the reviews of a design (`autopilot-design-review`). Never throws: an older server, or an odd answer, says no. */
export function serverSupportsDesignReview(info: { features?: unknown } | readonly unknown[] | null | undefined): boolean {
  return announces(info, SERVER_FEATURE_AUTOPILOT_DESIGN_REVIEW);
}

/** The optional one-time decisive Brainstormer/Director round after the ordinary reviews of a design. */
export const SERVER_FEATURE_AUTOPILOT_DESIGN_FINAL_DECISION = "autopilot-design-final-decision";

export function serverSupportsDesignFinalDecision(info: { features?: unknown } | readonly unknown[] | null | undefined): boolean {
  return announces(info, SERVER_FEATURE_AUTOPILOT_DESIGN_FINAL_DECISION);
}

function forcesFinalDecision(value: unknown): boolean {
  return Boolean(value && typeof value === "object" && !Array.isArray(value) && (value as Record<string, unknown>).forceFinalDecision === true);
}

/** Whether a start asks for the final decision round, in a design, a review on request, a finding resolve, or the run's review policy. */
export function asksDesignFinalDecision(start: unknown): boolean {
  if (!start || typeof start !== "object" || Array.isArray(start)) return false;
  const source = start as Record<string, unknown>;
  const design = source.design && typeof source.design === "object" && !Array.isArray(source.design) ? source.design as Record<string, unknown> : undefined;
  const reviewOnly = design?.reviewOnly && typeof design.reviewOnly === "object" && !Array.isArray(design.reviewOnly) ? design.reviewOnly as Record<string, unknown> : undefined;
  const resolve = source.resolve && typeof source.resolve === "object" && !Array.isArray(source.resolve) ? source.resolve as Record<string, unknown> : undefined;
  const options = source.options && typeof source.options === "object" && !Array.isArray(source.options) ? source.options as Record<string, unknown> : undefined;
  return forcesFinalDecision(design?.review) || forcesFinalDecision(reviewOnly?.review) || forcesFinalDecision(resolve?.review) || forcesFinalDecision(options?.review);
}

/**
 * Whether a `design` of a start asks for what only an engine with the reviews of a design has: a workflow with a part on, or a review on request. A plain design, `false` and a workflow that
 * takes everything back (`null`, `{}`) are sent anywhere: the older engines know them.
 */
export function asksDesignReview(design: unknown): boolean {
  if (!design || typeof design !== "object" || Array.isArray(design)) return false;
  const source = design as { workflow?: unknown; reviewOnly?: unknown };
  if (source.reviewOnly !== undefined && source.reviewOnly !== false) return true;
  const workflow = source.workflow;
  if (!workflow || typeof workflow !== "object" || Array.isArray(workflow)) return false;
  return Object.values(workflow as Record<string, unknown>).some((value) => value !== undefined && value !== null && value !== false && value !== 0 && value !== "director");
}

/** The body of `POST /api/v1/books/:id/autopilot/design/pitch` (`AutopilotSession.chooseDesignPitch`): the pitch the author chose among the alternatives the design proposed. */
export type DesignPitchRequest = DesignPitchChoice;
/** The body of `POST /api/v1/books/:id/autopilot/design/finding` (`AutopilotSession.decideDesignFinding`): the author's decision about a finding of the analysis of the design. */
export type DesignFindingRequest = FindingDecisionInput;

/** The body of `POST /api/v1/books/:id/autopilot/review/corrections` (`AutopilotSession.decideBookCorrections`): the author's decision about the corrections of the book that wait for it. */
export type BookCorrectionsRequest = BookCorrectionsDecision;
/** The body of `POST /api/v1/books/:id/autopilot/annotations` (`AutopilotSession.reviseAnnotations`). */
export type ReviseAnnotationsRequest = ReviseAnnotationsInput;
/** The answer of `POST` and `DELETE …/autopilot/campaign`: the campaign as it is saved (`null`: none goes on), and the changes after it. */
export type RevisionCampaignResponse = RevisionCampaignResult;
/** The answer of `POST …/chapters/:slug/freeze`. */
export type FreezeChapterResponse = FrozenChapterResult;

/**
 * The `ServerInfo.features` entry of a server that has the MCP endpoint of a book (`/mcp/<slug>`, which an assistant such as Claude Code connects to with a
 * client token) and the routes that switch it on and off: `GET` and `PUT /api/v1/books/:id/mcp`. A server without it answers 404 to them: a client checks
 * `serverSupportsMcp` before it offers the setting.
 */
export const SERVER_FEATURE_MCP = "mcp";

/** Whether the server announces that it has the MCP endpoint of a book. Never throws: an older server, or an odd answer, says no. */
export function serverSupportsMcp(info: { features?: unknown } | null | undefined): boolean {
  const features = info?.features;
  return Array.isArray(features) && features.includes(SERVER_FEATURE_MCP);
}

/**
 * The `ServerInfo.features` entry of a server on which apps such as ChatGPT and Claude.ai connect to a book by themselves, through OAuth (the owner allows each
 * one on a page of his server): the status of the book's MCP then says how many are connected and where the OAuth server is (`ServerMcpStatus.connections` and
 * `oauth`), and `GET` and `DELETE /api/v1/books/:id/mcp/clients` list and revoke them. A server with the MCP endpoint but without it answers 404 to those two
 * routes: a client checks `serverSupportsMcpOAuth` before it offers the list.
 */
export const SERVER_FEATURE_MCP_OAUTH = "mcp-oauth";

/** Whether the server announces that apps can connect to a book's MCP endpoint through OAuth. Never throws: an older server, or an odd answer, says no. */
export function serverSupportsMcpOAuth(info: { features?: unknown } | null | undefined): boolean {
  const features = info?.features;
  return Array.isArray(features) && features.includes(SERVER_FEATURE_MCP_OAUTH);
}

/** Where a server's OAuth server is, as the status of a book's MCP says it (`GET /api/v1/books/:id/mcp`, from a server that announces `SERVER_FEATURE_MCP_OAUTH`). */
export interface ServerMcpOAuth {
  /** The issuer: the server's public address, or the address on its own computer while it has none. */
  issuer: string;
  /** The metadata of the authorization server (RFC 8414) and of this book as a protected resource (RFC 9728): what an app reads to find out how to get a token. */
  metadataUrl: string;
  resourceMetadataUrl: string;
  /** What an app may ask for: `mcp:read`, `mcp:write`, `mcp:run`. */
  scopes: string[];
}

/**
 * The MCP endpoint of a book as the server reports it: whether it is on, and the address an assistant connects to. It is off until the owner switches it on, one
 * book at a time. `connections` and `oauth` come from a server that announces `SERVER_FEATURE_MCP_OAUTH`; one that has the endpoint without it sends neither
 * (a missing `connections` is *unknown*, not *none*).
 */
export interface ServerMcpStatus {
  bookId: string;
  enabled: boolean;
  /** The last part of the address, made from the title once and the owner's to change: `/mcp/<slug>`. Stable: a new title never moves it. */
  slug: string;
  path: string;
  /** The address to paste into the assistant: `<public address>/mcp/<slug>`, or the local one while the server has no public address. */
  url: string;
  /** Whether `url` can be reached from outside this computer (the server has a public address). */
  public: boolean;
  /** Why `url` works from this computer only, when `public` is false. */
  message?: string;
  /** The versions of the MCP protocol the endpoint speaks, newest first. */
  protocolVersions: string[];
  updatedAt: string;
  /** How many apps are connected to the book through OAuth. Switching the book off, or changing its slug, ends them all. */
  connections?: number;
  oauth?: ServerMcpOAuth;
}

/**
 * The body of `PUT /api/v1/books/:id/mcp`: switch the endpoint on or off and/or choose the slug (lowercase letters and digits, joined by single hyphens, at most 80
 * characters). At least one of the two. Switching off, or choosing another slug, disconnects every app of the book.
 */
export interface UpdateMcpRequest {
  enabled?: boolean;
  slug?: string;
}

/** What an app connected through OAuth may do with a book: `read` always, `write` the editing tools, `run` the autopilot's. (Never `update`: an app cannot update the server.) */
export type ServerMcpClientScope = Exclude<ServerScope, "update">;

/** An app that the owner allowed to use a book through OAuth, as `GET /api/v1/books/:id/mcp/clients` lists it. Never a token. */
export interface ServerMcpClient {
  /** The connection's id: what `DELETE …/mcp/clients/:id` revokes. The same app connected twice has two. */
  id: string;
  /** The id the app registered under. */
  clientId: string;
  /** What the app calls itself, cleaned: one short line, to be shown as text. */
  name: string;
  /** The host (and port, when it has one) the app sends the owner back to: where the owner can see that it is the app's own. */
  redirectHost: string;
  /** What the owner allowed. A server may add others: show what is known and leave the rest out. */
  scopes: ServerMcpClientScope[];
  createdAt: string;
  lastUsedAt: string;
}

/** What `GET /api/v1/books/:id/mcp/clients` answers: `listMcpClients` returns the list. */
export interface ListMcpClientsResponse {
  clients: ServerMcpClient[];
}

/** The `mode`s of `POST /api/v1/books/:id/autopilot/pause`: `now`, `after-step` and `after-chapter` pause (see `AutopilotPauseMode`); `cancel` takes back a pause that waits. */
export const PAUSE_AUTOPILOT_MODES = ["now", "after-step", "after-chapter", "cancel"] as const;

/** How a client asks the server to pause (one of `PAUSE_AUTOPILOT_MODES`). */
export type PauseAutopilotMode = AutopilotPauseMode | "cancel";

export type StartAutopilotRequest = StartOptions & { force?: boolean };
export type PauseAutopilotRequest = { mode: PauseAutopilotMode };
/** The body of `PUT /api/v1/books/:id/autopilot/options`: at least one of the settings that can change while a run goes on (`longRetry` only for a server that announces `SERVER_FEATURE_AUTOPILOT_RETRY`, `resumeAfterRestart` only for one that announces `SERVER_FEATURE_AUTOPILOT_AUTO_RESUME`). */
export type UpdateAutopilotOptionsRequest = AutopilotLiveOptions;
/**
 * The body of `PUT /api/v1/books/:id/autopilot/rules/:index`: the new text of the rule at that index of `state.constraints`, and the text the
 * author saw there (`expectedText`), so that a rule that changed in the meantime is never overwritten (`DELETE …/rules/:index?expectedText=…`
 * takes it as a query parameter). Both answer the snapshot, like `configure`.
 */
export interface UpdateAutopilotRuleRequest {
  text: string;
  expectedText?: string;
}
export type InterveneRequest = InterventionInput;
export type AnswerRequest = QuestionAnswer;

export interface EventsResponse {
  events: AutopilotEvent[];
  lastSeq: number;
}

export interface ErrorResponse {
  code: string;
  message: string;
}

/** Messages carried by the `/api/v1/events` stream. */
export type ServerStreamMessage =
  | { event: "hello"; data: { serverId: string; at: string } }
  | { event: "heartbeat"; data: { at: string } }
  | { event: "autopilot"; data: AutopilotEvent }
  | { event: "book"; data: ServerBookSummary };

export function encodeServerSentEvent(message: ServerStreamMessage, id?: string | number): string {
  const lines = [`event: ${message.event}`];
  if (id !== undefined) lines.push(`id: ${id}`);
  for (const line of JSON.stringify(message.data).split("\n")) lines.push(`data: ${line}`);
  return `${lines.join("\n")}\n\n`;
}

/** Incremental parser for a `text/event-stream` body. */
export class ServerSentEventParser {
  private buffer = "";
  private event = "message";
  private data: string[] = [];

  constructor(private readonly onEvent: (event: string, data: string) => void, private readonly maxEventBytes = 2_000_000) {}

  push(chunk: string): void {
    this.buffer += chunk;
    if (this.buffer.length > this.maxEventBytes) throw new Error("Server event too large.");
    let newline = this.buffer.indexOf("\n");
    while (newline >= 0) {
      const line = this.buffer.slice(0, newline).replace(/\r$/, "");
      this.buffer = this.buffer.slice(newline + 1);
      this.line(line);
      newline = this.buffer.indexOf("\n");
    }
  }

  private line(line: string): void {
    if (!line) {
      if (this.data.length) this.onEvent(this.event, this.data.join("\n"));
      this.event = "message";
      this.data = [];
      return;
    }
    if (line.startsWith(":")) return;
    const colon = line.indexOf(":");
    const field = colon < 0 ? line : line.slice(0, colon);
    const value = colon < 0 ? "" : line.slice(colon + 1).replace(/^ /, "");
    if (field === "event") this.event = value || "message";
    else if (field === "data") this.data.push(value);
  }
}

/** Normalize a server URL typed by the author (`localhost:24242` → `http://localhost:24242`). */
export function normalizeServerUrl(value: string): string {
  let raw = value.trim();
  if (!raw) throw new Error("The server address is empty.");
  const scheme = /^([a-z][a-z0-9+.-]*):\/\//i.exec(raw)?.[1]?.toLowerCase();
  if (scheme && scheme !== "http" && scheme !== "https") throw new Error("The server address must use http or https.");
  if (!scheme) raw = `${/^(localhost|127\.|\[::1\])/i.test(raw) ? "http" : "https"}://${raw}`;
  const url = new URL(raw);
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error("The server address must use http or https.");
  url.hash = "";
  url.search = "";
  return url.toString().replace(/\/+$/, "");
}

export function bookRoute(bookId: string, suffix = ""): string {
  return `/api/v1/books/${encodeURIComponent(bookId)}${suffix}`;
}

/** The text a server signs to prove its identity for one request. */
export function serverIdentityMessage(nonce: string, serverId: string, publicKey: string): string {
  return `${nonce}\n${serverId}\n${publicKey}`;
}

/** 64 random hex characters, used as identity and pairing nonces. */
export function randomNonce(): string {
  const bytes = new Uint8Array(32);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function base64Bytes(value: string): Uint8Array<ArrayBuffer> {
  const binary = atob(value);
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

export interface ServerIdentityCheck {
  /** The signature was verified with Web Crypto. */
  verified: boolean;
  /** This runtime cannot verify Ed25519 signatures (only the fingerprint can be compared). */
  unsupported?: boolean;
  fingerprint: string;
  /** Whether the server speaks an API this engine supports: reported, never thrown, so the host decides how to say it. */
  compatibility: ServerCompatibility;
}

/**
 * Check that a signed `/api/v1/info` answer comes from the holder of the announced key: the
 * fingerprint must match the key and the signature must cover this nonce. Throws when they do not.
 */
export async function verifyServerIdentity(info: ServerInfo, nonce: string): Promise<ServerIdentityCheck> {
  if (!info.publicKey || !info.signature || !info.fingerprint || info.nonce !== nonce) throw new Error("The personal server did not prove its identity.");
  const compatibility = serverCompatibility(info);
  const subtle = globalThis.crypto.subtle;
  const keyBytes = base64Bytes(info.publicKey);
  const digest = new Uint8Array(await subtle.digest("SHA-256", keyBytes));
  const fingerprint = Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
  if (fingerprint !== info.fingerprint) throw new Error("The personal server's identity does not match its key.");
  let key: CryptoKey;
  try {
    key = await subtle.importKey("spki", keyBytes, { name: "Ed25519" }, false, ["verify"]);
  } catch {
    return { verified: false, unsupported: true, fingerprint, compatibility };
  }
  const valid = await subtle.verify({ name: "Ed25519" }, key, base64Bytes(info.signature), new TextEncoder().encode(serverIdentityMessage(nonce, info.serverId, info.publicKey)));
  if (!valid) throw new Error("The personal server's identity signature is not valid.");
  return { verified: true, fingerprint, compatibility };
}

export type { AutopilotSnapshot };
