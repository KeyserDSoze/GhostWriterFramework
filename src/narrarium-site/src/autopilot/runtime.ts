import { AUTOPILOT_LOCK_PREFIX } from "@/branches/locks";
import { serverLayoutOf, workingCopyOwnerId } from "@/repository/bookLocator";
import {
  AutopilotBusyError,
  AutopilotSession,
  serializeTeamProfile,
  AutopilotStartError,
  ServerRequestError,
  isRevisionCampaignErrorCode,
  pendingPlanningGate,
  pickAiRuntimeConfig,
  readStoredAutopilot,
  registerWildcardsPlateauBreaker,
  registerEditorialServices,
  sagaContextProvider,
  remoteBookStore,
  resolveAiCandidates,
  runnerActivity,
  syncBookStores,
  type AiPort,
  type AskDirectorResult,
  type AcknowledgePlanningGateInput,
  type AutopilotEvent,
  type AutopilotLiveOptions,
  type PilotEdit,
  type PilotEditResult,
  type AutopilotSnapshot,
  type ContinueQualityReviewInput,
  type BookCorrectionsDecision,
  type EvaluationTarget,
  type FrozenAction,
  type FrozenChangeKind,
  type FrozenStatus,
  type GithubConflictsResponse,
  type InterventionInput,
  type NarrariumServerClient,
  type QuestionAnswer,
  type ReviewBookInput,
  type ReviseAnnotationsInput,
  type ReviseChaptersInput,
  type RevisionCampaignResult,
  type ResolveGithubConflictsRequest,
  type ResolveGithubConflictsResponse,
  type ResolveProposalsRequest,
  type ResolveProposalsStatus,
  type ServerBookStorage,
  type ServerBookSummary,
  type ServerGitHubConnection,
  type ServerInfo,
  type AuthorChoicesAnswer,
  type ServerStreamMessage,
  type StartOptions,
  cancelEditorialRun as cancelStoredEditorialRun,
  listSynopsisDrafts,
  type EditorialRunState,
} from "narrarium-engine";
import i18n from "@/i18n";
import { localDeviceId } from "@/account/deviceIdentity";
import { createBrowserAi } from "@/autopilot/browserAi";
// What each step of a run of this browser costs is kept with its step as its calls end, whether or not a band shows it.
import "@/autopilot/taskCosts";
import { usePlanningContinuationStore } from "@/autopilot/planningContinuationStore";
import { useQualityReviewStore } from "@/autopilot/qualityReviewStore";
import { BookFolderMissingError, LocalWorkingCopyMissingError, createBrowserBookStore } from "@/autopilot/browserStore";
import { openSagaByRef } from "@/saga/sagaOpen";
import { selectAutopilotControl } from "@/autopilot/control";
import { HandoverCoordinator, HandoverConsentError, isHandoverConsentError, type HandoverConsent, type HandoverOptions, type HandoverPorts, type HandoverRequest, type HandoverSide, type RunInspection, type RunOutcome } from "@/autopilot/handover";
import { setAutopilotHost } from "@/autopilot/host";
import { AutopilotOperationBusyError, BookOperations, type AutopilotOperationKind } from "@/autopilot/operations";
import { copyServerCalls, ensureCallsHost } from "@/autopilot/calls/host";
import { isRecording } from "@/autopilot/calls/recording";
import { pageEnding, setLocalRuns } from "@/autopilot/localRuns";
import { ProposalsResolveError, dismissProposalsJob, identityOf, resolutionStatusFromEvent, resultWasSeen, useProposalsResolution, type ResolutionDelivery } from "@/autopilot/proposalsResolution";
import type { JobProblem } from "@/autopilot/jobProblem";
import { autoResumeOn, decideResume, forgetRun, interruptedRuns, noteResume, recentResumes, rememberRun, rememberStep, endsRunToResume, type ResumeDecision, type ResumeIntent } from "@/autopilot/resume";
import { wireBrowserCalls } from "@/autopilot/calls/wire";
import { PLAN_FULL_LIST_LIMIT } from "@/autopilot/planWindow";
import { hasRunLimit, type PauseCommand, type RunOneKind } from "@/autopilot/quickControls";
import { frozenErrorCode } from "@/autopilot/frozenChapters";
import { AutopilotCampaignRefusedError, campaignRefusal } from "@/autopilot/campaign";
import { assertGithubConflicts, githubConflictFiles, isGithubConflict, noteGithubConflict } from "@/autopilot/githubConflictsServer";
import { RefreshCoordinator } from "@/autopilot/refreshCoordinator";
import { ServerAddressError, validateServerAddress } from "@/autopilot/serverAddress";
import { ServerUpdateRequiredError, assertServerCurrent, assertServerHandlesLayout, serverNeedsUpdate } from "@/autopilot/serverUpdate";
import { serverGitHubSite } from "@/autopilot/serverGitHub";
import { ServerIdentityError, verifiedServer, type VerifiedServer, type VerifiedServerOptions } from "@/autopilot/serverIdentity";
import {
  autopilotChannel,
  emptyView,
  lastRunEnd,
  lastSignalAt,
  shareAutopilotEvent,
  useAutopilotStore,
  type AutopilotChannel,
  type AutopilotChannelMessage,
  type BookSyncStatus,
  type RelayedCommand,
  type SharedServerState,
  type SyncOutcome,
  type SyncOutcomeKind,
} from "@/autopilot/store";
import { rememberLearnedContextTier, rememberLearnedModel } from "@/autopilot/learnedModels";
import { isReturn, onPageEvent, pauseUntilReturn } from "@/autopilot/pageLife";
import { StreamWatchdog } from "@/autopilot/streamWatchdog";
import { budgetsApply, startWithBudgets } from "@/autopilot/startBudgets";
import { latestSummary } from "@/autopilot/summary";
import { describeConflicts, recordedManifest } from "@/autopilot/syncConflicts";
import { SyncBaseError, readSyncBase, writeSyncBase } from "@/autopilot/syncBase";
import { ScreenWakeLock } from "@/autopilot/wakeLock";
import { resolveAuthoritativeBranch } from "@/github/branchResolution";
import { getLocalRepository, localStatus } from "@/repository/localRepository";
import { captureRepositoryOperationScope, currentRepositoryScopeIdentity } from "@/repository/repositoryOperationScope";
import { getExistingLocalBookStructure, pullRemoteChanges, syncFullRepository } from "@/repository/repositoryService";
import { useAuthStore } from "@/store/authStore";
import { useBooksStore } from "@/store/booksStore";
import { useSettingsStore } from "@/store/settingsStore";
import { accountTeamOf } from "@/team/teamFiles";
import { bookStorageMode, resolveGitHubCredential, resolveGitHubRemoteToken, type BookEntry, type PersonalServerSettings } from "@/types/settings";
import { githubRemoteAvailability, isUsableGitHubToken } from "@/github/remoteAvailability";
import { isRepositoryError, repositoryErrorDescription } from "@/repository/repositoryError";

// The autopilot of this browser starts here: the room of the wildcards takes on the plateaus of the reviews whose policy turns it on (#127); the others end as they always did.
registerWildcardsPlateauBreaker();
// The editorial runs this browser drives have the app's own Deep Research as their Researcher (loaded the first time a run asks for research).
registerEditorialServices((bookId) => {
  const book = findBook(bookId);
  const branch = resolveBookBranch(book);
  const port = () => import("@/research/editorialPort").then((module) => module.browserResearchPort({ book, branch, settings: () => useSettingsStore.getState().settings }));
  // The saga of the book, as the agents of its runs are told it: only a saga of this library, opened from its working copy on this device, whose
  // manifest is the one the book names (`openSagaByRef`); the volumes it lists are the ones the author may open (her own saga). Never guessed.
  let members: ReadonlySet<string> = new Set();
  const saga = sagaContextProvider({
    bookStore: createBrowserBookStore(book, branch),
    allowedBooks: () => members,
    sagaStore: async (ref) => {
      const opened = await openSagaByRef(ref);
      if (!opened) return null;
      members = new Set(opened.manifest.books.map((volume) => volume.ref.replace(/^book:/, "")));
      return opened.store;
    },
  });
  // The Director chooses among the book's researchers, and a run resumed after a stop adopts the report its research saved (§12): both through the same port.
  return {
    research: {
      find: async (request) => (await port()).find(request),
      run: async (request, options) => (await port()).run(request, options),
      adopt: async (request) => (await (await port()).adopt?.(request)) ?? null,
      researchers: async (language) => (await (await port()).researchers?.(language)) ?? [],
    },
    providers: { saga },
  };
});

export type AutopilotSetupErrorCode = "no-server" | "book-missing" | "web-locks" | "other-tab" | "github-token" | "no-github-site";


/**
 * The author's account profiles of the editorial team go with every start (B36): the voices the autopilot asks (here or on a personal server, which has no
 * account data) are the ones the pages of the Provocateurs and the Guardians show in force.
 */
function withTeamAccount<T extends { options?: object }>(start: T): T {
  const team = accountTeamOf(useSettingsStore.getState().settings).map((profile) => ({ id: profile.id, slug: profile.slug, text: serializeTeamProfile(profile) }));
  return team.length ? { ...start, options: { ...(start.options ?? {}), teamAccount: team } } : start;
}

export class AutopilotSetupError extends Error {
  constructor(readonly code: AutopilotSetupErrorCode) {
    super(i18n.t(SETUP_ERROR_KEYS[code]));
    this.name = "AutopilotSetupError";
  }
}

const SETUP_ERROR_KEYS: Record<AutopilotSetupErrorCode, string> = {
  "no-server": "autopilot.errors.noServer",
  "book-missing": "autopilot.errors.bookMissing",
  "web-locks": "autopilot.errors.webLocks",
  "other-tab": "autopilot.errors.otherTab",
  "github-token": "autopilot.errors.githubToken",
  "no-github-site": "autopilot.errors.noGithubSite",
};

/** Files changed on both sides stop the hand-over of a book until the author chooses which version of each to keep. */
export class AutopilotSyncConflictsError extends Error {
  constructor(readonly purpose: "moveToServer" | "moveBack" | "frozen" | "job", readonly conflicts: string[]) {
    super(i18n.t(purpose === "moveToServer" ? "autopilot.errors.conflictsMoveToServer" : purpose === "frozen" ? "autopilot.errors.conflictsFrozen" : purpose === "job" ? "autopilot.errors.conflictsJob" : "autopilot.errors.conflictsMoveBack", { count: conflicts.length }));
    this.name = "AutopilotSyncConflictsError";
  }
}

/** The book stays on the server: what the server wrote is not safely in this browser yet. */
export class AutopilotMoveBackError extends Error {
  /** `github-conflict`: the server could not publish because GitHub and the server changed the same files; `githubConflicts` says how many, when the server did. */
  constructor(readonly code: "local-changes" | "server-publish" | "github-conflict", reason = "", readonly githubConflicts: number | null = null) {
    super(i18n.t(`autopilot.errors.moveBack.${code}`, { reason, count: githubConflicts ?? 0 }));
    this.name = "AutopilotMoveBackError";
  }
}

/** Held for the whole of a run of a book: the automatic sync of the branches leaves the book alone meanwhile (`@/branches/autoSync`). */
/** The longest a start waits for a run that has paused and is ending its loop. */
const RUN_ENDING_WAIT_MS = 3_000;
const LOCK_PREFIX = AUTOPILOT_LOCK_PREFIX;
/** One lock per connection to the personal server: whoever holds it keeps the live connection for the whole browser. */
const STREAM_LOCK_PREFIX = "narrarium:autopilot-stream:";
const RELAY_TIMEOUT_MS = 4000;
/** The state of a book is a few kilobytes per chapter: while a long book runs it is downloaded no more often than this. */
const REFRESH_INTERVAL_WHILE_RUNNING_MS = 4000;
/** The server sends a `heartbeat` every 15 seconds: a connection that delivered nothing for three times as long is dead. */
const STREAM_IDLE_LIMIT_MS = 45_000;
/** The pause after a connection to the server failed: it doubles up to the longest, and starts again when the connection holds. */
const RECONNECT_FIRST_MS = 2000;
const RECONNECT_LONGEST_MS = 30_000;
/** A connection that lasted this long was a real one: when it breaks it is opened again at once, instead of waiting as for a server that keeps refusing. */
const STEADY_CONNECTION_MS = 10_000;
/**
 * A request sent on a connection that the network dropped waits for its own timeout (the browser reuses the dead one): the attempt to connect again is given this long
 * the first time, then longer, and made again at once when it stalls, since the abandoned request closed the dead connection and the next one opens a new one.
 */
const CONNECT_FIRST_LIMIT_MS = 4000;
const CONNECT_LIMIT_MS = 10_000;
/** After this many attempts that stalled in a row the server is not reachable: the author is told, and the pause begins. */
const CONNECT_STALLS = 3;
/** A new live connection that delivers nothing for this long (not even the server's `hello`) is dead before it began; the server's heartbeat comes every 15 seconds. */
const STREAM_OPEN_LIMIT_MS = 20_000;
/** A handover that waits for a run to end looks at it again this often, besides when the live events say it ended: a connection that lost an event must not hold the plan for ever. */
const HANDOVER_POLL_MS = 5000;
/** A run that cannot be seen this many times in a row is not waited for any longer: the plan fails and says why. */
const HANDOVER_UNSEEN_LIMIT = 3;
/** The lock of a book that another tab still holds when the plan wants to move it: how many times it is tried again, and how long the first wait is (it grows with each). */
const HANDOVER_LOCK_RETRIES = 4;
const HANDOVER_LOCK_WAIT_MS = 150;

function settings() {
  return useSettingsStore.getState().settings;
}

/** What the app did with a run that was interrupted: resumed it, waits to, or leaves it to the author (and why); `error` when its start failed. */
export interface ResumeReport {
  intent: ResumeIntent;
  decision: ResumeDecision;
  error?: string;
}

/** The writing AI of the autopilot is configured, with the credentials its first model needs: without them a resumed run would only fail. */
function autopilotAiReady(): boolean {
  const [first] = resolveAiCandidates(pickAiRuntimeConfig(settings()), "autopilot");
  if (!first) return false;
  const integration = first.integration;
  return integration.provider === "openai" || integration.provider === "azure_openai" ? Boolean(integration.apiKey?.trim()) : true;
}

export function findBook(bookId: string): BookEntry {
  const book = settings().books.find((entry) => entry.id === bookId);
  if (!book) throw new AutopilotSetupError("book-missing");
  return book;
}

/** Same branch rule as the book pages (`useWorkingBranch`). */
export function resolveBookBranch(book: BookEntry): string {
  const state = useBooksStore.getState();
  const structure = state.structures[book.id];
  return resolveAuthoritativeBranch({
    activeBranch: book.activeBranch,
    workingBranch: state.workingBranches[book.id],
    loadedBranch: structure?.loadedBranch,
    defaultBranch: structure?.defaultBranch,
    userEmail: useAuthStore.getState().user?.email,
  }).branch;
}

export function autopilotHostOf(book: BookEntry): "browser" | "server" {
  return book.autopilotHost === "server" ? "server" : "browser";
}

function hasServer(connection: PersonalServerSettings | undefined): connection is PersonalServerSettings {
  return Boolean(connection?.url.trim() && connection.token.trim());
}

