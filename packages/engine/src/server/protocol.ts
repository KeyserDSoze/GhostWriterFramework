import type { AiRuntimeConfig, AiTimeouts, RedactedAiIntegration, RedactedAiTaskRoute } from "../ai/config.js";
import type { EvaluationTarget } from "../book/paths.js";
import type { BookFileChange, BookFileContent, BookFileEntry } from "../book/store.js";
import type { DirectorOpinion } from "../director/opinion.js";
import type { FrozenChapterResult, FrozenStatus } from "../autopilot/frozen.js";
import type { BookCorrectionsDecision, ReviewBookInput, ReviseChaptersInput, RevisionCampaignResult } from "../autopilot/campaign.js";
import type { ReviseAnnotationsInput } from "../autopilot/annotations.js";
import type { SynopsisResolveAdoptMode, SynopsisResolveBy, SynopsisResolveOutcome, SynopsisResolveResult, SynopsisResolveStep, SynopsisResolveUsage } from "../editorial/versions/synopsis-resolve.js";
import type { AutopilotEvent, AutopilotLiveOptions, AutopilotPauseMode, AutopilotSnapshot, AutopilotStateSummary, FrozenAction, FrozenChangeKind, InterventionInput, QuestionAnswer, StartOptions } from "../autopilot/types.js";
import type { AiCallField } from "../autopilot/calls/types.js";
import type { AiLoopPolicy, AiRetryPolicyOverride } from "../ai/retry.js";

/** The version of the API the personal server speaks, as `ServerInfo.apiVersion` says it. */
export const SERVER_API_VERSION = 1;
export const DEFAULT_SERVER_PORT = 24242;
/** Loopback port of the server's admin panel. */
export const DEFAULT_ADMIN_PORT = 24243;
export const SERVER_PACKAGE_NAME = "narrarium-server";

/**
 * The oldest personal server this release of Narrarium works with: the server of this release. A personal server is not asked feature by feature what it
 * can do; an older one is asked to update, once, and nothing runs on it until it is (`serverUpdateRequired`). Raised with the release of a server whose
 * routes or behaviour the app needs (0.1.61: «Resolve the proposals» takes the drafts named, `candidateIds`, and judges only the newest draft of each entry —
 * an older server knows neither, and would compare every draft of an entry with it, one by one).
 */
export const MIN_SERVER_VERSION = "0.2.0";

const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;

/** Two numbers written in digits, compared as numbers whatever their length (no rounding past the safe integers). */
function compareDigits(left: string, right: string): number {
  if (left.length !== right.length) return left.length - right.length;
  return left < right ? -1 : left > right ? 1 : 0;
}

/** SemVer precedence of two versions `SEMVER` reads (build metadata ignored): negative when `left` is older. */
function compareVersions(left: RegExpExecArray, right: RegExpExecArray): number {
  for (let index = 1; index <= 3; index += 1) {
    const order = compareDigits(left[index], right[index]);
    if (order) return order;
  }
  const [a, b] = [left[4], right[4]];
  if (!a || !b) return a ? -1 : b ? 1 : 0;
  const partsA = a.split(".");
  const partsB = b.split(".");
  for (let index = 0; index < Math.max(partsA.length, partsB.length); index += 1) {
    const [x, y] = [partsA[index], partsB[index]];
    if (x === undefined || y === undefined) return x === undefined ? -1 : 1;
    if (x === y) continue;
    const [numericX, numericY] = [/^\d+$/.test(x), /^\d+$/.test(y)];
    if (numericX && numericY) return compareDigits(x, y);
    if (numericX !== numericY) return numericX ? -1 : 1;
    return x < y ? -1 : 1;
  }
  return 0;
}

/**
 * Whether a personal server that says this version (`ServerInfo.serverVersion`) must be updated before Narrarium starts a run on it: it is older than
 * `MIN_SERVER_VERSION` (a pre-release of it included), or its version cannot be read (none, or not SemVer).
 */
export function serverUpdateRequired(version: string | null | undefined): boolean {
  const found = SEMVER.exec((version ?? "").trim());
  const minimum = SEMVER.exec(MIN_SERVER_VERSION);
  if (!found || !minimum) return true;
  return compareVersions(found, minimum) < 0;
}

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
  /** The capabilities of this server: `SERVER_FEATURE_GITHUB` and `SERVER_FEATURE_GITHUB_CONFLICTS` when `git` is installed. */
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
 * sees next to the client in the admin panel (`verification`).
 */
export type PairingResult = { pending: true } | { token: string; verification: string };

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
  /** For an update that failed: the check that stopped it and what it said, in English, e.g. «install failed (E404): 404 Not Found - GET https://registry.npmjs.org/…tgz». Absent when nothing was recorded. */
  detail?: string;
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
   * copy. Absent: the book keeps its way (a new book: `token`).
   */
  githubAuth?: GitHubAuthMode;
  /**
   * A book of a GitHub repository, which is a project (`SERVER_FEATURE_LAYOUT_2`). The id of the book that owns the repository's working copy: books that name the same `projectId` (and the same storage) share one
   * working copy (absent: the book's own id). `root` is where the book lives in the repository (`books/book_001`; absent: the only book of the project); `bookUid` is its uid in `project.md`, from which the
   * server re-resolves `root` when it says none. A repository without `project.md` is refused (`legacy_layout`); a book stored on the server itself (`local`) sends none of them.
   */
  projectId?: string;
  root?: string;
  bookUid?: string;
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
  /** For a book on GitHub, how it proves itself (`GitHubAuthMode`); absent from a book that is not on GitHub. */
  githubAuth?: GitHubAuthMode;
  /** Only for a book of a repository (see `RegisterBookRequest`): the owner of the working copy it shares, where it lives in the repository, and its uid. */
  projectId?: string;
  root?: string;
  bookUid?: string;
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
  /** Problems of `director.md` (`AskDirectorResult.warnings`). */
  warnings?: string[];
}

/**
 * `POST /api/v1/books/:id/research` (needs `run`): a research of a book made on the personal server — the same researchers, modes and archive as the web
 * app, through the server's network (Brave with the owner's key, the pages of the results). `requestId` and `origin` correlate it (the same request asked
 * again is answered with the report it already has: `adopted`).
 */
export interface ServerResearchRequest {
  query: string;
  questions?: string[];
  context?: string;
  reason?: string;
  period?: string;
  place?: string;
  constraints?: string[];
  output?: string;
  mode?: "deep" | "ai-only" | "internal";
  depth?: "low" | "medium" | "high";
  intents?: Array<"auto" | "news" | "encyclopedia" | "internet">;
  researcher?: string;
  /**
   * The researcher as the client resolved it (its whole file: built-in → account → saga → book), for one the server's copy of the book does not have (a
   * researcher of the author's account or of the saga). Checked like a file of the book: one with problems is refused.
   */
  researcherFile?: string;
  language?: string;
  /** The most model calls the research may make (what the run that asks it has left), within the researcher's own limit. */
  budget?: { maxCalls?: number };
  /** The author's order of the providers for each kind of source (Settings › Deep Search): the primary, then the fallbacks. */
  routes?: Partial<Record<"news" | "encyclopedia" | "internet", { primary?: string; fallbacks?: string[] }>>;
  requestId?: string;
  origin?: { kind: "author" | "copilot" | "director"; runId?: string; round?: number; step?: string; refs?: string[] };
}

export interface ServerResearchAnswer {
  status: "done" | "insufficient" | "failed" | "unavailable" | "refused";
  mode: "deep" | "ai-only" | "internal";
  requestId: string;
  problem?: string;
  errorKind?: string;
  path?: string;
  title?: string;
  /** The report as the server saved it (frontmatter and text). */
  markdown?: string;
  sources: Array<{ title: string; url?: string; path?: string; provider?: string; accessed?: string; content?: string; fetch?: string }>;
  providers: Array<{ provider: string; status: string; results: number; error?: string }>;
  notUsed?: Array<{ provider: string; reason: string }>;
  calls: number;
  cost: number | null;
  requests?: number;
  /** The archive already had the report of this request: given back, nothing asked again. */
  adopted?: boolean;
}