function browserLabel(): string {
  const platform = (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData?.platform || navigator.platform || "browser";
  return `Browser · ${platform}`;
}

/** How often the job «Resolve the proposals» of the server is asked for, and how many answers in a row may fail before the following is given up. */
const RESOLUTION_POLL_MS = 1500;
const RESOLUTION_POLL_FAILURES = 5;

/** The autopilot's saved state is damaged: raised by the engine here, answered as `state_corrupt` by the personal server. */
function isStateCorrupt(error: unknown): boolean {
  return error instanceof Error && (error as { code?: unknown }).code === "state_corrupt";
}

/** A run learned something about a model (the provider refused a thinking level because the request carries tools): the flag goes into the settings and the page says it, once. */
function learnedFromEvent(event: Extract<AutopilotEvent, { type: "model-learned" }>): void {
  rememberLearnedModel({ integrationId: event.integrationId, integrationName: event.integrationName, model: event.model, body: event.body, off: event.off, responses: event.responses });
}

/** Readable message for errors shown in the autopilot views. */
export function describeAutopilotError(error: unknown): string {
  if (error instanceof LocalWorkingCopyMissingError) return i18n.t("autopilot.errors.workingCopy");
  if (error instanceof BookFolderMissingError) return i18n.t("autopilot.errors.bookFolderMissing");
  if (isStateCorrupt(error)) return i18n.t("autopilot.errors.stateCorrupt");
  if (error instanceof ServerIdentityError) return i18n.t(`personalServer.identity.${error.reason}`);
  if (error instanceof ServerAddressError) return i18n.t(`personalServer.address.${error.reason}`);
  if (error instanceof AutopilotBusyError) return i18n.t("autopilot.errors.busy", { label: error.runnerLabel });
  if (error instanceof AutopilotCampaignRefusedError) return i18n.t(`autopilot.campaign.errors.${error.code}`);
  // A start on a book without a description begins with its overview: when that cannot be prepared, the engine says why (the server answers 409 with the code).
  if ((error instanceof AutopilotStartError || error instanceof ServerRequestError) && error.code === "no_description") return i18n.t("autopilot.errors.noDescription", { detail: error.message });
  const frozenCode = frozenErrorCode(error);
  if (frozenCode) return i18n.t(`autopilot.frozen.errors.${frozenCode}`);
  if (error instanceof ServerRequestError) {
    if (error.code === "unreachable") return i18n.t("autopilot.serverOffline");
    if (error.code === "book_not_found") return i18n.t("autopilot.where.serverBookMissing");
    if (error.code === "ai_not_configured") return `${error.message} ${i18n.t("personalServer.aiMissing")}`;
    if (error.code === "maintenance") return i18n.t("personalServer.updates.maintenance");
    if (error.code === "legacy_layout") return i18n.t("autopilot.errors.legacyLayout");
    if (error.code === "github_connection_required") return i18n.t("autopilot.errors.githubConnectionRequired");
    if (error.code === "github_connection_unavailable") return i18n.t("autopilot.errors.githubConnectionUnavailable");
    const conflicts = githubConflictFiles(error);
    if (conflicts !== null) return i18n.t("autopilot.errors.githubConflict", { count: conflicts });
  }
  if (error instanceof Error && error.name === "AiUnavailableError") return i18n.t("autopilot.errors.aiMissing");
  if (isRepositoryError(error)) return repositoryErrorDescription(error, (key, options) => i18n.t(key, options));
  return error instanceof Error ? error.message : String(error);
}

/** What stopped a move or a job, as far as the author can settle it where it stopped (see `JobProblem`). */
export function jobProblemOf(error: unknown): JobProblem {
  if (error instanceof AutopilotMoveBackError && error.code === "github-conflict") return { kind: "github-conflict", files: error.githubConflicts };
  if (isGithubConflict(error)) return { kind: "github-conflict", files: githubConflictFiles(error) };
  if (error instanceof AutopilotSyncConflictsError) return { kind: "file-conflicts", paths: error.conflicts };
  if (isHandoverConsentError(error)) return { kind: "consent", missing: error.missing };
  if (error instanceof ServerUpdateRequiredError || (error instanceof ProposalsResolveError && error.code === "server-old")) return { kind: "server-old" };
  return { kind: "other", message: describeAutopilotError(error) };
}

/** What the server's refusal of «Resolve the proposals» says: `404 not_found` is a server that does not have the route yet, `409 busy` one that is working on the book. */
function proposalsRefusal(error: unknown): unknown {
  if (!(error instanceof ServerRequestError)) return error;
  if (error.status === 404 && error.code === "not_found") return new ProposalsResolveError("server-old");
  if (error.status === 409 && error.code === "busy") return new ProposalsResolveError("busy");
  return error;
}

function bookTitle(bookId: string): string {
  return settings().books.find((book) => book.id === bookId)?.name ?? bookId;
}

function locks(): LockManager | undefined {
  return (navigator as Navigator & { locks?: LockManager }).locks;
}

/** A short name for a connection that can go in a lock's name or a message to other tabs: the token must not. */
function hashKey(value: string): string {
  let first = 0x811c9dc5;
  let second = 0x9e3779b9;
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    first = Math.imul(first ^ code, 0x01000193) >>> 0;
    second = Math.imul(second ^ code, 0x85ebca6b) >>> 0;
    second = (second ^ (second >>> 13)) >>> 0;
  }
  return first.toString(16).padStart(8, "0") + second.toString(16).padStart(8, "0");
}

/** Resolves when the signal aborts, and not before. */
function untilAborted(signal: AbortSignal): Promise<void> {
  return new Promise<void>((resolve) => {
    if (signal.aborted) resolve();
    else signal.addEventListener("abort", () => resolve(), { once: true });
  });
}

function outcomeText(kind: SyncOutcomeKind, conflicts: number): string {
  switch (kind) {
    case "synced": return i18n.t("autopilot.where.synced");
    case "up-to-date": return i18n.t("autopilot.where.upToDate");
    case "published": return i18n.t("autopilot.where.published");
    case "partial": return i18n.t("autopilot.where.partial");
    case "local-changes": return i18n.t("autopilot.where.localChanges");
    case "conflicts": return i18n.t("autopilot.where.conflicts", { count: conflicts });
    default: return "";
  }
}

function syncOutcome(kind: SyncOutcomeKind, extra: Partial<SyncOutcome> = {}): SyncOutcome {
  const conflicts = extra.conflicts ?? [];
  return {
    ok: kind === "synced" || kind === "up-to-date" || kind === "published",
    kind,
    conflicts,
    conflictDetails: [],
    skipped: [],
    message: outcomeText(kind, conflicts.length),
    firstSync: false,
    uploaded: 0,
    downloaded: 0,
    baseSaved: true,
    ...extra,
  };
}

/** How a sync is asked for. */
interface SyncRequest {
  /** GitHub books: publish the browser's own commits first (otherwise they are only reported). */
  push?: boolean;
  /** Raise the error instead of only reporting it as the outcome. */
  throwOnError?: boolean;
  /** How to settle the files changed on both sides: the author's choices; without it they are left as they are. */
  resolve?: (path: string) => "local" | "remote" | "skip";
  message?: string;
  /** Ends the requests of the sync to the server when it aborts: a sync nobody asked for is given up when the connection it was sent on is dead (`abandonBackgroundSyncs`). */
  signal?: AbortSignal;
}

/**
 * A sync that was given up because the connection died under it. It is not a failure of the book: nothing is recorded of it, the files it had already moved stay where they went
 * (every chunk of a sync is atomic and its plan is computed again from both sides, so the next one completes it without conflicts) and it is made again when the connection is back.
 */
class SyncCancelledError extends Error {
  constructor() {
    super("The sync was given up: the connection to the server was lost.");
    this.name = "SyncCancelledError";
  }
}

/** What the runtime needs of its surroundings: the browser's, unless a test gives it others (the tabs of a browser, a fake server). */
export interface RuntimeEnvironment {
  /** The lock manager of this tab. */
  locks?: () => LockManager | undefined;
  /** The channel shared with the other tabs of this browser. */
  channel?: () => AutopilotChannel | null;
  /** Check the identity of the personal server and build its client. */
  connect?: (options: VerifiedServerOptions) => Promise<VerifiedServer>;
  /** How the plans to move the autopilot to the other side keep time (a test shortens them). */
  handover?: HandoverOptions & { pollMs?: number };
  /** The base delay of the engine before it retries a failed step, (a test makes it long or short). */
  retryDelayMs?: number;
  /** How often the job «Resolve the proposals» of the personal server is asked for while it goes on (a test shortens it). */
  resolutionPollMs?: number;
}

interface LocalSessionEntry {
  key: string;
  session: AutopilotSession;
  unsubscribe: () => void;
}

/** The live connection to the personal server as this tab follows it. */
interface FollowedStream {
  controller: AbortController;
  key: string;
  /** `key` as a short hash: what lock names and messages to the other tabs carry. */
  id: string;
  connection: PersonalServerSettings;
  /** The browser's tabs share one connection through a Web Lock: false for a tab that connects by itself. */
  shared: boolean;
  /** This tab holds the connection (always, when it is not shared). */
  leader: boolean;
  /** The tab heard a leader before: if it becomes the leader itself, messages were missed in the handover. */
  sawLeader: boolean;
  /** What the leader knows of the connection: what it tells a tab that asks. */
  known: SharedServerState;
}

export class BrowserAutopilotRuntime {
  private readonly sessions = new Map<string, LocalSessionEntry>();
  private readonly timers = new Map<string, number>();
  private readonly downloads = new RefreshCoordinator<AutopilotSnapshot | null>((bookId) => this.loadSnapshot(bookId));
  /** The downloads of the state of the books the server hosts that are in flight, by book: what a reconnection gives up (`abandonServerDownloads`). */
  private readonly serverDownloads = new Map<string, AbortController>();
  /** The syncs nobody asked for that are in flight, by book: what the loss of the connection gives up (`abandonBackgroundSyncs`). */
  private readonly backgroundSyncs = new Map<string, AbortController>();
  /** The books whose background sync was given up and is still to be made again once the connection is back. */
  private readonly syncsToRedo = new Set<string>();
  private readonly operations = new BookOperations((bookId, operation) => useAutopilotStore.getState().patchView(bookId, { operation }));
  private readonly screen = new ScreenWakeLock();
  private stream: FollowedStream | null = null;
  private unloadGuard = false;
  /** The plans to move the autopilot of a book to the other side of the browser/server pair, one for each book. */
  private readonly handovers: HandoverCoordinator;
  /** How each plan keeps the author's settings (the host of the book is one of them): the component that made the plan gives it. */
  private readonly handoverSavers = new Map<string, () => Promise<unknown>>();
  /** The books whose next start goes on past the budgets (`allowBudgetOverrun`). */
  private readonly budgetOverrun = new Set<string>();
  /** «Resolve the proposals» of the books this browser hosts that goes on: what stops it. */
  private readonly resolutions = new Map<string, AbortController>();
  /** The books whose «Resolve the proposals» on the personal server is being followed (asked for until it ends). */
  private readonly resolutionFollows = new Set<string>();
  /** The books the author asked to put back where they were when the job that moved them is over. */
  private readonly returnAfterJob = new Map<string, HandoverSide>();

  constructor(private readonly env: RuntimeEnvironment = {}) {
    this.channel()?.addEventListener("message", (message: MessageEvent<AutopilotChannelMessage>) => this.onChannelMessage(message.data));
    this.handovers = new HandoverCoordinator(this.handoverPorts(), env.handover);
  }

  /**
   * The AI of a run of this page. When the page ends (a reload, an update, a tab or a browser closed) the browser aborts the call in flight: that
   * failure does not answer, so the engine does not record the step as failed, and the step is the resumed run's to do again. A call the engine
   * abandons itself (a pause «now») ends as always, before and after.
   */
  private aiOfPage(ai: AiPort): AiPort {
    return {
      complete: (request) => ai.complete(request).catch((error: unknown) => {
        if (!pageEnding() || request.signal?.aborted) throw error;
        return new Promise<never>((_, reject) => request.signal?.addEventListener("abort", () => reject(error), { once: true }));
      }),
    };
  }

  private locks(): LockManager | undefined {
    return this.env.locks ? this.env.locks() : locks();
  }

  private channel(): AutopilotChannel | null {
    return this.env.channel ? this.env.channel() : autopilotChannel();
  }

  private connect(options: VerifiedServerOptions): Promise<VerifiedServer> {
    return (this.env.connect ?? verifiedServer)(options);
  }

  private post(message: AutopilotChannelMessage): void {
    try {
      this.channel()?.postMessage(message);
    } catch {
      // Another tab missing an update only delays its view until the next refresh.
    }
  }

  private onChannelMessage(data: AutopilotChannelMessage | undefined): void {
    switch (data?.kind) {
      case "command":
        void this.handleRelayedCommand(data.id, data.bookId, data.command);
        break;
      case "event":
        if (data.event) this.afterEvent(data.event.bookId, data.event, false);
        break;
      case "server-message":
        if (this.followsAs(data.stream, "follower")) {
          this.stream!.sawLeader = true;
          this.onServerMessage(data.message, true);
        }
        break;
      case "server-state":
        if (this.followsAs(data.stream, "follower")) {
          this.stream!.sawLeader = true;
          useAutopilotStore.getState().setServer(data.state);
          this.applyServerBooks(data.state.books);
        }
        break;
      case "server-state-request":
        if (this.stream && this.followsAs(data.stream, "leader")) this.publishState(this.stream);
        break;
      case "server-reconnect":
        // Another tab asked to connect again (after a connection test): the tab that holds the connection does it.
        if (this.stream && this.followsAs(data.stream, "leader")) this.reconnectServer();
        break;
      case "server-reconnected":
        if (this.stream && this.followsAs(data.stream, "follower")) this.afterReconnect(this.stream);
        break;
      case "live-request": {
        // A tab that opened while this one runs the book wants what the step shows: the live part, with the candidate the call asks (events only tell what changes).
        const live = this.sessions.get(data.bookId)?.session.running ? useAutopilotStore.getState().live[data.bookId] : null;
        if (live) this.post({ kind: "live", bookId: data.bookId, live });
        break;
      }
      case "synced":
        useAutopilotStore.getState().patchView(data.bookId, { sync: data.sync });
        if (data.sync.uploaded + data.sync.downloaded > 0) void this.reloadStructure(data.bookId);
        break;
      default:
        break;
    }
  }

  private followsAs(id: string, role: "leader" | "follower"): boolean {
    const stream = this.stream;
    return Boolean(stream && stream.shared && stream.id === id && stream.leader === (role === "leader"));
  }

  private debounce(key: string, delay: number, action: () => void): void {
    const previous = this.timers.get(key);
    if (previous) window.clearTimeout(previous);
    this.timers.set(key, window.setTimeout(() => {
      this.timers.delete(key);
      action();
    }, delay));
  }

  private localSession(book: BookEntry, branch: string): AutopilotSession {
    // The recording of the book's messages is chosen on this device, and the store the session records into is for the account the page is in: both are read when the session is made. A session
    // that is idle is made again when either changes; one that runs keeps them until its run ends.
    const key = `${book.id}:${branch}:${currentRepositoryScopeIdentity()}:${isRecording(book.id) ? "recording" : "not-recording"}`;
    const existing = this.sessions.get(book.id);
    if (existing && (existing.key === key || existing.session.running)) return existing.session;
    existing?.unsubscribe();
    // The step that runs: what its calls cost is counted as one task of the book's autopilot (`usage` of the AI port), whichever tab or page shows it.
    // `last`: the step that has just ended, until the next one starts or the run is over: the calls the run makes in between (the book memory after a step) are that step's.
    const running: { activity?: string; last?: string } = {};
    const session = new AutopilotSession({
      bookId: book.id,
      store: createBrowserBookStore(book, branch),
      ai: this.aiOfPage(createBrowserAi({ usage: () => ({ bookId: book.id, bookName: bookTitle(book.id), origin: "autopilot", ...(running.activity ?? running.last ? { task: running.activity ?? running.last } : {}) }) })),
      host: "browser",
      hostLabel: browserLabel(),
      hostId: localDeviceId(),
      // The memory of the book is kept up to date after the events of a run: always on, it has no switch.
      bookMemory: true,
      ...(this.env.retryDelayMs !== undefined ? { retryDelayMs: this.env.retryDelayMs } : {}),
      ownRunnerAlive: () => this.lockHeldElsewhere(book.id),
      // The engine decides which of the two is called, and when, from where the book is published (after every step, every chapter or never).
      hooks: bookStorageMode(book) === "github" ? {
        afterCommit: () => this.publishFromBrowser(book, branch),
        afterChapter: () => this.publishFromBrowser(book, branch),
        // The end of a run that saved editorial work (a review's proposals close no chapter): said when it cannot be published, so that the author knows it stays on this device.
        afterRun: () => this.publishFromBrowser(book, branch, { told: true }),
      } : undefined,
      // The messages and the response of every AI call of this book's tasks, kept on this device (`autopilot/calls/wire.ts`): the engine's `calls`, `callsSecrets` and `callsAccountScope`,
      // none of them when the author turned the recording off for this book on this device or this browser keeps no IndexedDB (the run is the same either way).
      ...wireBrowserCalls({ bookId: book.id }),
    });
    // The store, and the copies to the place the author chose, are made ready with the session: a task that ends is queued for them by the store itself.
    void ensureCallsHost();
    const scope = currentRepositoryScopeIdentity();
    const unsubscribe = session.subscribe((event) => {
      if (event.type === "task-started") { running.activity = event.activity.id; running.last = undefined; }
      else if (event.type === "task-finished") { running.activity = undefined; running.last = event.activity.id; }
      else if (event.type === "run-ended") { running.activity = undefined; running.last = undefined; }
      // What a run says while its page ends is not shown here or in the other tabs, and changes nothing of what resumes it.
      if (pageEnding()) return;
      const title = bookTitle(book.id);
      useAutopilotStore.getState().ingest(event, title);
      shareAutopilotEvent(event, title);
      // What the app needs to resume the run if the page ends while it goes on: what it does now, and that it is over (paused, stopped, done).
      if (event.type === "task-started") rememberStep(scope, book.id, event.activity.title);
      else if (endsRunToResume(event)) forgetRun(scope, book.id);
      this.afterEvent(book.id, event, true);
    });
    this.sessions.set(book.id, { key, session, unsubscribe });
    return session;
  }