export interface ServerAiStatus {
  configured: boolean;
  /** Every integration, without its key; an integration that sets a thinking level says it (`thinking`). */
  integrations: RedactedAiIntegration[];
  routedTasks: string[];
  updatedAt: string | null;
  /** AI endpoint origins the server owner still has to approve in the admin panel before they can be called. */
  pendingApproval?: string[];
  /** Whether "Tools only" is in force (`AiRuntimeConfig.toolsOnly`: true unless the configuration turned it off). */
  toolsOnly?: boolean;
  /** Whether the hints that help a provider find its cache are sent (`AiRuntimeConfig.promptCacheHints`: true unless the configuration turned them off). */
  promptCacheHints?: boolean;
  /** The route of every routed task, with the thinking level of each target when it sets one (`redactAiRuntimeConfig(...).taskRouting`). */
  taskRouting?: Record<string, RedactedAiTaskRoute>;
  /** The one retry policy the server keeps for every model of every route, when the configuration says one (absent: the defaults). */
  retryPolicy?: AiRetryPolicyOverride;
  /** The start and idle timeouts the server keeps for every attempt, when the configuration says them (absent: the defaults). */
  timeouts?: Partial<AiTimeouts>;
  /** The loop over the whole route, when the configuration says it (absent: off). */
  loop?: AiLoopPolicy;
}

export interface PutAiConfigRequest {
  config: AiRuntimeConfig;
}

/** The answer of `POST /api/v1/books/:id/autopilot/retry-now`: the snapshot after it, and whether the run was waiting (`skipped`: the wait was ended). */
export type RetryNowResponse = AutopilotSnapshot & { skipped: boolean };

/**
 * The `ServerInfo.features` entry of a server on which `git` is installed (`ServerInfo.git`): it keeps the books that are on GitHub in step with
 * GitHub. A capability of the computer the server runs on, not of its version: a server without `git` does not announce it.
 */
export const SERVER_FEATURE_GITHUB = "github";

/**
 * The `ServerInfo.features` entry of a server that lists the conflicts of a GitHub book with GitHub and resolves them: `GET /api/v1/books/:id/github-conflicts`
 * and `POST /api/v1/books/:id/github-conflicts/resolve`. Like `SERVER_FEATURE_GITHUB`, it is announced only by a server on which `git` is installed: a host
 * checks `serverSupportsGithubConflicts` before it offers to resolve them (a server without `git` answers the routes `409 no_remote`).
 */
export const SERVER_FEATURE_GITHUB_CONFLICTS = "github-conflicts";

/** Whether the server announces that it resolves the conflicts with GitHub. Takes its info or the list of its features. Never throws: an odd answer says no. */
export function serverSupportsGithubConflicts(info: { features?: unknown } | readonly unknown[] | null | undefined): boolean {
  const features = Array.isArray(info) ? info : (info as { features?: unknown } | null | undefined)?.features;
  return Array.isArray(features) && features.includes(SERVER_FEATURE_GITHUB_CONFLICTS);
}

/**
 * The `ServerInfo.features` entry of a server that hosts a repository that holds several books under roots (layout schema 2: `project.md`, `books/book_001/…`): a book is registered with
 * `RegisterBookRequest.projectId`, `root` and `bookUid`, books of one repository share one working copy, and a repository with a layout the server does not know is refused (`422 layout_unsupported`).
 * A capability of the version, not of the computer: a server without `git` announces it too (a local book needs none). A host checks `serverSupportsLayout2` before it offers a schema-2 operation.
 */
export const SERVER_FEATURE_LAYOUT_2 = "layout-2";

/** Whether the server announces that it hosts schema-2 repositories. Takes its info or the list of its features. Never throws: an odd answer says no. */
export function serverSupportsLayout2(info: { features?: unknown } | readonly unknown[] | null | undefined): boolean {
  const features = Array.isArray(info) ? info : (info as { features?: unknown } | null | undefined)?.features;
  return Array.isArray(features) && features.includes(SERVER_FEATURE_LAYOUT_2);
}

/**
 * The `ServerInfo.features` entry of a server whose autopilot knows the author's choices (`AutopilotOptions.authorChoices`, `AuthorChoiceSet`): `PUT …/autopilot/options` accepts `authorChoices`, and
 * `POST …/autopilot/choices` answers the questions of the director. A host checks `serverSupportsAuthorChoices` before it offers the option: an older server would ignore it. A capability of the version.
 */
export const SERVER_FEATURE_AUTHOR_CHOICES = "author-choices";

/** Whether the server announces the author's choices. Takes its info or the list of its features. Never throws: an odd answer says no. */
export function serverSupportsAuthorChoices(info: { features?: unknown } | readonly unknown[] | null | undefined): boolean {
  const features = Array.isArray(info) ? info : (info as { features?: unknown } | null | undefined)?.features;
  return Array.isArray(features) && features.includes(SERVER_FEATURE_AUTHOR_CHOICES);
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

/** The body of `POST /api/v1/books/:id/autopilot/campaign` (`AutopilotSession.reviseChapters`): revise these chapters now, for this reason, in order, then go on with the plan; `DELETE` of the same route cancels what waits. */
export type ReviseChaptersRequest = ReviseChaptersInput;
/** The body of `POST /api/v1/books/:id/autopilot/review` (`AutopilotSession.reviewBook`): review the finished book again, to a target. */
export type ReviewBookRequest = ReviewBookInput;
/** The body of `POST /api/v1/books/:id/autopilot/review/corrections` (`AutopilotSession.decideBookCorrections`): the author's decision about the corrections of the book that wait for it. */
export type BookCorrectionsRequest = BookCorrectionsDecision;
/** The body of `POST /api/v1/books/:id/autopilot/annotations` (`AutopilotSession.reviseAnnotations`). */
export type ReviseAnnotationsRequest = ReviseAnnotationsInput;
/** The answer of `POST` and `DELETE …/autopilot/campaign`: the campaign as it is saved (`null`: none goes on), and the changes after it. */
export type RevisionCampaignResponse = RevisionCampaignResult;
/** The answer of `POST …/chapters/:slug/freeze`. */
export type FreezeChapterResponse = FrozenChapterResult;

/** Where a server's OAuth server is, as the status of a book's MCP says it (`GET /api/v1/books/:id/mcp`). */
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
 * book at a time. `connections` and `oauth` say how many apps are connected to it through OAuth and where the OAuth server is.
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

/**
 * «Resolve the proposals» on the server: `POST /api/v1/books/:id/autopilot/resolve` with `{ level?, by, adoptMode?, rest?, candidateIds? }` starts the Director (or the Director and the Brainstormer) on the
 * drafts of the Synopsis that wait for a choice — the newest of each entry is judged, the older ones are set aside — and answers at once with the status; the work goes on in the server and
 * is read with `GET` (`ResolveProposalsStatus`) until it is `done`, and stopped with `DELETE`. Only with no run active (`409 busy`). With `rest` the proposals that come later are decided the same
 * way (see `AutopilotSession.resolveProposals`); with `candidateIds` only the drafts named (at most `RESOLVE_PROPOSALS_MAX_CANDIDATES`, each a candidate id): the two together are refused (`400`).
 */
export interface ResolveProposalsRequest {
  /** What is decided: the drafts of the Synopsis (`design`, the default), the Scripts' proposals (`scripting`) or the chapters' prose (`writing`). */
  level?: "design" | "scripting" | "writing";
  by: SynopsisResolveBy;
  /** Per-job author approval. Separate from `by` (who decides) and `rest` (the policy for future runs). */
  adoptMode?: SynopsisResolveAdoptMode;
  rest?: boolean;
  /** Only these drafts (`cand-…`, the Studio's selection); absent: every proposal still to choose. Never together with `rest`. */
  candidateIds?: string[];
}

/** The most drafts one request of «Resolve the proposals» may name (`ResolveProposalsRequest.candidateIds`). */
export const RESOLVE_PROPOSALS_MAX_CANDIDATES = 1000;

/** Whether a text is the id of a draft of the Synopsis as a request of «Resolve the proposals» names it (`cand-…`). */
export function isResolvableCandidateId(value: unknown): value is string {
  return typeof value === "string" && /^cand-[A-Za-z0-9._-]{1,95}$/.test(value);
}

export interface ResolveProposalRow {
  id: string;
  target: string;
  state: "waiting" | "running" | "done" | "error";
  outcome?: SynopsisResolveOutcome | "failed";
  step?: SynopsisResolveStep;
}

export interface ResolveProposalsStatus {
  state: "idle" | "running" | "done" | "failed" | "cancelled";
  level?: "design" | "scripting" | "writing";
  by?: SynopsisResolveBy;
  adoptMode?: SynopsisResolveAdoptMode;
  rest?: boolean;
  /** How many drafts the request named (`candidateIds`); absent: every draft still to choose was asked. */
  requested?: number;
  /** Correlation id of this operation and of the task in the existing AI-call recorder. */
  jobId?: string;
  host?: "browser" | "server";
  startedAt?: string;
  finishedAt?: string;
  /** Compatibility progress; detailed rows are authoritative when present. */
  progress?: { index: number; total: number };
  active?: number;
  queued?: number;
  completed?: number;
  counts?: { active: number; queued: number; completed: number; errors: number; used: number; kept: number; merged: number; left: number };
  rows?: ResolveProposalRow[];
  current?: { id: string; target: string; step: SynopsisResolveStep };
  usage?: SynopsisResolveUsage;
  /** What happened to each draft, once it is `done` (and what a cancelled or failed one had done so far is in the book). */
  result?: SynopsisResolveResult & { rest?: { runs: number } };
  /** Why it `failed`, in a sentence. */
  error?: string;
}

/** The `mode`s of `POST /api/v1/books/:id/autopilot/pause`: `now`, `after-call`, `after-step` and `after-chapter` pause (see `AutopilotPauseMode`); `cancel` takes back a pause that waits. */
export const PAUSE_AUTOPILOT_MODES = ["now", "after-call", "after-step", "after-chapter", "cancel"] as const;

/** How a client asks the server to pause (one of `PAUSE_AUTOPILOT_MODES`). */
export type PauseAutopilotMode = AutopilotPauseMode | "cancel";

export type StartAutopilotRequest = StartOptions & { force?: boolean };
export type PauseAutopilotRequest = { mode: PauseAutopilotMode };
/** The body of `PUT /api/v1/books/:id/autopilot/options`: at least one of the settings that can change while a run goes on. */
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
}