  /**
   * Publish the book's commits of this browser to GitHub: what the engine asks for after a step or a chapter, as the author chose. Without GitHub (no credential,
   * one GitHub refused, offline) the commits wait in the working copy for the next step, chapter or sync, and the run goes on; `told`: and the author is told why (the engine
   * reports the error as the run's own warning), for the publication that nothing else would try again soon.
   */
  private async publishFromBrowser(book: BookEntry, branch: string, options: { told?: boolean } = {}): Promise<void> {
    const token = resolveGitHubRemoteToken(book, settings());
    const availability = githubRemoteAvailability(book, token);
    if (availability !== "ready") {
      if (options.told && availability === "no-credential") throw new Error(i18n.t("autopilot.publish.noCredential"));
      if (options.told && availability === "offline") throw new Error(i18n.t("autopilot.publish.offline"));
      return;
    }
    try {
      await syncFullRepository({ bookId: workingCopyOwnerId(book), owner: book.owner, repo: book.repo, branch, accountIdentity: currentRepositoryScopeIdentity(), token });
    } catch (error) {
      // The engine reports a failed publication in the activity: in the author's words, not GitHub's.
      if (isRepositoryError(error)) throw new Error(repositoryErrorDescription(error, (key, options) => i18n.t(key, options)));
      throw error;
    }
    this.recordSync(book.id, syncOutcome("published"));
  }

  /**
   * Which events make the downloaded state out of date, and when it is worth downloading again. The `state` event of a
   * running book carries what the page shows of its status and statistics (see `latestSummary`), so it asks for nothing.
   * The end of a step brings the plan of the chapter that changed; for a long book that is a big download, so while the
   * run goes on it is asked for at most every few seconds. The start and the end of a run, and a state that is not
   * running (an answer, a pause, a change of settings), are downloaded at once.
   */
  private refreshAfterEvent(bookId: string, event: AutopilotEvent, delay: number): void {
    if (event.type === "state" && event.state.status === "running") return;
    if (event.type !== "task-finished" && event.type !== "state" && event.type !== "run-started" && event.type !== "run-ended") return;
    const spaced = event.type === "task-finished" && this.runningLongBook(bookId);
    this.downloads.schedule(bookId, { delay, minInterval: spaced ? REFRESH_INTERVAL_WHILE_RUNNING_MS : 0 });
  }

  /** The book is running, according to the newest of its last `state` event and its downloaded state, and its plan is long (as long as the page starts to list only a window of it). */
  private runningLongBook(bookId: string): boolean {
    const store = useAutopilotStore.getState();
    const downloaded = store.views[bookId]?.snapshot?.state ?? null;
    const live = store.summaries[bookId];
    const newest = live && (!downloaded || live.updatedAt >= downloaded.updatedAt) ? live : null;
    const chapters = Math.max(newest?.progress.chapters ?? 0, downloaded?.plan?.chapters.length ?? 0);
    return (newest?.status ?? downloaded?.status) === "running" && chapters > PLAN_FULL_LIST_LIMIT;
  }

  /** Refresh views and the book structure after meaningful events (from this tab or another one). */
  private afterEvent(bookId: string, event: AutopilotEvent, local: boolean): void {
    if (event.type === "task-progress") return;
    if (event.type === "model-learned") learnedFromEvent(event);
    if (event.type === "context-tier-learned") rememberLearnedContextTier(event);
    this.refreshAfterEvent(bookId, event, 400);
    if (event.type === "task-finished" && event.activity.status === "succeeded" && event.activity.changedPaths?.some((path) => !path.startsWith("autopilot/"))) {
      this.debounce(`structure:${bookId}`, 1200, () => void this.reloadStructure(bookId));
    }
    if (local && event.type === "run-started") this.onLocalRunChanged();
    if (local && event.type === "run-ended") window.setTimeout(() => this.onLocalRunChanged(), 0);
  }

  private anyLocalRunning(): boolean {
    return [...this.sessions.values()].some((entry) => entry.session.running);
  }

  private onLocalRunChanged(): void {
    const running = this.anyLocalRunning();
    // What the update of the app and a page that cannot load must know before they reload the document.
    const runs = [...this.sessions].filter(([, entry]) => entry.session.running).map(([bookId]) => bookId);
    setLocalRuns(runs);
    if (running && !this.unloadGuard) {
      this.unloadGuard = true;
      window.addEventListener("beforeunload", this.beforeUnload);
    } else if (!running && this.unloadGuard) {
      this.unloadGuard = false;
      window.removeEventListener("beforeunload", this.beforeUnload);
    }
    // Keep the screen awake while this tab writes, so the device does not suspend the run.
    if (running) this.screen.start();
    else void this.screen.stop();
  }

  private readonly beforeUnload = (event: BeforeUnloadEvent) => {
    if (!this.anyLocalRunning()) return;
    event.preventDefault();
    event.returnValue = "";
  };

  private async reloadStructure(bookId: string): Promise<void> {
    try {
      const book = findBook(bookId);
      const loaded = await getExistingLocalBookStructure(workingCopyOwnerId(book), book.owner, book.repo, resolveBookBranch(book), currentRepositoryScopeIdentity(), { entry: book });
      if (loaded) useBooksStore.getState().setStructure(book.id, loaded.structure);
    } catch {
      // The pages reload the structure themselves when they open.
    }
  }

  /** The book's run belongs to another tab of this browser. */
  private async lockHeldElsewhere(bookId: string): Promise<boolean> {
    if (this.sessions.get(bookId)?.session.running) return false;
    const held = await this.locks()?.query?.().catch(() => null);
    const name = `${LOCK_PREFIX}${bookId}`;
    return Boolean(held?.held?.some((lock) => lock.name === name));
  }

  /**
   * Hold the book's lock for the whole of a move: no other tab of this browser can run the autopilot of the book,
   * or move it, until it is over (and the other way round). The tab that already runs the book here is told so by the caller.
   */
  private async holdingTheBook<T>(bookId: string, kind: AutopilotOperationKind, work: () => Promise<T>): Promise<T> {
    const manager = this.locks();
    if (!manager?.request) return work();
    return await manager.request(`${LOCK_PREFIX}${bookId}`, { ifAvailable: true }, async (lock) => {
      if (!lock) throw new AutopilotOperationBusyError(kind, "otherTab");
      return work();
    });
  }

  /**
   * Reload the snapshot shown by the autopilot page, the dock and the launcher. The downloads of a book never overlap:
   * asked while one is on its way, it runs once more right after it (the one in flight may have started before the change
   * the caller waits to see), unless the caller only wants to look (`join`), when the one on its way is enough.
   */
  refresh(bookId: string, options: { join?: boolean } = {}): Promise<AutopilotSnapshot | null> {
    return this.downloads.refresh(bookId, options);
  }

  private async loadSnapshot(bookId: string): Promise<AutopilotSnapshot | null> {
    const store = useAutopilotStore.getState();
    let book: BookEntry;
    try {
      book = findBook(bookId);
    } catch (error) {
      store.patchView(bookId, { error: describeAutopilotError(error), loading: false });
      return null;
    }
    store.patchView(bookId, { loading: true });
    try {
      if (autopilotHostOf(book) === "server") {
        const own = new AbortController();
        this.serverDownloads.set(bookId, own);
        try {
          const { client } = await this.requireServer(own.signal);
          const snapshot = await client.autopilot(book.id);
          useAutopilotStore.getState().patchView(bookId, { snapshot, loading: false, error: null, busyInAnotherTab: false });
          // The summary the page follows comes from the stream's `state` events: one that was missed must not leave it behind what the server just said.
          const summary = snapshot.summary;
          if (summary) useAutopilotStore.setState((state) => ({ summaries: { ...state.summaries, [bookId]: summary } }));
          return snapshot;
        } catch (error) {
          // Given up because the connection it was sent on is dead (`abandonServerDownloads`): the download that takes its place says what the view shows.
          if (own.signal.aborted) return null;
          throw error;
        } finally {
          if (this.serverDownloads.get(bookId) === own) this.serverDownloads.delete(bookId);
        }
      }
      const session = this.localSession(book, resolveBookBranch(book));
      const snapshot = await session.snapshot();
      const busyInAnotherTab = !session.running && snapshot.state?.status === "running" && session.isOwnRunner(snapshot.state.runner) && await this.lockHeldElsewhere(book.id);
      useAutopilotStore.getState().patchView(bookId, { snapshot, loading: false, error: null, busyInAnotherTab });
      // The step that tab runs is shown from its own events on: what it is doing now is asked of it, so that a tab that opens in the middle of a step does not wait for the next one.
      if (busyInAnotherTab) this.post({ kind: "live-request", bookId });
      return snapshot;
    } catch (error) {
      useAutopilotStore.getState().patchView(bookId, { loading: false, error: describeAutopilotError(error) });
      return null;
    }
  }

  /**
   * What a command of the server answered: its snapshot, with the summary of its own session (the pause that waits, the limits of
   * the run, where the book is published). It is the newest thing known of the book, so it is also the summary the page follows.
   */
  private applySnapshot(bookId: string, snapshot: AutopilotSnapshot): void {
    useAutopilotStore.getState().patchView(bookId, { snapshot, error: null });
    const summary = snapshot.summary;
    if (summary) useAutopilotStore.setState((state) => ({ summaries: { ...state.summaries, [bookId]: summary } }));
  }

  async start(bookId: string, options: StartOptions & { force?: boolean; afterRestart?: boolean } = {}, control: { signal?: AbortSignal } = {}): Promise<void> {
    if (!options.afterRestart && !options.acknowledgePlanningGate && !options.continueQualityReview) {
      const snapshot = await this.refresh(bookId, { join: true }).catch(() => null);
      const state = snapshot?.state ?? null;
      // A pilot waiting to go on (its units' runs are made one by one, so `runs` is empty) is not the old pipeline's planning either: resuming it never asks for the classic plan approval.
      const standalonePlanning = options.editorial !== undefined || Boolean(state?.editorial?.runs.length) || Boolean(state?.editorial?.selection);
      if (standalonePlanning) return this.operations.run(bookId, "start", () => this.startNow(bookId, options, control.signal));
      if (state && pendingPlanningGate(state)) {
        useQualityReviewStore.getState().close();
        usePlanningContinuationStore.getState().request({
          bookId,
          state,
          onContinue: async (decision) => {
            const readersEnabled = options.options?.readers ?? state.options.readers;
            const target = {
              directorMinimum: decision.directorMinimum,
              readers: readersEnabled ? { averageMinimum: decision.readerMinimum, participantMinimum: decision.readerMinimum, requiredCount: "all" as const } : null,
              wildcards: { averageMinimum: decision.wildcardMinimum, participantMinimum: decision.wildcardMinimum, requiredCount: "all" as const },
            };
            const quality = {
              version: 1 as const,
              chapter: decision.perChapter ? target : null,
              book: decision.wholeBook ? target : null,
            };
            for (const gate of ["synopsis-consolidated", "plan-approved"] as const) {
              const pending = state.planning?.gates[gate];
              if (pending?.status !== "waiting-author" || (gate === "plan-approved" && state.plan?.approved !== true)) continue;
              await this.acknowledgePlanningGate(bookId, {
                gate,
                revision: pending.revision,
                contentDigest: pending.contentDigest,
                ...(decision.prompt && gate === "plan-approved" ? { customPrompt: decision.prompt } : {}),
              });
            }
            await this.start(bookId, { ...options, options: { ...options.options, review: { ...(options.options?.review && typeof options.options.review === "object" ? options.options.review : {}), targetScore: decision.directorMinimum, quality } } });
            return true;
          },
        });
        return;
      }
      const qualityRequestId = state?.review?.qualityReviewId ?? state?.bookQualityReviewId;
      const qualityRequest = state?.reviewRequests?.find((entry) => entry.id === qualityRequestId && entry.status === "waiting-author");
      if (state && qualityRequest) {
        usePlanningContinuationStore.getState().close();
        useQualityReviewStore.getState().request({
          bookId,
          state,
          request: qualityRequest,
          onContinue: async (decision) => {
            await this.continueQualityReview(bookId, {
              requestId: qualityRequest.id,
              revision: qualityRequest.revision,
              contentDigest: qualityRequest.contentDigest,
              action: decision.action,
              ...(decision.note ? { note: decision.note } : {}),
              ...(decision.prompt ? { customPrompt: decision.prompt } : {}),
            });
            await this.start(bookId, { ...options });
            return true;
          },
        });
        return;
      }
    }
    return this.operations.run(bookId, "start", () => this.startNow(bookId, options, control.signal));
  }

  /** Prove the personal server's identity and protocol version before any editorial run files are created. Stopping an existing run is deliberately not gated. */
  async assertEditorialStartReady(bookId: string, signal?: AbortSignal): Promise<void> {
    const book = findBook(bookId);
    if (autopilotHostOf(book) !== "server") return;
    assertServerCurrent((await this.requireServer(signal)).info);
  }

  /** Persist an exact planning acknowledgement without starting the next phase. */
  acknowledgePlanningGate(bookId: string, input: AcknowledgePlanningGateInput): Promise<void> {
    return this.operations.run(bookId, "start", async () => {
      const book = findBook(bookId);
      if (autopilotHostOf(book) === "server") {
        const { client } = await this.requireServer();
        this.applySnapshot(bookId, await client.acknowledgeAutopilotPlanningGate(book.id, input));
        return;
      }
      const session = this.localSession(book, resolveBookBranch(book));
      await session.acknowledgePlanningGate(input);
      this.applySnapshot(bookId, await session.snapshot());
    });
  }

  /** Persist retry/override of one exact chapter/book quality request, without starting it. */
  continueQualityReview(bookId: string, input: ContinueQualityReviewInput): Promise<void> {
    return this.operations.run(bookId, "start", async () => {
      const book = findBook(bookId);
      if (autopilotHostOf(book) === "server") {
        const { client } = await this.requireServer();
        this.applySnapshot(bookId, await client.continueAutopilotQualityReview(book.id, input));
        return;
      }
      const session = this.localSession(book, resolveBookBranch(book));
      await session.continueQualityReview(input);
      this.applySnapshot(bookId, await session.snapshot());
    });
  }

  /** Run one step, or one chapter, and pause: a start with that limit. The limit is for this run only; the next one has none unless it asks. */
  runOne(bookId: string, kind: RunOneKind): Promise<void> {
    return this.start(bookId, { limits: kind === "step" ? { steps: 1 } : { chapters: 1 } });
  }

  /**
   * The person chose to go on past the budgets: the next start of the book ignores them, that one only (`startWithBudgets`). It is for the start that was refused for them, or the
   * one that goes on after the engine stopped at the cap they gave.
   */
  allowBudgetOverrun(bookId: string): void {
    this.budgetOverrun.add(bookId);
  }

  private async startNow(bookId: string, requested: StartOptions & { force?: boolean; afterRestart?: boolean }, signal?: AbortSignal): Promise<void> {
    const book = findBook(bookId);
    // The money cap the budgets leave (the engine's own cap, see `startWithBudgets`), from what the book holds now: a book without budgets is not read.
    const overrun = this.budgetOverrun.delete(bookId);
    if (budgetsApply(bookId)) await this.refresh(bookId, { join: true }).catch(() => null);
    const startOptions = withTeamAccount(startWithBudgets(book, requested, overrun));
    if (autopilotHostOf(book) === "server") {
      // Check the server before the book's changes are handed to it: one older than this release is updated first, and nothing is started on it.
      assertServerCurrent((await this.requireServer(signal)).info);
      signal?.throwIfAborted();
      const { afterRestart: _local, ...options } = startOptions;
      const { limits, ...unlimited } = options;
      const limited = hasRunLimit(limits);
      await this.syncNow(book.id, { push: true, throwOnError: true, ...(signal ? { signal } : {}) });
      signal?.throwIfAborted();
      const { client } = await this.requireServer(signal);
      this.applySnapshot(bookId, await client.startAutopilot(book.id, limited ? options : unlimited, signal));
      return;
    }
    const options = startOptions;
    const session = this.localSession(book, resolveBookBranch(book));
    // A run that has just paused is over a moment before its loop is: a start made at once (the «Raise the budget and go on» of a stop) waits for the loop to end, and is refused
    // only when the run is really going on.
    if (session.running) {
      await Promise.race([session.waitForIdle(), new Promise<void>((resolve) => setTimeout(resolve, RUN_ENDING_WAIT_MS))]);
      // The lock of the run is let go right after its loop: a moment, so that the start finds it free.
      await new Promise<void>((resolve) => setTimeout(resolve, 100));
    }
    if (session.running) throw new AutopilotBusyError(browserLabel());
    const lockManager = this.locks();
    if (!lockManager?.request) throw new AutopilotSetupError("web-locks");
    await new Promise<void>((resolve, reject) => {
      lockManager.request(`${LOCK_PREFIX}${book.id}`, { ifAvailable: true }, async (lock) => {
        if (!lock) {
          reject(new AutopilotSetupError("other-tab"));
          return;
        }
        try {
          await session.start(options);
        } catch (error) {
          reject(error);
          return;
        }
        // This browser runs the book from now on, until the run ends: a page that ends meanwhile resumes it when the app starts again.
        if (session.running) rememberRun({ bookId: book.id, scope: currentRepositoryScopeIdentity(), since: new Date().toISOString() });
        resolve();
        await session.waitForIdle();
      }).catch(reject);
    });
    await this.refresh(bookId);
  }

  /**
   * Resume the runs of this account that this browser was running when the page ended (a reload, an update of the app, a browser closed or
   * crashed), each in the tab that gets the book's lock, for the books whose autopilot resumes by itself here (on unless the author turned it
   * off on this device). The rules are `decideResume`'s: never a run the author paused or stopped, nor one another tab or host runs; a wait while
   * the device is offline; the author told why when the working copy or the AI is missing, or after three resumes in ten minutes. A run that
   * resumes goes on from what the book saved (a step is saved whole or not at all), and says that it was resumed.
   */
  async resumeInterrupted(): Promise<ResumeReport[]> {
    const scope = currentRepositoryScopeIdentity();
    const reports: ResumeReport[] = [];
    for (const intent of interruptedRuns(scope)) reports.push(await this.resumeOne(intent, scope));
    return reports;
  }

  private async resumeOne(intent: ResumeIntent, scope: string): Promise<ResumeReport> {
    const book = settings().books.find((entry) => entry.id === intent.bookId) ?? null;
    const host = book ? autopilotHostOf(book) : null;
    let state: { status: string; ownRunner: boolean } | null = null;
    let workingCopy = false;
    let heldElsewhere = false;
    if (book && host === "browser") {
      const branch = resolveBookBranch(book);
      heldElsewhere = await this.lockHeldElsewhere(book.id);
      workingCopy = Boolean(await getExistingLocalBookStructure(workingCopyOwnerId(book), book.owner, book.repo, branch, scope, { entry: book }).catch(() => null));
      if (workingCopy && !heldElsewhere) {
        // The state as the book saved it: the session's snapshot shows a run of this host that nobody runs as paused («Interrupted»), which it is
        // to the author, while here it is the run to resume.
        const session = this.localSession(book, branch);
        const stored = await readStoredAutopilot(createBrowserBookStore(book, branch)).catch(() => null);
        const runner = stored?.state?.runner ?? null;
        state = stored?.state ? { status: stored.state.status, ownRunner: Boolean(runner && session.isOwnRunner(runner)) } : null;
      }
    }
    const decision = decideResume({
      host,
      autoResume: autoResumeOn(intent.bookId),
      online: typeof navigator === "undefined" || navigator.onLine !== false,
      settingsReady: useSettingsStore.getState().cloudLoaded,
      state,
      heldElsewhere,
      workingCopy,
      aiReady: autopilotAiReady(),
      resumes: recentResumes(scope, intent.bookId, Date.now()).length,
    });
    if (decision.kind === "skip" && decision.forget) forgetRun(scope, intent.bookId);
    if (decision.kind !== "resume") return { intent, decision };
    noteResume(scope, intent.bookId, Date.now());
    try {
      await this.start(intent.bookId, { afterRestart: true });
      return { intent, decision };
    } catch (error) {
      return { intent, decision, error: describeAutopilotError(error) };
    }
  }

  /**
   * Pause the run: `now` abandons the request in flight, `after-step` lets the step finish, `after-chapter` goes on to the end of the
   * chapter in progress, and `cancel` takes back a pause that waits. Never held back by an operation in progress: pausing is how the author
   * stops an expensive run. A run of another tab is commanded through that tab.
   */
  async pause(bookId: string, mode: PauseCommand): Promise<void> {
    const book = findBook(bookId);
    // The author who stops the run, or takes back the pause, while a switch waits for the step to end has changed their mind about it: the
    // switch is taken back first, so that it does not start the autopilot on the other side after the author stopped it.
    if ((mode === "now" || mode === "cancel") && this.handovers.plan(bookId)?.phase === "armed") await this.handovers.cancel(bookId);
    if (autopilotHostOf(book) === "server") {
      const { client } = await this.requireServer();
      try {
        this.applySnapshot(bookId, await client.pauseAutopilot(book.id, mode));
      } catch (error) {
        // A server older than this way of pausing refuses it as a mode it does not know: it pauses after the step, as it always did.
        if (mode !== "after-call" || !(error instanceof ServerRequestError) || error.status !== 400) throw error;
        this.applySnapshot(bookId, await client.pauseAutopilot(book.id, "after-step"));
      }
      return;
    }
    const session = this.sessions.get(book.id)?.session;
    if (session?.running) {
      if (mode === "cancel") session.cancelPause();
      else session.pause(mode);
      this.notePause(book.id, mode);
      return;
    }
    if (await this.lockHeldElsewhere(book.id)) await this.relay(book.id, mode === "cancel" ? { type: "cancel-pause" } : { type: "pause", mode });
  }

  /**
   * A run the author asks to pause is never resumed by itself, even when the page ends before the step it finishes: the intent goes at once, and
   * comes back if the author takes the pause back.
   */
  private notePause(bookId: string, mode: PauseCommand): void {
    const scope = currentRepositoryScopeIdentity();
    if (mode === "cancel") rememberRun({ bookId, scope, since: new Date().toISOString() });
    else forgetRun(scope, bookId);
  }

  /**
   * Cancel an editorial run (the Studio's «Cancel», D13/B63). When this tab's autopilot carries the run out now, the step is stopped at once: the calls on their way
   * are aborted and nothing of them is saved or applied. Otherwise the cancellation is written in the book (with what the run's saved replies cost), and an
   * autopilot that carries the run out elsewhere sees it at its next step. `null` when the book has no such run.
   */
  async cancelEditorialRun(bookId: string, runId: string): Promise<EditorialRunState | null> {
    const book = findBook(bookId);
    const session = this.sessions.get(book.id)?.session;
    if (autopilotHostOf(book) === "browser" && session?.running) return session.cancelEditorialRun(runId);
    return cancelStoredEditorialRun(createBrowserBookStore(book, resolveBookBranch(book)), runId, new Date());
  }

  /**
   * «Retry now»: end the wait before the next attempt of a failed step (a quick retry), so that the attempt starts
   * at once. Answers whether a wait was skipped: `false` when nothing waited (the wait was already over, or nothing runs), which is no error. Like a
   * pause it is never held back by an operation in progress. A run of another tab is asked through that tab.
   */
  async retryNow(bookId: string): Promise<boolean> {
    const book = findBook(bookId);
    if (autopilotHostOf(book) === "server") {
      const { client } = await this.requireServer();
      const { skipped, ...snapshot } = await client.retryNow(book.id);
      this.applySnapshot(bookId, snapshot);
      return skipped;
    }
    const session = this.sessions.get(book.id)?.session;
    if (session?.running) return session.retryNow();
    if (!(await this.lockHeldElsewhere(book.id))) return false;
    return (await this.relay(book.id, { type: "retry-now" })) === true;
  }

  /**
   * Change where the book is published, whether the run pauses after every chapter, what to do with a changed frozen chapter and the resume after a restart,
   * also while the run goes on: it takes hold from the next step, or the next chapter. A book run by another tab of this browser is changed through that tab, which says it to the others.
   */
  updateOptions(bookId: string, options: AutopilotLiveOptions): Promise<void> {
    return this.operations.run(bookId, "configure", async () => {
      const book = findBook(bookId);
      if (autopilotHostOf(book) === "server") {
        const { client } = await this.requireServer();
        this.applySnapshot(bookId, await client.updateOptions(book.id, options));
        return;
      }
      const session = this.localSession(book, resolveBookBranch(book));
      if (!session.running && await this.lockHeldElsewhere(book.id)) {
        await this.relay(book.id, { type: "update-options", options });
        return;
      }
      await session.updateOptions(options);
      await this.refresh(bookId);
    });
  }

  /**
   * Change the pilot's plan (§4.5), also while a run goes on: a stage not started takes any change, the running one takes a new squad from its next unit, a done stage is locked. A browser runs the
   * edit through its own session (or through the tab that runs the book), the personal server through `PATCH …/autopilot/pilot`. Answers what the engine did: the plan, what it refused and from when
   * each stage takes the change.
   */
  updatePilot(bookId: string, edit: PilotEdit): Promise<PilotEditResult> {
    return this.operations.run(bookId, "configure", async () => {
      const book = findBook(bookId);
      if (autopilotHostOf(book) === "server") {
        const { client } = await this.requireServer();
        const { snapshot, ...result } = await client.updatePilot(book.id, edit);
        this.applySnapshot(bookId, snapshot);
        return result;
      }
      const session = this.localSession(book, resolveBookBranch(book));
      const { state: _state, ...result } = await session.updatePilot(edit);
      await this.refresh(bookId);
      return result;
    });
  }

  /**
   * Publish the book to GitHub now. A book this browser runs: its commits are published. A book the server runs: the server publishes
   * what it wrote first (it publishes by itself after the steps or the chapters the author chose, and this is the one that does not wait),
   * and then this browser pulls it. One operation of the book, like a sync.
   */
  publishNow(bookId: string): Promise<SyncOutcome> {
    return this.operations.run(bookId, "sync", async () => {
      const book = findBook(bookId);
      if (bookStorageMode(book) !== "github") throw new Error(i18n.t("autopilot.errors.notGitHub"));
      if (autopilotHostOf(book) === "server") {
        const { client } = await this.requireServer();
        await this.publishToGithub(book, client);
        return this.syncNow(bookId, { push: true, throwOnError: true });
      }
      const token = resolveGitHubRemoteToken(book, settings());
      if (!isUsableGitHubToken(token)) throw new AutopilotSetupError("github-token");
      await syncFullRepository({ bookId: workingCopyOwnerId(book), owner: book.owner, repo: book.repo, branch: resolveBookBranch(book), accountIdentity: currentRepositoryScopeIdentity(), token });
      const outcome = syncOutcome("published");
      this.recordSync(bookId, outcome);
      return outcome;
    });
  }

  intervene(bookId: string, input: InterventionInput): Promise<void> {
    return this.operations.run(bookId, "intervene", async () => {
      const book = findBook(bookId);
      if (autopilotHostOf(book) === "server") {
        useAutopilotStore.getState().patchView(bookId, { snapshot: await (await this.requireServer()).client.intervene(book.id, input) });
        return;
      }
      const session = this.localSession(book, resolveBookBranch(book));
      if (!session.running && await this.lockHeldElsewhere(book.id)) {
        await this.relay(book.id, { type: "intervene", input });
        return;
      }
      await session.intervene(input);
      await this.refresh(bookId);
    });
  }

  answer(bookId: string, answer: QuestionAnswer): Promise<void> {
    return this.operations.run(bookId, "answer", async () => {
      const book = findBook(bookId);
      if (autopilotHostOf(book) === "server") {
        useAutopilotStore.getState().patchView(bookId, { snapshot: await (await this.requireServer()).client.answer(book.id, answer) });
        return;
      }
      await this.localSession(book, resolveBookBranch(book)).answer(answer);
      await this.refresh(bookId);
    });
  }

  /** Answer the questions of the director about the story (`state.authorChoices`): the browser's session, or the server's `POST …/autopilot/choices`. The run is paused after it, as after an answer. */
  answerChoices(bookId: string, answers: AuthorChoicesAnswer): Promise<void> {
    return this.operations.run(bookId, "answer", async () => {
      const book = findBook(bookId);
      if (autopilotHostOf(book) === "server") {
        this.applySnapshot(bookId, await (await this.requireServer()).client.answerChoices(book.id, answers));
        return;
      }
      await this.localSession(book, resolveBookBranch(book)).answerChoices(answers);
      await this.refresh(bookId);
    });
  }

  configure(bookId: string, options: StartOptions): Promise<void> {
    return this.operations.run(bookId, "configure", async () => {
      const book = findBook(bookId);
      if (autopilotHostOf(book) === "server") {
        const { client } = await this.requireServer();
        useAutopilotStore.getState().patchView(bookId, { snapshot: await client.configureAutopilot(book.id, options) });
        return;
      }
      await this.localSession(book, resolveBookBranch(book)).configure(options);
      await this.refresh(bookId);
    });
  }

  /**
   * Change the text of the permanent rule at `index`, also while a run goes on (the run merges it when its step ends). `expectedText` is the
   * rule as the author saw it: a rule that changed in the meantime is never overwritten, and the refusal carries the engine's code
   * (`rule_changed`, `rule_not_found`, `rule_too_long`, `rule_duplicate`, `rule_empty`).
   */
  updateRule(bookId: string, index: number, text: string, expectedText: string): Promise<void> {
    return this.operations.run(bookId, "configure", async () => {
      const book = findBook(bookId);
      if (autopilotHostOf(book) === "server") {
        const { client } = await this.requireServer();
        this.applySnapshot(bookId, await client.updateRule(book.id, index, text, expectedText));
        return;
      }
      await this.localSession(book, resolveBookBranch(book)).updateRule(index, text, expectedText);
      await this.refresh(bookId);
    });
  }

  /**
   * The changes of the frozen chapters of the book (and of the outline of its written chapters), with what can be done with each: the engine's
   * `frozenStatus`, which also refreshes the count the summary shows.
   */
  async frozenStatus(bookId: string): Promise<FrozenStatus> {
    const book = findBook(bookId);
    if (autopilotHostOf(book) === "server") {
      const { client } = await this.requireServer();
      return client.frozenStatus(book.id);
    }
    return this.localSession(book, resolveBookBranch(book)).frozenStatus();
  }

  /**
   * Decide about the change of a frozen chapter (or of the outline of a written one), as the answer to its question would, also while a run goes
   * on: marking it reviewed is done at once, a review is recorded and carried out by the next run (by a run in progress, at its next step). A
   * book run by another tab of this browser is decided through that tab. On the personal server the author's latest edits are handed to it first
   * (it decides on its own copy of the book), and what it wrote comes back. The refusals keep the engine's code (`frozenErrorCode`).
   */
  resolveFrozenChange(bookId: string, number: number, action: FrozenAction, options: { kind?: FrozenChangeKind; note?: string } = {}): Promise<FrozenStatus> {
    return this.operations.run(bookId, "frozen", async () => {
      const book = findBook(bookId);
      if (autopilotHostOf(book) === "server") {
        await this.handToServer(book);
        const { client } = await this.requireServer();
        const status = await client.resolveFrozenChange(book.id, number, action, options);
        await this.bringFromServer(book, client);
        await this.refresh(bookId);
        return status;
      }
      const session = this.localSession(book, resolveBookBranch(book));
      let status: FrozenStatus;
      if (!session.running && await this.lockHeldElsewhere(book.id)) {
        await this.relay(book.id, { type: "resolve-frozen", number, action, options });
        status = await session.frozenStatus();
      } else {
        status = await session.resolveFrozenChange(number, action, options);
      }
      // Marking it reviewed wrote the chapter's chapter.md (the record of what it is now).
      if (action === "mark-reviewed") await this.reloadStructure(bookId);
      await this.refresh(bookId);
      return status;
    });
  }

  /**
   * Freeze a chapter by hand, as it is now (`by: author`: a change made to it is accepted as it is), or take its record away; the decisions that
   * waited for it are dropped. A book run by another tab is changed through that tab; on the personal server the author's latest edits are handed
   * over first, so that the server freezes the chapter as the author has it, and its chapter.md comes back.
   */
  setChapterFrozen(bookId: string, slug: string, frozen: boolean): Promise<void> {
    return this.operations.run(bookId, "frozen", async () => {
      const book = findBook(bookId);
      if (autopilotHostOf(book) === "server") {
        await this.handToServer(book);
        const { client } = await this.requireServer();
        await client.freezeChapter(book.id, slug, frozen);
        await this.bringFromServer(book, client);
        await this.refresh(bookId);
        return;
      }
      const session = this.localSession(book, resolveBookBranch(book));
      if (!session.running && await this.lockHeldElsewhere(book.id)) await this.relay(book.id, { type: "set-frozen", slug, frozen });
      else if (frozen) await session.freezeChapter(slug);
      else await session.unfreezeChapter(slug);
      await this.reloadStructure(bookId);
      await this.refresh(bookId);
    });
  }

  /**
   * Revise these chapters now, for this reason, in order, then go on with the plan: the engine's campaign (`reviseChapters`), the Synopsis applied to the book. It is
   * recorded also while a run goes on (the run takes it at its next step); a book run by another tab of this browser records it through that tab; on the personal server
   * the author's latest edits are handed to it first (it checks the campaign against its own copy of the book), and what it wrote comes back. A refusal of the engine, here or there, is an `AutopilotCampaignRefusedError` with its code. Nothing is started: `start` does it.
   */
  reviseChapters(bookId: string, input: ReviseChaptersInput): Promise<RevisionCampaignResult> {
    return this.operations.run(bookId, "campaign", () => this.campaignCommand(bookId, { type: "revise-chapters", input }));
  }

  /**
   * Review the finished book again to a target score: the engine's campaign of reason `review-target` (`reviewBook`), with the caps it is given (the options' own). The
   * same ways as `reviseChapters`. Nothing is started: `start` does it.
   */
  reviewBook(bookId: string, input: ReviewBookInput): Promise<RevisionCampaignResult> {
    return this.operations.run(bookId, "campaign", () => this.campaignCommand(bookId, { type: "review-book", input }));
  }

  /**
   * Decide about the corrections of the whole book that wait for the author (a review whose book-level round asks first): the ones chosen are carried out by the next run, the
   * others are left out. The same ways as `reviseChapters`. Nothing is started: `start` does it.
   */
  decideBookCorrections(bookId: string, decision: BookCorrectionsDecision): Promise<RevisionCampaignResult> {
    return this.operations.run(bookId, "campaign", () => this.campaignCommand(bookId, { type: "decide-book-corrections", input: decision }));
  }