/**
 * Check that a signed `/api/v1/info` answer comes from the holder of the announced key: the
 * fingerprint must match the key and the signature must cover this nonce. Throws when they do not.
 */
export async function verifyServerIdentity(info: ServerInfo, nonce: string): Promise<ServerIdentityCheck> {
  if (!info.publicKey || !info.signature || !info.fingerprint || info.nonce !== nonce) throw new Error("The personal server did not prove its identity.");
  const subtle = globalThis.crypto.subtle;
  const keyBytes = base64Bytes(info.publicKey);
  const digest = new Uint8Array(await subtle.digest("SHA-256", keyBytes));
  const fingerprint = Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
  if (fingerprint !== info.fingerprint) throw new Error("The personal server's identity does not match its key.");
  let key: CryptoKey;
  try {
    key = await subtle.importKey("spki", keyBytes, { name: "Ed25519" }, false, ["verify"]);
  } catch {
    return { verified: false, unsupported: true, fingerprint };
  }
  const valid = await subtle.verify({ name: "Ed25519" }, key, base64Bytes(info.signature), new TextEncoder().encode(serverIdentityMessage(nonce, info.serverId, info.publicKey)));
  if (!valid) throw new Error("The personal server's identity signature is not valid.");
  return { verified: true, fingerprint };
}

export type { AutopilotSnapshot };