  /**
   * Have the autopilot rewrite the passages the author marked: the engine's campaign of reason `annotations` (`reviseAnnotations`). The same ways as `reviseChapters`. Nothing
   * is started: `start` does it.
   */
  reviseAnnotations(bookId: string, input: ReviseAnnotationsInput): Promise<RevisionCampaignResult> {
    return this.operations.run(bookId, "campaign", () => this.campaignCommand(bookId, { type: "revise-annotations", input }));
  }

  /** Cancel the chapters of the campaign that wait (the one being worked finishes): they are left for the author. The same ways as `reviseChapters`. */
  cancelRevisionCampaign(bookId: string): Promise<RevisionCampaignResult> {
    return this.operations.run(bookId, "campaign", () => this.campaignCommand(bookId, { type: "cancel-campaign" }));
  }

  private async campaignCommand(bookId: string, command: Extract<RelayedCommand, { type: "revise-chapters" | "review-book" | "revise-annotations" | "decide-book-corrections" | "cancel-campaign" }>): Promise<RevisionCampaignResult> {
    const book = findBook(bookId);
    try {
      if (autopilotHostOf(book) === "server") {
        await this.handToServer(book);
        const { client } = await this.requireServer();
        const result = command.type === "revise-chapters" ? await client.reviseChapters(book.id, command.input)
          : command.type === "review-book" ? await client.reviewBook(book.id, command.input)
          : command.type === "decide-book-corrections" ? await client.decideBookCorrections(book.id, command.input)
          : command.type === "revise-annotations" ? await client.reviseAnnotations(book.id, command.input)
          : await client.cancelRevisionCampaign(book.id);
        await this.bringFromServer(book, client);
        await this.refresh(bookId);
        return result;
      }
      const session = this.localSession(book, resolveBookBranch(book));
      let result: RevisionCampaignResult;
      if (!session.running && await this.lockHeldElsewhere(book.id)) result = await this.relay(book.id, command) as RevisionCampaignResult;
      else {
        result = command.type === "revise-chapters" ? await session.reviseChapters(command.input)
          : command.type === "review-book" ? await session.reviewBook(command.input)
          : command.type === "decide-book-corrections" ? await session.decideBookCorrections(command.input)
          : command.type === "revise-annotations" ? await session.reviseAnnotations(command.input)
          : await session.cancelRevisionCampaign();
      }
      await this.refresh(bookId);
      return result;
    } catch (error) {
      throw campaignRefusal(error);
    }
  }

  /** The server decides on its own copy of the book: the author's latest edits go there first, and files changed on both sides stop the decision. */
  private async handToServer(book: BookEntry): Promise<void> {
    const outcome = await this.syncNow(book.id, { push: true, throwOnError: true });
    if (outcome.kind === "conflicts") throw new AutopilotSyncConflictsError("frozen", outcome.conflicts);
  }

  /** What the server wrote (a chapter frozen again, a record taken away) comes back to this browser: a GitHub book through GitHub. */
  private async bringFromServer(book: BookEntry, client: NarrariumServerClient): Promise<void> {
    if (bookStorageMode(book) === "github") await this.publishToGithub(book, client);
    await this.syncNow(book.id);
  }

  /** Remove the permanent rule at `index`, with the same guard as `updateRule`: the rules after it move up. */
  removeRule(bookId: string, index: number, expectedText: string): Promise<void> {
    return this.operations.run(bookId, "configure", async () => {
      const book = findBook(bookId);
      if (autopilotHostOf(book) === "server") {
        const { client } = await this.requireServer();
        this.applySnapshot(bookId, await client.removeRule(book.id, index, expectedText));
        return;
      }
      await this.localSession(book, resolveBookBranch(book)).removeRule(index, expectedText);
      await this.refresh(bookId);
    });
  }

  reset(bookId: string): Promise<void> {
    return this.operations.run(bookId, "reset", async () => {
      const book = findBook(bookId);
      if (autopilotHostOf(book) === "server") {
        useAutopilotStore.getState().patchView(bookId, { snapshot: await (await this.requireServer()).client.resetAutopilot(book.id) });
        return;
      }
      await this.localSession(book, resolveBookBranch(book)).reset();
      await this.refresh(bookId);
    });
  }

  /** "What does the director think?" — on the server when the book lives there, otherwise in the browser. */
  async askDirector(bookId: string, input: { target: EvaluationTarget; question?: string; save?: boolean; signal?: AbortSignal }): Promise<AskDirectorResult> {
    const book = findBook(bookId);
    if (autopilotHostOf(book) === "server") {
      await this.requireServer();
      // The director reads the server's copy: hand it the author's latest edits first.
      await this.syncWithServer(book.id, { push: true }).catch(() => undefined);
      const { client } = await this.requireServer();
      const result = await client.askDirector(book.id, { target: input.target, question: input.question, save: input.save }, input.signal);
      if (input.save) this.debounce(`server-sync:${bookId}`, 300, () => void this.syncInBackground(bookId));
      return result;
    }
    const result = await this.localSession(book, resolveBookBranch(book)).askDirector(input);
    if (input.save) this.debounce(`structure:${bookId}`, 300, () => void this.reloadStructure(bookId));
    return result;
  }

  /**
   * «Resolve the proposals»: the Director, or the Director and the Brainstormer, decide the drafts of the Synopsis that wait for a choice — all of them, or the ones `candidateIds`
   * names (the Studio's selection) —, with the checks of the author's own choice; of the drafts of one entry only the newest is judged and the older ones are set aside (see
   * `resolveSynopsisDrafts`); with `rest` the ones to come are decided the same way (a policy of the whole book: never with `candidateIds`). It answers once the work is under way:
   * where it is, and what happened to each draft, is the job of the book (`useProposalsResolution`, `requested` saying how many drafts were named), and the book is held for as long
   * as it goes on, so that nothing else is started on it meanwhile. A book of this browser is resolved by the engine's own session over the working copy; a book of the personal
   * server, by the server, which is followed until it is over. Refused (and nothing is started) while the autopilot works: `ProposalsResolveError` for the server,
   * `AutopilotBusyError` here; and by a server older than this release (`ProposalsResolveError`, `server-old`): it would compare every draft of an entry, one by one, and does not
   * know a selection — it is never asked.
   */
  async resolveProposals(bookId: string, request: ResolveProposalsRequest, options: { onStep?: (step: "syncing" | "starting") => void; returnTo?: HandoverSide } = {}): Promise<void> {
    const book = findBook(bookId);
    if (request.rest && request.candidateIds) throw new TypeError("«The next ones the same way» (rest) is a policy of the whole book: it cannot come with a selection of drafts (candidateIds).");
    const candidateIds = request.candidateIds ? [...new Set(request.candidateIds)] : undefined;
    const input: ResolveProposalsRequest = { ...(request.level && request.level !== "design" ? { level: request.level } : {}), by: request.by, adoptMode: request.adoptMode ?? "review", ...(request.rest ? { rest: true } : {}), ...(candidateIds ? { candidateIds } : {}) };
    const jobs = useProposalsResolution.getState();
    if (autopilotHostOf(book) === "server") {
      return this.holdForResolution(bookId, async (started) => {
        const { client, info } = await this.requireServer();
        if (serverNeedsUpdate(info)) throw new ProposalsResolveError("server-old");
        // The server judges the drafts it has: what this browser made since (the drafts the author selected, the entries they edited) goes to it first, and a conflict with GitHub stops here, where it can be settled.
        options.onStep?.("syncing");
        await this.readyServerCopy(book, client);
        options.onStep?.("starting");
        let status: ResolveProposalsStatus;
        try {
          status = await client.resolveProposals(book.id, input);
        } catch (error) {
          const refusal = proposalsRefusal(error);
          // The server is at it already (asked from another device, or by an earlier visit of this page): what it does is shown, not refused.
          const current = refusal instanceof ProposalsResolveError && refusal.code === "busy" ? await client.resolveProposalsStatus(book.id).catch(() => null) : null;
          if (current?.state !== "running") throw refusal;
          status = current;
        }
        jobs.set(bookId, status);
        jobs.setDelivery(bookId, null);
        if (options.returnTo) this.returnAfterJob.set(bookId, options.returnTo);
        started();
        await this.followResolution(bookId);
      });
    }
    return this.holdForResolution(bookId, async (started) => {
      const session = this.localSession(book, resolveBookBranch(book));
      if (session.running || await this.lockHeldElsewhere(book.id)) throw new AutopilotBusyError(browserLabel());
      options.onStep?.("starting");
      if (options.returnTo) this.returnAfterJob.set(bookId, options.returnTo);
      const controller = new AbortController();
      const startedAtDate = new Date();
      const jobId = `resolve_${startedAtDate.getTime()}`;
      this.resolutions.set(book.id, controller);
      jobs.setDelivery(bookId, null);
      jobs.set(bookId, { state: "running", host: "browser", jobId, ...(input.level ? { level: input.level } : {}), by: input.by, adoptMode: input.adoptMode, ...(input.rest ? { rest: true } : {}), ...(candidateIds ? { requested: candidateIds.length } : {}), startedAt: startedAtDate.toISOString(), active: 0, queued: 0, completed: 0 });
      started();
      try {
        const result = await session.resolveProposals({
          ...input,
          jobId,
          signal: controller.signal,
          onDraft: (event) => {
            const current = useProposalsResolution.getState().jobs[bookId];
            if (current) jobs.set(bookId, resolutionStatusFromEvent(current, event, "browser"));
          },
        });
        const current = useProposalsResolution.getState().jobs[bookId];
        jobs.set(bookId, { ...(current ?? { state: "done" }), state: "done", finishedAt: new Date().toISOString(), result });
      } catch (error) {
        const current = useProposalsResolution.getState().jobs[bookId];
        const cancelled = controller.signal.aborted;
        jobs.set(bookId, { ...(current ?? { state: "failed" }), state: cancelled ? "cancelled" : "failed", finishedAt: new Date().toISOString(), ...(cancelled ? {} : { error: describeAutopilotError(error) }) });
      } finally {
        if (this.resolutions.get(book.id) === controller) this.resolutions.delete(book.id);
        await this.afterResolution(bookId);
      }
    });
  }

  /** Stops the resolution that goes on: what was decided stays decided, and the job says it was cancelled. */
  async cancelProposalsResolution(bookId: string): Promise<void> {
    const book = findBook(bookId);
    if (autopilotHostOf(book) === "server") {
      const { client } = await this.requireServer();
      useProposalsResolution.getState().set(bookId, await client.cancelResolveProposals(book.id));
      this.followProposalsInBackground(bookId);
      return;
    }
    this.resolutions.get(book.id)?.abort();
  }

  /**
   * What the personal server says of «Resolve the proposals» for the book, when a page opens or the dialog does: a job that goes on is shown and followed to its end, and one that ended
   * while the page was away is shown once (not again after the author closed it). A server that has no such route, or cannot be reached, says nothing. A book of this browser has nothing
   * to read: its job is in this page.
   */
  async readProposalsResolution(bookId: string): Promise<void> {
    let book: BookEntry;
    try {
      book = findBook(bookId);
    } catch {
      return;
    }
    if (autopilotHostOf(book) !== "server") return;
    let status: ResolveProposalsStatus;
    try {
      status = await (await this.requireServer()).client.resolveProposalsStatus(book.id);
    } catch {
      return;
    }
    if (status.state === "idle") return;
    if (status.state === "running") {
      useProposalsResolution.getState().set(bookId, status);
      this.followProposalsInBackground(bookId);
    } else if (!resultWasSeen(bookId, status)) {
      useProposalsResolution.getState().set(bookId, status);
      // A job that ended while the page was away: its choices are brought to this copy, unless that was already done for this very job.
      const delivery = useProposalsResolution.getState().deliveries[bookId];
      if (status.host === "server" && (!delivery || delivery.job !== identityOf(status))) void this.deliverResolution(bookId).catch((error: unknown) => useProposalsResolution.getState().setDelivery(bookId, { job: identityOf(status), phase: "behind", cause: "failed", message: describeAutopilotError(error) }));
    }
  }

  /** The author closed the result of the resolution: it goes from the page, and the same one is not shown again. */
  dismissProposalsResolution(bookId: string): void {
    dismissProposalsJob(bookId);
  }

  /** Holds the book for the work of a resolution; the caller says (`started`) when the work is under way, and what refuses it before is thrown to whoever asked. */
  private holdForResolution(bookId: string, work: (started: () => void) => Promise<void>): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      void this.operations.run(bookId, "resolveProposals", () => work(resolve)).then(resolve, reject);
    });
  }

  /** Follows the job of the server that goes on, holding the book when it is free (when it is not, the job is followed all the same). */
  private followProposalsInBackground(bookId: string): void {
    if (this.resolutionFollows.has(bookId)) return;
    void this.holdForResolution(bookId, async (started) => {
      started();
      await this.followResolution(bookId);
    }).catch(() => void this.followResolution(bookId));
  }

  /** Asks the server for the job until it is not going on any more, then reads the book again. A server that cannot be reached for a while ends the following, with the reason. */
  private async followResolution(bookId: string): Promise<void> {
    if (this.resolutionFollows.has(bookId)) return;
    this.resolutionFollows.add(bookId);
    const delay = this.env.resolutionPollMs ?? RESOLUTION_POLL_MS;
    let failures = 0;
    try {
      for (;;) {
        await new Promise<void>((resolve) => window.setTimeout(resolve, delay));
        try {
          const { client } = await this.requireServer();
          const status = await client.resolveProposalsStatus(findBook(bookId).id);
          failures = 0;
          useProposalsResolution.getState().set(bookId, status);
          if (status.state !== "running") break;
        } catch (error) {
          failures += 1;
          if (failures < RESOLUTION_POLL_FAILURES) continue;
          const current = useProposalsResolution.getState().jobs[bookId];
          useProposalsResolution.getState().set(bookId, { ...(current ?? { state: "failed" }), state: "failed", finishedAt: new Date().toISOString(), error: describeAutopilotError(error) });
          break;
        }
      }
    } finally {
      this.resolutionFollows.delete(bookId);
    }
    await this.afterResolution(bookId);
  }

  /**
   * What the book shows once a resolution ended: its autopilot (the policies of «for all the next ones»), and its files, which the Studio and the Synopsis read. A job that ran on the personal
   * server decided in the server's copy: the choices are brought to this browser's copy now (waited for, and checked against the copy), so that what the Studio shows is what the job did;
   * what could not be brought is said with the job (`ResolutionDelivery`), never left to a sync that nobody sees. The book goes back where it was when the author asked for it.
   */
  private async afterResolution(bookId: string): Promise<void> {
    await this.refresh(bookId).catch(() => undefined);
    let hosted: "browser" | "server";
    try {
      hosted = autopilotHostOf(findBook(bookId));
    } catch {
      return;
    }
    if (hosted === "server") await this.deliverNow(bookId);
    else await this.reloadStructure(bookId);
    const back = this.returnAfterJob.get(bookId);
    if (back) setTimeout(() => void this.returnAfterResolution(bookId, back), 0);
  }

  /** The book goes back where it was before the job moved it, once the job is over and its choices are in both places; a refusal stays on the book, said, and the book stays where it is. */
  private async returnAfterResolution(bookId: string, to: HandoverSide): Promise<void> {
    this.returnAfterJob.delete(bookId);
    const jobs = useProposalsResolution.getState();
    const job = jobs.jobs[bookId];
    if (!job || job.state === "running") return;
    const key = identityOf(job);
    const delivery = jobs.deliveries[bookId];
    const note = (returned: NonNullable<ResolutionDelivery["returned"]>) => jobs.setDelivery(bookId, { ...(delivery && delivery.job === key ? delivery : { job: key, phase: "here" as const }), returned });
    try {
      if (delivery && delivery.phase !== "here") throw new Error(delivery.message ?? i18n.t("autopilot.resolve.truth.returnBlocked"));
      await this.moveForHandover(bookId, to);
      note({ to, ok: true });
    } catch (error) {
      note({ to, ok: false, message: describeAutopilotError(error) });
    }
  }

  /**
   * Put the book where the author wants the work to run before a job (the Director's dialogs): the same checks as the Autopilot's move (the server proves itself, is recent enough, has the AI
   * configuration and the GitHub token or connection the book needs — what is missing is `HandoverConsentError`, the author's to give), the same move (the book is published, the server takes
   * it, or the other way round) and the host is saved. A run in progress refuses it, and so does anything else holding the book. Nothing is paused: a job starts only on a stopped book.
   */
  async moveBookForJob(bookId: string, to: HandoverSide, options: { consent?: HandoverConsent; saveSettings?: () => Promise<unknown>; onStep?: (step: "checking" | "moving") => void } = {}): Promise<void> {
    if (autopilotHostOf(findBook(bookId)) === to) return;
    const active = this.operations.current(bookId);
    if (active) throw new AutopilotOperationBusyError(to === "server" ? "moveToServer" : "moveToBrowser", active.kind);
    if (options.saveSettings) this.handoverSavers.set(bookId, options.saveSettings);
    options.onStep?.("checking");
    await this.prepareHandoverMove(bookId, to, options.consent);
    options.onStep?.("moving");
    await this.moveForHandover(bookId, to, options.consent);
  }

  /**
   * The personal server's copy, made current before it judges drafts: GitHub books publish what this browser has not published and ask the server to pull it (and push its own work);
   * local books exchange files both ways. A conflict with GitHub is the server's answer (`409 github_conflict`), a conflict between files is `AutopilotSyncConflictsError`: both are for the
   * author to settle (`JobProblem`), and nothing is started meanwhile.
   */
  private async readyServerCopy(book: BookEntry, client: NarrariumServerClient): Promise<void> {
    if (bookStorageMode(book) === "github") {
      await this.syncNow(book.id, { push: true, throwOnError: true });
      await this.publishToGithub(book, client);
      return;
    }
    const outcome = await this.syncNow(book.id, { throwOnError: true, message: "Sync before the Director" });
    if (outcome.kind === "conflicts") throw new AutopilotSyncConflictsError("job", outcome.conflicts);
  }

  /** Bring what the job that ran on the server decided into this browser's copy, again, as the author asks («Sync now» beside the result). */
  deliverResolution(bookId: string): Promise<void> {
    return this.operations.run(bookId, "sync", () => this.deliverNow(bookId));
  }

  /**
   * The server's choices, in this browser's copy: the server publishes them (it pulls what GitHub has and pushes its own work: this is how a GitHub book travels, whatever the book's
   * publication setting), this browser pulls them, and then the copy itself is read: of the drafts the job decided and set aside, how many are still waiting here. `here` only when none is. A conflict
   * with GitHub, a copy this browser cannot join, and a failure each leave `behind` with the cause, for the result to say and to offer the way out. Never throws.
   */
  private async deliverNow(bookId: string): Promise<void> {
    const jobs = useProposalsResolution.getState();
    const job = jobs.jobs[bookId];
    if (!job || job.state === "running") return;
    const key = identityOf(job);
    const decided = (job.result?.drafts.some((draft) => draft.outcome !== "left") ?? false) || (job.result?.superseded.length ?? 0) > 0;
    if (!decided) {
      jobs.setDelivery(bookId, { job: key, phase: "here" });
      return;
    }
    const set = (delivery: Omit<ResolutionDelivery, "job">) => useProposalsResolution.getState().setDelivery(bookId, { job: key, ...delivery });
    set({ phase: "syncing" });
    try {
      const book = findBook(bookId);
      const { client } = await this.requireServer();
      if (bookStorageMode(book) === "github") {
        await this.publishToGithub(book, client);
        await this.syncNow(bookId, { push: true, throwOnError: true });
        // Publishing this browser's own work may have joined it with the server's: pulled once more, so that the copy holds both.
        await this.syncNow(bookId, { throwOnError: true });
      } else {
        const outcome = await this.syncNow(bookId, { throwOnError: true });
        if (outcome.kind === "conflicts") throw new AutopilotSyncConflictsError("job", outcome.conflicts);
      }
      const missing = await this.undeliveredDrafts(book, job);
      set(missing === 0 ? { phase: "here" } : { phase: "behind", cause: "missing", missing });
    } catch (error) {
      const problem = jobProblemOf(error);
      const message = describeAutopilotError(error);
      set(problem.kind === "github-conflict" ? { phase: "behind", cause: "github-conflict", files: problem.files, message }
        : problem.kind === "file-conflicts" ? { phase: "behind", cause: "file-conflicts", message }
          : { phase: "behind", cause: "failed", message });
    }
  }

  /** How many drafts the job decided (used, kept) or set aside that this browser's copy still has waiting for a choice, or does not have at all: what the author sees is not what the job did. */
  private async undeliveredDrafts(book: BookEntry, job: ResolveProposalsStatus): Promise<number> {
    const result = job.result;
    if (!result) return 0;
    const ids = [...result.drafts.filter((draft) => draft.outcome === "used" || draft.outcome === "kept").map((draft) => draft.id), ...result.superseded];
    if (ids.length === 0) return 0;
    const listed = await listSynopsisDrafts(createBrowserBookStore(book, resolveBookBranch(book)), { language: "en" });
    const state = new Map(listed.drafts.map((view) => [view.candidate.id, view.state]));
    return ids.filter((id) => (state.get(id) ?? "pending") === "pending").length;
  }

  /** The connection the runtime follows: an address typed in the settings counts only once `ensureServerStream` picked it up. */
  private currentConnection(): PersonalServerSettings | undefined {
    return this.stream?.connection ?? settings().personalServer;
  }

  /**
   * The personal server, after it proved the identity pinned in the settings: the only way the runtime
   * talks to it. Every request carries the client token, and some carry secrets (AI keys, GitHub token).
   */
  private async requireServer(signal?: AbortSignal): Promise<VerifiedServer> {
    const connection = this.currentConnection();
    if (!hasServer(connection)) throw new AutopilotSetupError("no-server");
    return this.connect({ connection, ...(signal ? { signal } : {}) });
  }

  /** Send a command to the tab that runs the book's autopilot: what it answers comes back (whether «Retry now» skipped a wait), or why it failed. */
  private relay(bookId: string, command: RelayedCommand): Promise<unknown> {
    const channel = this.channel();
    if (!channel) return Promise.reject(new AutopilotSetupError("other-tab"));
    const id = crypto.randomUUID();
    return new Promise<unknown>((resolve, reject) => {
      const onMessage = (message: MessageEvent<AutopilotChannelMessage>) => {
        const data = message.data;
        if (data?.kind !== "command-result" || data.id !== id) return;
        window.clearTimeout(timer);
        channel.removeEventListener("message", onMessage as EventListener);
        if (data.ok) resolve(data.result);
        else if (isRevisionCampaignErrorCode(data.code)) reject(new AutopilotCampaignRefusedError(data.code, data.error ?? ""));
        else reject(new Error(data.error || i18n.t("autopilot.errors.action")));
      };
      const timer = window.setTimeout(() => {
        channel.removeEventListener("message", onMessage as EventListener);
        reject(new AutopilotSetupError("other-tab"));
      }, RELAY_TIMEOUT_MS);
      channel.addEventListener("message", onMessage as EventListener);
      channel.postMessage({ kind: "command", id, bookId, command } satisfies AutopilotChannelMessage);
    });
  }

  private async handleRelayedCommand(id: string, bookId: string, command: RelayedCommand): Promise<void> {
    const session = this.sessions.get(bookId)?.session;
    if (!session?.running) return;
    try {
      let result: boolean | RevisionCampaignResult | undefined;
      if (command.type === "pause") {
        session.pause(command.mode);
        this.notePause(bookId, command.mode);
      } else if (command.type === "cancel-pause") {
        session.cancelPause();
        this.notePause(bookId, "cancel");
      }
      else if (command.type === "retry-now") result = session.retryNow();
      else if (command.type === "update-options") await session.updateOptions(command.options);
      else if (command.type === "resolve-frozen") await session.resolveFrozenChange(command.number, command.action, command.options);
      else if (command.type === "set-frozen") await (command.frozen ? session.freezeChapter(command.slug) : session.unfreezeChapter(command.slug));
      else if (command.type === "revise-chapters") result = await session.reviseChapters(command.input);
      else if (command.type === "review-book") result = await session.reviewBook(command.input);
      else if (command.type === "decide-book-corrections") result = await session.decideBookCorrections(command.input);
      else if (command.type === "revise-annotations") result = await session.reviseAnnotations(command.input);
      else if (command.type === "cancel-campaign") result = await session.cancelRevisionCampaign();
      else await session.intervene(command.input);
      this.post({ kind: "command-result", id, ok: true, ...(result === undefined ? {} : { result }) });
    } catch (error) {
      const refusal = campaignRefusal(error);
      this.post({ kind: "command-result", id, ok: false, error: refusal instanceof AutopilotCampaignRefusedError ? refusal.message : describeAutopilotError(error), ...(refusal instanceof AutopilotCampaignRefusedError ? { code: refusal.code } : {}) });
    }
  }

  /**
   * Host the book's autopilot on the personal server. GitHub books travel through GitHub (the server
   * clones and pushes the same branch); local books are uploaded file by file with the shared sync.
   */
  moveToServer(bookId: string, consent: { sendAiConfiguration: boolean; sendGitHubToken: boolean; githubAuth?: "connection" }): Promise<void> {
    return this.operations.run(bookId, "moveToServer", () => {
      if (this.sessions.get(bookId)?.session.running) throw new AutopilotBusyError(browserLabel());
      return this.holdingTheBook(bookId, "moveToServer", () => this.moveToServerNow(bookId, consent));
    });
  }

  private async moveToServerNow(bookId: string, consent: { sendAiConfiguration: boolean; sendGitHubToken: boolean; githubAuth?: "connection" }): Promise<void> {
    const book = findBook(bookId);
    if (!hasServer(this.currentConnection())) throw new AutopilotSetupError("no-server");
    // The AI keys and the GitHub token are sent only to a server that proved the identity this device paired with, and a book goes only to a server recent enough to run it.
    const { client: aiClient, info } = await this.requireServer();
    assertServerCurrent(info);
    assertServerHandlesLayout(info, book);
    const branch = resolveBookBranch(book);
    if (consent.sendAiConfiguration) await aiClient.putAiConfig(pickAiRuntimeConfig(settings()));
    let storage: ServerBookStorage = { kind: "local" };
    let githubToken: string | undefined;
    let githubAuth: "connection" | undefined;
    if (bookStorageMode(book) === "github") {
      // The browser publishes the book with its own token, whichever way the server signs in to GitHub afterwards.
      const token = resolveGitHubRemoteToken(book, settings());
      if (!isUsableGitHubToken(token)) throw new AutopilotSetupError("github-token");
      await syncFullRepository({ bookId: workingCopyOwnerId(book), owner: book.owner, repo: book.repo, branch, accountIdentity: currentRepositoryScopeIdentity(), token });
      storage = { kind: "github", owner: book.owner, repo: book.repo, branch };
      // The server's own GitHub connection: no copy of any token travels, and the server refuses the registration (`412 github_connection_required`) while it is not connected.
      if (consent.githubAuth === "connection") githubAuth = "connection";
      else if (consent.sendGitHubToken) githubToken = token;
    }
    // The publication above can take a while: the server proves itself again before it receives the book (and the token).
    const { client } = await this.requireServer();
    const summary = await client.registerBook(book.id, { title: book.name, storage, ...(storage.kind === "github" ? serverLayoutOf(book) : {}), ...(githubToken ? { githubToken } : {}), ...(githubAuth ? { githubAuth } : {}) });
    if (storage.kind === "local") {
      // Files the server already has and that differ from these are not overwritten: the author settles them first.
      const outcome = await this.syncNow(bookId, { message: "Upload from Narrarium", throwOnError: true });
      if (outcome.kind === "conflicts") throw new AutopilotSyncConflictsError("moveToServer", outcome.conflicts);
    }
    useAutopilotStore.getState().patchView(bookId, { server: summary, error: null });
    this.ensureServerStream();
  }

  /**
   * Sends the GitHub app's renewed access token to the server for every GitHub book it runs on that token. The token lasts 8 hours and the server cannot renew
   * it (it has no client secret and never receives the refresh token), so while a browser is open the server's copy is kept fresh. It only touches books the
   * server already holds a token for (the consent given when the book was moved there) and whose token is the app's; it never fails a caller.
   */
  async refreshServerGitHubToken(token: string): Promise<void> {
    if (!token || !hasServer(this.currentConnection())) return;
    for (const book of settings().books) {
      if (autopilotHostOf(book) !== "server" || bookStorageMode(book) !== "github" || resolveGitHubCredential(book, settings())?.source !== "app") continue;
      const held = useAutopilotStore.getState().views[book.id]?.server;
      // A book on the server's own GitHub connection holds no copy of any token: there is nothing to keep fresh, and nothing to send.
      if (!held?.hasGithubToken || held.githubAuth === "connection") continue;
      try {
        const { client } = await this.requireServer();
        await client.registerBook(book.id, { title: book.name, storage: { kind: "github", owner: book.owner, repo: book.repo, branch: resolveBookBranch(book) }, githubToken: token });
      } catch {
        // The server may be away or busy: the next renewal sends it again.
      }
    }
  }

  /**
   * Gives the server the token that the book uses now, for a GitHub book that the server runs and holds a token for: what is done when the author gives the book a token of its own
   * (the server's copy of the app's token lapses in 8 hours; the personal access token does not). It is the consent the author gave when the book was moved, for the same token of the same
   * book, so nothing else is sent; a book the server does not hold a token for gets nothing. `false` when there was nothing to replace; it throws when the server could not be reached.
   */
  async replaceServerGitHubToken(bookId: string): Promise<boolean> {
    const book = findBook(bookId);
    if (autopilotHostOf(book) !== "server" || bookStorageMode(book) !== "github" || !hasServer(this.currentConnection())) return false;
    if (!useAutopilotStore.getState().views[bookId]?.server?.hasGithubToken) return false;
    const token = resolveGitHubRemoteToken(book, settings());
    if (!isUsableGitHubToken(token)) return false;
    const { client } = await this.requireServer();
    const summary = await client.registerBook(bookId, { title: book.name, storage: { kind: "github", owner: book.owner, repo: book.repo, branch: resolveBookBranch(book) }, githubToken: token });
    useAutopilotStore.getState().patchView(bookId, { server: summary });
    return true;
  }

  /**
   * The server's own connection to GitHub, as the server says it now. It is asked where a card that shows it (or the choice of how a book signs in to GitHub) is on screen, never when a page
   * mounts. The status holds only what is public (the code to type, the dates, the account's name, a problem code): never a token.
   */
  async readServerGitHub(): Promise<ServerGitHubConnection> {
    const { client } = await this.requireServer();
    const status = await client.githubConnection();
    useAutopilotStore.getState().setServer({ githubConnection: status });
    return status;
  }

  /**
   * Start the server's own connection to GitHub: the server asks GitHub for a code, answers it, and waits for the owner to type it on github.com by itself. What this browser says is the public
   * Client ID of Narrarium's GitHub App and the broker of this site, and nothing from this browser's own GitHub sign-in (the server's pair is its own: GitHub rotates a refresh token at every use,
   * so a shared one would sign one of the two out). It throws when this build has no Client ID or no broker; a refusal of GitHub comes back as a status with its problem.
   */
  async connectServerGitHub(): Promise<ServerGitHubConnection> {
    const site = serverGitHubSite();
    if (!site) throw new AutopilotSetupError("no-github-site");
    const { client } = await this.requireServer();
    const status = await client.connectGitHub(site);
    useAutopilotStore.getState().setServer({ githubConnection: status });
    return status;
  }

  /** Disconnect the server from GitHub: it stops waiting for a code, forgets its pair and asks the broker to revoke its own token. The books that use it stop until it is connected again. */
  async disconnectServerGitHub(): Promise<ServerGitHubConnection> {
    const { client } = await this.requireServer();
    const status = await client.disconnectGitHub();
    useAutopilotStore.getState().setServer({ githubConnection: status });
    return status;
  }

  /**
   * Bring the server's work back and run the autopilot in this browser again. The server lets the book go only after
   * its work was downloaded without conflicts (the author can choose to leave without it when the server cannot be reached).
   */
  moveToBrowser(bookId: string, options: { discardServerWork?: boolean } = {}): Promise<void> {
    return this.operations.run(bookId, "moveToBrowser", () => this.holdingTheBook(bookId, "moveToBrowser", () => this.moveToBrowserNow(bookId, options)));
  }

  private async moveToBrowserNow(bookId: string, options: { discardServerWork?: boolean }): Promise<void> {
    const book = findBook(bookId);
    const discard = options.discardServerWork === true;
    let client: NarrariumServerClient | null = null;
    let snapshot: AutopilotSnapshot | null = null;
    try {
      if (!hasServer(this.currentConnection())) throw new AutopilotSetupError("no-server");
      client = (await this.requireServer()).client;
      snapshot = await client.autopilot(book.id);
    } catch (error) {
      if (!(error instanceof ServerRequestError && error.code === "book_not_found") && !discard) throw error;
      client = null;
      snapshot = null;
    }
    if (snapshot?.running) throw new AutopilotBusyError(i18n.t("autopilot.host.server"));
    if (snapshot && client && !discard) await this.downloadServerWork(book, client);
    useAutopilotStore.getState().patchView(bookId, { server: null, error: null });
  }

  /** The server's latest work, in this browser, or an error saying why not. */
  private async downloadServerWork(book: BookEntry, client: NarrariumServerClient): Promise<void> {
    if (bookStorageMode(book) === "github") {
      // The server publishes what it wrote to GitHub, where this browser pulls it from.
      try {
        await this.publishToGithub(book, client);
      } catch (error) {
        if (isGithubConflict(error)) throw new AutopilotMoveBackError("github-conflict", "", githubConflictFiles(error));
        throw new AutopilotMoveBackError("server-publish", describeAutopilotError(error));
      }
    }
    const outcome = await this.syncNow(book.id, { throwOnError: true });
    if (outcome.kind === "conflicts") throw new AutopilotSyncConflictsError("moveBack", outcome.conflicts);
    if (outcome.kind === "local-changes") throw new AutopilotMoveBackError("local-changes");
  }

  /**
   * Exchange work with the server. Local books: two-way file sync. GitHub books: the server pushes
   * to GitHub, so the browser pulls (and, with `push`, first publishes its own commits). The outcome says what
   * happened; with `throwOnError` (the default with `push`) a failure is raised instead of only being reported.
   */
  syncWithServer(bookId: string, options: { push?: boolean; throwOnError?: boolean } = {}): Promise<SyncOutcome> {
    return this.operations.run(bookId, "sync", () => this.syncNow(bookId, { push: options.push, throwOnError: options.throwOnError ?? options.push === true }));
  }

  /** Sync again, settling the files that changed on both sides as the author chose: `local` keeps this device's version, `remote` the server's. */
  resolveSyncConflicts(bookId: string, choices: Record<string, "local" | "remote">): Promise<SyncOutcome> {
    const chosen = new Map(Object.entries(choices));
    return this.operations.run(bookId, "sync", () => this.syncNow(bookId, { throwOnError: true, resolve: (path) => chosen.get(path) ?? "skip", message: "Settle conflicts from Narrarium" }));
  }

  /**
   * One page of the files that changed both on the server and on GitHub: the server's own list (`GET …/github-conflicts`), made after a fetch and a merge that writes nothing.
   * Looking changes nothing, so it does not hold the book. A server that does not announce the feature is refused before anything is sent.
   */
  async githubConflicts(bookId: string, page: { offset?: number; limit?: number } = {}): Promise<GithubConflictsResponse> {
    const { client, info } = await this.requireServer();
    assertGithubConflicts(info);
    return client.listGithubConflicts(findBook(bookId).id, page);
  }

  /**
   * Resolve them with the version the author chose of each file (`POST …/github-conflicts/resolve`): the server makes one merge commit and, when the book is published, pushes it.
   * One operation of the book, so that nothing else is started on it meanwhile. The run is not started again: the author resumes it. The summary of the book on the server is
   * read again, so that the notice of the conflicts goes away at once.
   */
  resolveGithubConflicts(bookId: string, request: ResolveGithubConflictsRequest): Promise<ResolveGithubConflictsResponse> {
    return this.operations.run(bookId, "githubConflicts", async () => {
      const { client, info } = await this.requireServer();
      assertGithubConflicts(info);
      const answer = await client.resolveGithubConflicts(findBook(bookId).id, request);
      await client.listBooks().then((books) => this.applyServerBooks(books)).catch(() => undefined);
      return answer;
    });
  }

  /** Ask the server to pull and push the book now. A conflict with GitHub that it answers is kept in the summary of the book (`lastSync`), where «Where it runs» reads it. */
  private async publishToGithub(book: BookEntry, client: NarrariumServerClient): Promise<void> {
    try {
      await client.syncGitHub(book.id);
    } catch (error) {
      noteGithubConflict(book.id, error);
      throw error;
    }
  }

  /** A sync nobody asked for (after a step of the server): it gives way, doing nothing, to whatever else holds the book. */
  private async syncInBackground(bookId: string): Promise<void> {
    const own = new AbortController();
    try {
      await this.operations.runAutomatic(bookId, "sync", () => {
        this.backgroundSyncs.set(bookId, own);
        return this.syncNow(bookId, { signal: own.signal });
      });
    } catch {
      // The outcome is in the book's view (a sync that was given up has none: it is made again when the connection is back).
    } finally {
      if (this.backgroundSyncs.get(bookId) === own) this.backgroundSyncs.delete(bookId);
    }
  }

  /**
   * Give up the syncs nobody asked for that are in flight when the connection to the server is lost: their requests were sent on connections that the network dropped, and wait for the
   * client's timeout (a minute) while the sync holds the book, so that the sync that the reconnection asks for finds the book busy and gives way, and what the author starts waits.
   * They are made again once the connection is back. A sync the author asked for is not given up: they are waiting for it, and it says how it ended.
   */
  private abandonBackgroundSyncs(): void {
    const given = [...this.backgroundSyncs];
    this.backgroundSyncs.clear();
    for (const [bookId, sync] of given) {
      this.syncsToRedo.add(bookId);
      sync.abort();
    }
  }

  private recordSync(bookId: string, outcome: SyncOutcome): void {
    const sync: BookSyncStatus = { ...outcome, at: new Date().toISOString() };
    useAutopilotStore.getState().patchView(bookId, { sync });
    this.post({ kind: "synced", bookId, sync });
  }

  private async syncNow(bookId: string, request: SyncRequest = {}): Promise<SyncOutcome> {
    const book = findBook(bookId);
    if (!hasServer(this.currentConnection())) throw new AutopilotSetupError("no-server");
    let outcome: SyncOutcome;
    try {
      outcome = bookStorageMode(book) === "github" ? await this.syncRepository(book, request) : await this.syncFiles(book, request);
    } catch (error) {
      // Given up on purpose (not a failure of the book, which says nothing of it): a sync that finished is never taken for one that was cancelled, only one that threw while it was.
      if (request.signal?.aborted) throw new SyncCancelledError();
      const failed = syncOutcome("error", { message: describeAutopilotError(error) });
      this.recordSync(bookId, failed);
      if (request.throwOnError) throw error;
      return failed;
    }
    this.recordSync(bookId, outcome);
    if (outcome.uploaded + outcome.downloaded > 0) await this.reloadStructure(bookId);
    return outcome;
  }

  /** A local book: the files of the browser's working copy and of the server, three ways against the base of the last sync. */
  private async syncFiles(book: BookEntry, request: SyncRequest): Promise<SyncOutcome> {
    const branch = resolveBookBranch(book);
    const { client, info } = await this.requireServer(request.signal);
    const { base, found } = await readSyncBase(info.serverId, book.id);
    const local = recordedManifest(createBrowserBookStore(book, branch));
    const remote = recordedManifest(remoteBookStore(client, book.id));
    const result = await syncBookStores({ local: local.store, remote: remote.store, base, resolveConflict: request.resolve, message: request.message ?? "Sync with the personal server" });
    // Not saving the base is not silent: without it the next sync cannot see deletions, and files deleted on one side come back.
    let baseSaved = true;
    try {
      await writeSyncBase(info.serverId, book.id, result.base);
    } catch (error) {
      if (!(error instanceof SyncBaseError)) throw error;
      baseSaved = false;
    }
    const conflictDetails = await describeConflicts({ conflicts: result.conflicts, local: { store: local.store, hashes: local.hashes() }, remote: { store: remote.store, hashes: remote.hashes() }, base });
    // Files left out are said, never ignored: a sync that moved everything it could is still not "all synced" while some stay behind.
    const kind: SyncOutcomeKind = result.conflicts.length ? "conflicts" : !baseSaved ? "error" : result.skipped.length ? "partial" : result.uploaded.length + result.downloaded.length === 0 ? "up-to-date" : "synced";
    return syncOutcome(kind, {
      conflicts: result.conflicts,
      conflictDetails,
      skipped: result.skipped,
      firstSync: !found,
      uploaded: result.uploaded.length,
      downloaded: result.downloaded.length,
      baseSaved,
      ...(kind === "error" ? { message: i18n.t("autopilot.errors.baseSaveFailed") } : {}),
    });
  }

  /** A GitHub book: it travels through GitHub, so the browser pulls what the server pushed (and publishes its own commits when asked). */
  private async syncRepository(book: BookEntry, request: SyncRequest): Promise<SyncOutcome> {
    const branch = resolveBookBranch(book);
    const token = resolveGitHubRemoteToken(book, settings());
    if (!isUsableGitHubToken(token)) throw new AutopilotSetupError("github-token");
    const meta = await getLocalRepository(book.owner, book.repo, branch, captureRepositoryOperationScope());
    if (!meta) throw new LocalWorkingCopyMissingError();
    const target = { bookId: workingCopyOwnerId(book), owner: book.owner, repo: book.repo, branch, accountIdentity: currentRepositoryScopeIdentity(), token };
    const status = await localStatus(meta.id);
    if (status.dirty > 0 || status.ahead > 0) {
      if (!request.push) return syncOutcome("local-changes");
      const published = await syncFullRepository(target);
      const { client } = await this.requireServer(request.signal);
      // Asking the server to pull what was published is best effort, except for a conflict with GitHub: the server cannot bring the two together, and the author is told.
      await this.publishToGithub(book, client).catch((error: unknown) => {
        if (isGithubConflict(error)) throw error;
      });
      return syncOutcome("published", { uploaded: published.committed ?? 0, downloaded: published.pulled ?? 0 });
    }
    const pulled = await pullRemoteChanges({ ...target, mode: "safe" });
    return syncOutcome(pulled.updated > 0 ? "synced" : "up-to-date", { downloaded: pulled.updated });
  }

  /** Keep one live connection to the personal server while it is configured. */
  ensureServerStream(): void {
    const saved = settings().personalServer;
    const connection = hasServer(saved) ? { ...saved } : null;
    const key = connection ? `${connection.url}#${connection.token}#${connection.fingerprint ?? ""}` : "";
    if (this.stream?.key === key) return;
    this.stream?.controller.abort();
    this.stream = null;
    const store = useAutopilotStore.getState();
    if (!connection) {
      store.setServer({ status: "disabled", info: null, message: null, books: [], updates: null, connection: null, githubConnection: undefined });
      return;
    }
    const stream: FollowedStream = { controller: new AbortController(), key, id: hashKey(key), connection, shared: false, leader: false, sawLeader: false, known: { status: "connecting", info: null, message: null, books: [], updates: null } };
    this.stream = stream;
    const followed = store.server.connection;
    const sameServer = followed?.url === connection.url && followed.token === connection.token;
    // What was learned from another address or token is not shown for this one.
    store.setServer({ connection, ...(sameServer ? {} : { info: null, message: null, books: [], updates: null, githubConnection: undefined }) });
    const address = validateServerAddress(connection.url);
    if (address.ok === false) {
      store.setServer({ status: "error", info: null, books: [], updates: null, githubConnection: undefined, message: describeAutopilotError(new ServerAddressError(address.reason)) });
      return;
    }
    this.startFollowing(stream);
  }

  /** Reconnect now (after a connection test or new credentials). */
  reconnectServer(): void {
    const stream = this.stream;
    // The connection belongs to the leader tab of the browser: a tab that only follows it asks that one to connect again.
    if (stream?.shared && !stream.leader) this.post({ kind: "server-reconnect", stream: stream.id });
    stream?.controller.abort();
    this.stream = null;
    this.ensureServerStream();
  }

  /**
   * One live connection for the whole browser: the server accepts only a few per token, and an author has many tabs.
   * The tabs queue for a Web Lock named after the connection; the tab that holds it follows the server and tells the
   * others what it hears (`server-*` messages), and when it closes the next tab takes over. Without Web Locks every tab connects by itself.
   */
  private startFollowing(stream: FollowedStream): void {
    const manager = this.locks();
    if (!manager?.request) {
      stream.leader = true;
      void this.followServer(stream);
      return;
    }
    stream.shared = true;
    useAutopilotStore.getState().setServer({ status: "connecting" });
    this.post({ kind: "server-state-request", stream: stream.id });
    const signal = stream.controller.signal;
    let led = false;
    void manager.request(`${STREAM_LOCK_PREFIX}${stream.id}`, { signal }, async () => {
      if (signal.aborted) return;
      led = true;
      stream.leader = true;
      try {
        await this.followServer(stream);
        // After a failure that retrying cannot mend the tab keeps the lock: the others would only meet the same failure.
        await untilAborted(signal);
      } finally {
        stream.leader = false;
      }
    }).catch(() => {
      // The browser refused the lock (a sandboxed page, for one): this tab follows the server by itself, as it always did.
      if (led || signal.aborted) return;
      stream.shared = false;
      stream.leader = true;
      void this.followServer(stream);
    });
  }

  /** Set what the connection shows, and tell the other tabs of this browser when this one holds it. */
  private publish(stream: FollowedStream, patch: Partial<SharedServerState>): void {
    useAutopilotStore.getState().setServer(patch);
    stream.known = { ...stream.known, ...patch };
    this.publishState(stream);
  }

  private publishState(stream: FollowedStream): void {
    if (!stream.shared || !stream.leader) return;
    this.post({ kind: "server-state", stream: stream.id, state: stream.known });
  }

  /** The views of the books the server hosts, as the connection left them. */
  private applyServerBooks(books: ServerBookSummary[]): void {
    for (const summary of books) {
      if (settings().books.some((book) => book.id === summary.bookId)) useAutopilotStore.getState().patchView(summary.bookId, { server: summary });
    }
  }

  /**
   * The connection came back after a gap. Whatever the server did meanwhile was not heard: the previews of steps that may
   * have ended are cleared, and each book the server hosts is downloaded once (together with the other requests for it).
   * The files of a book that the server changed while the connection was away (its `revision` is not the one last heard of)
   * are brought to this browser too, as after a step it heard: the end of that step was one of the messages that were missed. Only the tab that holds the connection
   * does it (a tab that is told of the reconnection by it passes no books).
   */
  private afterReconnect(stream: FollowedStream, heardBefore: ServerBookSummary[] = [], books: ServerBookSummary[] = []): void {
    // A download that was in flight when the connection died waits on that connection for its own timeout (a minute), and the downloads are kept in order, one at a time: the
    // one this reconnection asks for would wait behind it, and the page would show the state it had when the connection died. It is given up, and replaced.
    this.abandonServerDownloads();
    this.abandonBackgroundSyncs();
    const hosted = settings().books.filter((book) => autopilotHostOf(book) === "server").map((book) => book.id);
    const { live } = useAutopilotStore.getState();
    if (hosted.some((id) => live[id])) useAutopilotStore.setState({ live: { ...live, ...Object.fromEntries(hosted.map((id) => [id, null])) } });
    for (const id of hosted) this.downloads.schedule(id, { delay: 0, minInterval: 0 });
    const redo = new Set(this.syncsToRedo);
    this.syncsToRedo.clear();
    for (const id of hosted) {
      const was = heardBefore.find((summary) => summary.bookId === id);
      const now = books.find((summary) => summary.bookId === id);
      if (redo.has(id) || (was && now && was.revision !== now.revision)) this.debounce(`server-sync:${id}`, 1500, () => void this.syncInBackground(id));
    }
    if (stream.shared && stream.leader) this.post({ kind: "server-reconnected", stream: stream.id });
  }

  /** Give up the downloads of the state of the books of the server that are in flight: their requests were sent on connections that the network may have dropped. */
  private abandonServerDownloads(): void {
    const abandoned = [...this.serverDownloads.values()];
    this.serverDownloads.clear();
    for (const download of abandoned) download.abort();
  }

  /** Read the live stream until it closes, or until nothing arrived for too long (`silent`). */
  private async readStream(stream: FollowedStream, client: NarrariumServerClient): Promise<"closed" | "silent"> {
    const outer = stream.controller.signal;
    const inner = new AbortController();
    const abortInner = () => inner.abort();
    outer.addEventListener("abort", abortInner, { once: true });
    const watchdog = new StreamWatchdog(STREAM_IDLE_LIMIT_MS, abortInner, STREAM_OPEN_LIMIT_MS);
    try {
      await client.stream((message) => {
        watchdog.touch();
        this.onServerMessage(message);
      }, inner.signal);
      return watchdog.tripped ? "silent" : "closed";
    } catch (error) {
      if (watchdog.tripped && !outer.aborted) return "silent";
      throw error;
    } finally {
      watchdog.stop();
      outer.removeEventListener("abort", abortInner);
    }
  }

  /**
   * The finished tasks of the books that run on the personal server are copied to this device (it keeps the messages of every book, whoever ran it): once the server is
   * attached, to catch up with what ran while this browser was away, and when a run ends. Only the tab that follows the server does it. A copy that
   * fails is the next one's to finish; a book whose recording is off on this device is left alone; a server older than this release is asked nothing until it is
   * updated (`serverNeedsUpdate`), and the first connection after the update catches up.
   */
  private copyHostedCalls(api: NarrariumServerClient, info: Pick<ServerInfo, "serverVersion">, reason: "open" | "run-ended", only?: string): void {
    if (serverNeedsUpdate(info)) return;
    const hosted = settings().books.filter((book) => autopilotHostOf(book) === "server" && (only === undefined || book.id === only));
    for (const book of hosted) void copyServerCalls(book.id, api, reason).catch(() => undefined);
  }

  /** A run of a book on the server ended: its tasks are copied once the server has saved them. */
  private async copyCallsAfterRun(bookId: string): Promise<void> {
    try {
      const { client, info } = await this.connect({});
      this.copyHostedCalls(client, info, "run-ended", bookId);
    } catch {
      // The next time the server is attached it catches up.
    }
  }

  /** Makes ready the store of the AI call records and the copies of the books that have a place to copy to (the app opened with such a book). */
  ensureCallsHost(): void {
    void ensureCallsHost();
  }

  /**
   * Follow the server for as long as the stream is wanted: connect, read, and connect again when the connection ends, goes quiet, or the page comes back from
   * being away (`pageLife`: a phone that slept lost it without a word). The first pause after a failure is short and grows to half a minute; it ends at once when
   * the page comes back or the network does.
   */
  private async followServer(stream: FollowedStream): Promise<void> {
    const { connection } = stream;
    const signal = stream.controller.signal;
    let delay = RECONNECT_FIRST_MS;
    // A tab that took the connection over from another one starts as if it had been connected before: there was a gap.
    let connectedBefore = stream.sawLeader;
    let lost = false;
    let connectedAt: number | null = null;
    let stalls = 0;
    while (!signal.aborted) {
      this.publish(stream, { status: lost ? "reconnecting" : "connecting" });
      // What the attempt asks of the server is cancelled with the connection, and with an attempt that the page's coming back made stale: a request that was sent into a dead network waits for its own timeout.
      const attempt = new AbortController();
      const cancelAttempt = () => attempt.abort();
      signal.addEventListener("abort", cancelAttempt, { once: true });
      let returned = false;
      let stalled = false;
      const unwatch = onPageEvent((event) => {
        if (!isReturn(event)) return;
        returned = true;
        cancelAttempt();
      });
      const stallTimer = setTimeout(() => {
        stalled = true;
        cancelAttempt();
      }, Math.min(CONNECT_LIMIT_MS, CONNECT_FIRST_LIMIT_MS * (stalls + 1)));
      try {
        // The token is sent only to the server that proves the pinned identity.
        const { client, info } = await this.connect({ connection, fresh: true, signal: attempt.signal });
        const books = await client.listBooks();
        unwatch();
        clearTimeout(stallTimer);
        stalls = 0;
        if (signal.aborted) return;
        const heardBefore = useAutopilotStore.getState().server.books;
        this.publish(stream, { status: "online", info, message: null, books });
        void client.updates().then((updates) => {
          if (!signal.aborted) this.publish(stream, { updates });
        }).catch(() => undefined);
        this.applyServerBooks(books);
        this.copyHostedCalls(client, info, "open");
        if (connectedBefore) this.afterReconnect(stream, heardBefore, books);
        connectedBefore = true;
        lost = true;
        connectedAt = Date.now();
        delay = RECONNECT_FIRST_MS;
        const ended = await this.readStream(stream, client);
        if (signal.aborted) return;
        connectedAt = null;
        // The connection is lost: what is in flight on it waits for the client's timeout, and a sync that nobody asked for holds the book meanwhile.
        this.abandonBackgroundSyncs();
        this.publish(stream, { status: "reconnecting", message: null });
        // A connection that went quiet is opened again at once; one the server closed gets the usual short pause.
        if (ended === "silent") continue;
      } catch (error) {
        unwatch();
        if (signal.aborted) return;
        const fatal = (error instanceof ServerRequestError && error.status === 401) || error instanceof ServerIdentityError || error instanceof ServerAddressError;
        const steady = connectedAt !== null && Date.now() - connectedAt >= STEADY_CONNECTION_MS;
        if (connectedAt !== null) this.abandonBackgroundSyncs();
        connectedAt = null;
        // The page came back while the attempt waited on a network that was away: the attempt is made again now.
        if (returned) continue;
        // The attempt waited too long on a connection that may be dead: again at once, with more time, and the author is told only when it keeps happening.
        if (stalled) {
          stalls += 1;
          if (stalls < CONNECT_STALLS) continue;
          stalls = 0;
        }
        // A connection that had been alive and was reset (the system closed it when the page woke up): it is opened again at once, and the author is told it is being done.
        if (steady && !fatal) {
          this.publish(stream, { status: "reconnecting", message: null });
          continue;
        }
        this.publish(stream, { status: fatal ? "error" : "offline", message: describeAutopilotError(error) });
        if (fatal) return;
      } finally {
        unwatch();
        clearTimeout(stallTimer);
        signal.removeEventListener("abort", cancelAttempt);
        // The client of a connection that ended asks nothing more of the server.
        attempt.abort();
      }
      const paused = await pauseUntilReturn(delay, signal);
      delay = paused === "returned" ? RECONNECT_FIRST_MS : Math.min(RECONNECT_LONGEST_MS, delay * 2);
    }
  }

  /**
   * What the live stream of the personal server tells. A message the leader tab received is handled here and told to
   * the other tabs (`relayed`: it came from the leader tab, and what only one tab should do is left to the leader).
   */
  onServerMessage(message: ServerStreamMessage, relayed = false): void {
    if (!relayed && (message.event === "autopilot" || message.event === "book") && this.stream?.shared && this.stream.leader) {
      this.post({ kind: "server-message", stream: this.stream.id, message });
    }
    if (message.event === "autopilot") {
      const event = message.data;
      const known = settings().books.find((book) => book.id === event.bookId);
      useAutopilotStore.getState().ingest(event, known?.name ?? event.bookId);
      // What a run on the server learned about a model is kept here too: the model's flag is in the settings of this browser, which is where the author changes it.
      if (event.type === "model-learned") learnedFromEvent(event);
      if (event.type === "context-tier-learned") rememberLearnedContextTier(event);
      if (!known || autopilotHostOf(known) !== "server") return;
      this.refreshAfterEvent(event.bookId, event, 500);
      if (!relayed && ((event.type === "task-finished" && event.activity.status === "succeeded") || event.type === "run-ended")) {
        this.debounce(`server-sync:${event.bookId}`, 4000, () => void this.syncInBackground(event.bookId));
      }
      if (!relayed && event.type === "run-ended") this.debounce(`server-calls:${event.bookId}`, 1500, () => void this.copyCallsAfterRun(event.bookId));
    } else if (message.event === "book") {
      const summary = message.data;
      const server = useAutopilotStore.getState().server;
      const books = [...server.books.filter((entry) => entry.bookId !== summary.bookId), summary];
      useAutopilotStore.getState().setServer({ books });
      // A tab that asks later for the state of the connection is told about this book too.
      if (this.stream?.leader) this.stream.known = { ...this.stream.known, books };
      if (settings().books.some((book) => book.id === summary.bookId)) useAutopilotStore.getState().patchView(summary.bookId, { server: summary });
    }
  }

  // ─── Moving the autopilot to the other side ──────────────────────────────────────────────────────────────

  /**
   * Plan to move the autopilot of the book to the other side (this browser ↔ the personal server): after the step that runs, or now, and
   * with `returnAfterSteps`, for that many steps there and then back. The plan is an intention of this tab: it holds nothing of the book
   * while it waits, and it is lost when the tab closes (a run on the server goes on). It resolves once the plan is armed; a plan that cannot
   * be made (the book is already there, another operation holds it, a consent is missing, the server cannot take it) throws before anything is paused.
   * `saveSettings` keeps the author's settings when the book changes hands.
   */
  async armHandover(bookId: string, request: HandoverRequest, persistence: { saveSettings?: () => Promise<unknown> } = {}): Promise<void> {
    if (persistence.saveSettings) this.handoverSavers.set(bookId, persistence.saveSettings);
    await this.handovers.arm(bookId, request);
  }

  /** The move that failed on conflicts the author has settled is tried again, with what the author asked for the first time. */
  async retryHandover(bookId: string): Promise<void> {
    await this.handovers.retry(bookId);
  }

  /** What stopped a move or a job, for the notices and dialogs that settle it where it stopped. */
  problemOf(error: unknown): JobProblem {
    return jobProblemOf(error);
  }

  /** Take back a plan that still waits for the step to end, and the pause it asked for. `false` when it cannot be taken back. */
  cancelHandover(bookId: string): Promise<boolean> {
    return this.handovers.cancel(bookId);
  }

  /** Close the plan that ended (the author read how). */
  dismissHandover(bookId: string): void {
    this.handovers.dismiss(bookId);
  }

  /** What the plans need of the runtime: the same commands the author has, so they obey the same rules (one operation at a time, no secret sent by itself). */
  private handoverPorts(): HandoverPorts {
    return {
      hostOf: (bookId) => autopilotHostOf(findBook(bookId)),
      assertFree: (bookId) => {
        const active = this.operations.current(bookId);
        if (active) throw new AutopilotOperationBusyError("moveToServer", active.kind);
      },
      inspect: (bookId) => this.inspectRun(bookId),
      prepareMove: (bookId, to, options) => this.prepareHandoverMove(bookId, to, options.consent),
      pause: (bookId, mode) => this.pause(bookId, mode),
      waitUntilStopped: (bookId, signal, since, options) => this.waitUntilStopped(bookId, signal, since, options?.keepPaused),
      move: (bookId, to, consent) => this.moveForHandover(bookId, to, consent),
      start: (bookId, options) => (options?.limits ? this.start(bookId, { limits: options.limits }) : this.start(bookId)),
      publish: (bookId, plan) => useAutopilotStore.getState().patchView(bookId, { handover: plan }),
      describeError: (error) => describeAutopilotError(error),
      problemOf: (error) => jobProblemOf(error),
    };
  }

  /** A fresh look at the run of the book. A run that cannot be seen is never taken for stopped: the error says why. */
  private async inspectRun(bookId: string): Promise<RunInspection> {
    const snapshot = await this.refresh(bookId);
    const store = useAutopilotStore.getState();
    const view = store.views[bookId] ?? emptyView(bookId);
    if (!snapshot) throw new Error(view.error ?? i18n.t("autopilot.errors.action"));
    const summary = latestSummary(snapshot.state, store.summaries[bookId], snapshot.summary);
    const control = selectAutopilotControl({ snapshot, busyInAnotherTab: view.busyInAnotherTab, summary, lastSignal: lastSignalAt(bookId) }, Date.now());
    return { running: control.running, controllable: control.controllable, pausePending: summary?.pausePending ?? null };
  }

  /**
   * Check, before a run is paused for it, that the book can go to the other side. The server proves its identity, and holds what a run on it
   * needs: the AI configuration and, for a GitHub book, the token. A handover never sends a secret by
   * itself, so what the server lacks is for the author to give, in the flow of "Where it runs": that flow puts the consent in the plan (`consent`),
   * and what it covers is sent when the book moves. A consent that covers nothing the book can send (a GitHub book without a usable token) is refused here, not after the step.
   */
  private async prepareHandoverMove(bookId: string, to: HandoverSide, consent?: HandoverConsent): Promise<void> {
    const book = findBook(bookId);
    const { client, info } = await this.requireServer();
    if (to !== "server") return;
    // A server older than this release takes no run: refused before anything is paused.
    assertServerCurrent(info);
    if (consent?.sendAiConfiguration !== true && (await client.aiStatus()).configured !== true) throw new HandoverConsentError("ai");
    if (bookStorageMode(book) === "github") {
      const store = useAutopilotStore.getState();
      const known = store.server.books.find((entry) => entry.bookId === bookId) ?? store.views[bookId]?.server;
      if (consent?.githubAuth === "connection" || (consent?.sendGitHubToken !== true && known?.githubAuth === "connection")) {
        // The book signs in with the server's own GitHub connection (the author chose it, or the server already holds the book that way): it must be connected now, and no token is needed
        // there. The browser still needs a token of its own to publish the book before it moves.
        const status = await client.githubConnection();
        useAutopilotStore.getState().setServer({ githubConnection: status });
        if (status.state !== "connected") throw new HandoverConsentError("github-connection");
        if (!isUsableGitHubToken(resolveGitHubRemoteToken(book, settings()))) throw new AutopilotSetupError("github-token");
      } else if (consent?.sendGitHubToken === true) {
        if (!isUsableGitHubToken(resolveGitHubRemoteToken(book, settings()))) throw new AutopilotSetupError("github-token");
      } else if (!known?.hasGithubToken) throw new HandoverConsentError("github");
    }
  }

  /**
   * The files of the book, and its host: what "Move to my server" and "Bring back to this browser" do, with the consents the server already
   * holds, and with what the author consented to in the plan (`consent`). The run that has just ended in this tab lets go of the book's lock a moment after it is over, so a book that looks held by another
   * tab is looked at again for a little while before the plan gives up.
   */
  private async moveForHandover(bookId: string, to: HandoverSide, consent?: HandoverConsent): Promise<void> {
    const move = () => (to === "server" ? this.moveToServer(bookId, { sendAiConfiguration: consent?.sendAiConfiguration === true, sendGitHubToken: consent?.sendGitHubToken === true, ...(consent?.githubAuth === "connection" ? { githubAuth: "connection" as const } : {}) }) : this.moveToBrowser(bookId));
    for (let attempt = 0; ; attempt += 1) {
      try {
        await move();
        break;
      } catch (error) {
        const lockStillHeld = error instanceof AutopilotOperationBusyError && error.active === "otherTab";
        if (!lockStillHeld || attempt >= HANDOVER_LOCK_RETRIES) throw error;
        await new Promise<void>((resolve) => setTimeout(resolve, HANDOVER_LOCK_WAIT_MS * (attempt + 1)));
      }
    }
    await setAutopilotHost(bookId, to, this.handoverSavers.get(bookId));
  }

  /**
   * Resolves when the run of the book is no longer running, wherever it ran: when the live events say it ended, when the local session goes
   * idle, and, in case an event was lost, when a download of the book (every few seconds) says so. Rejects when `signal` aborts, or when the
   * book cannot be seen for several downloads in a row (a server that went away). `since` is when the plan began asking for the end of the run.
   */
  private waitUntilStopped(bookId: string, signal: AbortSignal, since: number, keepPaused?: PauseCommand): Promise<RunOutcome> {
    const pollMs = this.env.handover?.pollMs ?? HANDOVER_POLL_MS;
    return new Promise<RunOutcome>((resolve, reject) => {
      let over = false;
      let timer: ReturnType<typeof setTimeout> | undefined;
      let checking = false;
      let again = false;
      let unseen = 0;
      const finish = (settle: () => void) => {
        if (over) return;
        over = true;
        clearTimeout(timer);
        unsubscribe();
        signal.removeEventListener("abort", onAbort);
        settle();
      };
      const onAbort = () => finish(() => reject(new DOMException("The wait for the end of the run was abandoned.", "AbortError")));
      const check = async (): Promise<void> => {
        if (over) return;
        if (checking) {
          again = true;
          return;
        }
        checking = true;
        try {
          do {
            again = false;
            const snapshot = await this.refresh(bookId);
            if (over) return;
            const view = useAutopilotStore.getState().views[bookId] ?? emptyView(bookId);
            if (!snapshot) {
              unseen += 1;
              if (unseen >= HANDOVER_UNSEEN_LIMIT) return finish(() => reject(new Error(view.error ?? i18n.t("autopilot.serverOffline"))));
              continue;
            }
            unseen = 0;
            if (!snapshot.running && !view.busyInAnotherTab) {
              const end = lastRunEnd(bookId);
              const heard = end && end.at >= since ? end : undefined;
              // What the run announced as it ended is how it ended: a download of the book can have been read while it ended. The download tells
              // only when the end was not heard.
              return finish(() => resolve(heard
                ? { status: heard.status, message: heard.message, ...(heard.code ? { code: heard.code } : {}) }
                : { status: snapshot.state?.status ?? null, message: snapshot.state?.message ?? null }));
            }
            // The pause that was asked for is still the run's: when it is not (taken away, or a new run began), it is asked again, so that the book is not left running while the plan waits.
            if (keepPaused && snapshot.running && !view.busyInAnotherTab) {
              const known = useAutopilotStore.getState();
              const summary = latestSummary(snapshot.state, known.summaries[bookId], snapshot.summary);
              if (!summary?.pausePending) await this.pause(bookId, keepPaused).catch(() => undefined);
            }
          } while (again);
        } finally {
          checking = false;
        }
        schedule();
      };
      const schedule = () => {
        clearTimeout(timer);
        if (!over) timer = setTimeout(() => void check(), pollMs);
      };
      // The end of a run is told by the live events: the end itself, or a summary that no longer says it runs.
      const unsubscribe = useAutopilotStore.subscribe((state, previous) => {
        const last = state.feed[state.feed.length - 1];
        const ended = last && last !== previous.feed[previous.feed.length - 1] && last.event.bookId === bookId && last.event.type === "run-ended";
        const summary = state.summaries[bookId];
        if (ended || (summary !== previous.summaries[bookId] && summary?.status !== "running")) void check();
      });
      if (signal.aborted) return onAbort();
      signal.addEventListener("abort", onAbort, { once: true });
      void this.sessions.get(bookId)?.session.waitForIdle().then(() => check());
      void check();
    });
  }

  /** Runner described by a stored state that is not this tab (another device or the server). */
  remoteRunner(snapshot: AutopilotSnapshot | null): { label: string; host: "browser" | "server" } | null {
    const state = snapshot?.state;
    if (!state || snapshot?.running || runnerActivity(state) !== "active" || !state.runner) return null;
    return { label: state.runner.label, host: state.runner.host };
  }

  isRunningHere(bookId: string): boolean {
    return Boolean(this.sessions.get(bookId)?.session.running);
  }

  describeError(error: unknown): string {
    return describeAutopilotError(error);
  }

  view(bookId: string) {
    return useAutopilotStore.getState().views[bookId] ?? emptyView(bookId);
  }
}

export type AutopilotRuntime = BrowserAutopilotRuntime;

export const autopilotRuntime = new BrowserAutopilotRuntime();
