import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { lstat, mkdir, readdir, rm, rmdir } from "node:fs/promises";
import path from "node:path";
import {
  AiUnavailableError,
  AutopilotSession,
  createFetchAi,
  hasAiCandidates,
  redactSecrets,
  type AiPort,
  type AiCallStore,
  type AiRequest,
  type AiResponse,
  type AutopilotEvent,
  type AutopilotPublishMode,
  type AutopilotSessionConfig,
  type BookCommitResult,
  type BookFileChange,
  type GithubConflictsResponse,
  GITHUB_AUTH_MODES,
  GITHUB_CONNECTION_ERROR_CODES,
  PROJECT_FILE,
  layoutRefusal,
  RootedStorePathError,
  detectLayout,
  entityRoots,
  normalizeRoot,
  type EntityRoot,
  type GitHubAuthMode,
  type RegisterBookRequest,
  type ResolveGithubConflictsRequest,
  type ResolveGithubConflictsResponse,
  type ServerBookSummary,
  type ServerBookSync,
  type StartOptions,
} from "narrarium-engine";
import { assertAiApproved } from "./ai-approval.js";
import { assertBookId, assertBookToken, assertNewBookId, publicLabel, type DataDirectory, type StoredBook } from "./config.js";
import { HttpError } from "./errors.js";
import { renameReplacing } from "./files.js";
import { FileBookStore, KeyedMutex } from "./fs-store.js";
import { GitRepository, type GithubPolicy } from "./git.js";
import { GithubConflictError } from "./github-conflicts.js";
import type { GitHubTokenSource } from "./github-connection.js";
import { ResolutionJob } from "./resolution.js";
import { spendSettingsOf, type SpendLedger, type SpendScope, type SpendSettings } from "./spend.js";

export { HttpError };

/**
 * One working copy of one repository, shared by every book of it that this server hosts (several books under roots). A book stored on this server itself is alone in its checkout: its
 * directory is the book's, its turn-taking is the book's, nothing is shared. The books of one checkout take turns on one mutex, so that no commit, pull or push of one overlaps one of another.
 */
export interface ProjectCheckout {
  /** The id of the book that owns the directory (`BookEntry.projectId` of the site): `books/<key>/repo`. */
  readonly key: string;
  readonly directory: string;
  readonly storage: StoredBook["storage"];
  /** One writer at a time in the working tree and in git's index. */
  readonly mutex: KeyedMutex;
  /** git on the working copy as a whole (the books use views of it: `GitRepository.view`); `null` when git is not installed. */
  readonly git: GitRepository | null;
  /** The books that work in it. */
  readonly members: Set<string>;
}

/**
 * The layout of a working copy as the server needs it. A book stored on this server itself (`local`) is a folder of its own: its files are the book, there is no repository to be a project. A repository
 * (GitHub) is a project, with these entities; one without `project.md` is `legacy`: a book at its root was never migrated to a project, and the server does not host it.
 */
type ResolvedLayout = { kind: "folder" } | { kind: "project"; entities: EntityRoot[] } | { kind: "legacy"; refusal: string };

export interface BookRuntime {
  book: StoredBook;
  store: FileBookStore;
  git: GitRepository | null;
  /** The working copy the book shares with the other books of its repository. */
  checkout: ProjectCheckout;
  /** Set when the repository's layout is not the one the book was registered with (a migrated repository, a newer schema): nothing is written or run until the author registers the book again. */
  layoutError?: HttpError;
  session: AutopilotSession;
  /** «Resolve the proposals» (the Director decides the drafts that wait), in memory. */
  resolution: ResolutionJob;
  lastSync: ServerBookSync | null;
  error?: string;
  unsubscribe: () => void;
}

/** Books one server hosts at most: each has a runtime, a working copy and a stored token, and the files that list them are read whole. */
export const MAX_BOOKS = 200;

/**
 * Where a book is published to GitHub when its author has not chosen (`publishEvery`): after every step, as the server always did. The author
 * can choose `chapter` or `off` for a book, also while it runs. It is what the summaries of the autopilot say for every book of this server;
 * a book that is not on GitHub has nowhere to publish, whatever it says.
 */
export const DEFAULT_PUBLISH: AutopilotPublishMode = "step";

/** What a failed publish tells in `lastSync` and in the warning of the run: what git said, without a token, cut short. */
const PUBLISH_MESSAGE_CHARACTERS = 500;

/** How the autopilot sessions wait and beat (tests shorten it; a session keeps the engine's own defaults for what is not given). */
export type AutopilotTuning = Partial<Pick<AutopilotSessionConfig, "retryDelayMs" | "random" | "heartbeatMs" | "persistHeartbeatMs">>;

export interface BookRegistryOptions {
  gitAvailable: boolean;
  /** Fixed AI port (tests); otherwise the AI configuration saved on the server is used. */
  ai?: AiPort;
  /** What the server spends on AI: the owner's switch and caps are checked before every call, and every attempt is counted. */
  spend: SpendLedger;
  autopilot?: AutopilotTuning;
  /** @internal Test bundles may supply a subclass with deterministic author decisions. */
  autopilotSession?: typeof AutopilotSession;
  /** Override the GitHub clone URL (tests use a local bare repository). */
  githubRemoteUrl?: (owner: string, repo: string) => string;
  /** The server's own GitHub connection: what a book registered with `githubAuth: "connection"` gets its token from. Without it no book can use one. */
  connection?: GitHubTokenSource;
  onEvent: (event: AutopilotEvent) => void;
  onBookChanged: (bookId: string) => void;
  /**
   * The records of the AI calls (see `FileAiCallStore`): every autopilot session of a book is given it, so that each run records what its calls sent and what came back; a book that is removed
   * has its records go to the trash with it, and the store lets go of what it held in memory.
   */
  calls?: AiCallStore & { forget(bookId: string): Promise<void> };
  /** Whether the owner has recording switched on, asked when each run starts: a run that starts while it is off records nothing (default: on). */
  callsEnabled?: () => boolean;
  /** The secrets this server holds (the keys of its AI integrations, the GitHub tokens of its books), asked when each call starts and kept out of every record: synchronous and from memory, never from a file. */
  callsSecrets?: () => string[];
  /** The bytes of records a book keeps, which the runs prune to when a task ends (the engine's own default is the browser's, a tenth of a server's: a server says its own). */
  callsBudgetBytes?: number;
  log: (line: string) => void;
}

function sameStorage(left: StoredBook["storage"], right: StoredBook["storage"]): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

function validStorage(storage: unknown): StoredBook["storage"] {
  const value = storage as Partial<{ kind: string; owner: string; repo: string; branch: string }> | null;
  if (value?.kind === "local") return { kind: "local" };
  const segment = /^[A-Za-z0-9._-]{1,100}$/;
  const branch = /^(?!-)(?!.*\.\.)(?!\/)[A-Za-z0-9._/@+-]{1,200}$/;
  if (value?.kind === "github" && typeof value.owner === "string" && segment.test(value.owner) && typeof value.repo === "string" && segment.test(value.repo) && typeof value.branch === "string" && branch.test(value.branch)) {
    return { kind: "github", owner: value.owner, repo: value.repo, branch: value.branch };
  }
  throw new HttpError(400, "invalid_storage", "The book storage must be `local` or a GitHub owner, repository and branch.");
}

/** `githubAuth` is one of the ways a book proves itself to GitHub, and does not come with a token copy that it would not use. */
function assertGithubAuth(request: RegisterBookRequest): void {
  const mode: unknown = request.githubAuth;
  if (mode !== undefined && !(GITHUB_AUTH_MODES as readonly unknown[]).includes(mode)) throw new HttpError(400, "invalid_request", `\`githubAuth\` must be one of: ${GITHUB_AUTH_MODES.join(", ")}.`);
  if (mode === "connection" && typeof request.githubToken === "string" && request.githubToken.trim()) throw new HttpError(400, "invalid_request", "A book on the server's GitHub connection keeps no token: send `githubAuth: \"connection\"` or a `githubToken`, not both.");
}

/**
 * How a registration makes the book prove itself: what the request says, else (a request from a client that does not know `githubAuth`) a token sent with it means `token`, and one that sends none keeps
 * what the book has (a book on the connection stays on it when an old client changes its title); a new book that says nothing is a `token` book, as it always was.
 */
function githubAuthOf(request: RegisterBookRequest, existing: StoredBook | undefined): GitHubAuthMode {
  if (request.githubAuth) return request.githubAuth;
  if (typeof request.githubToken === "string" && request.githubToken.trim()) return "token";
  return existing?.githubAuth ?? "token";
}

/** Steps that each can be undone: when one fails, the ones that went through are undone, the last first, and the registration leaves no trace. */
class Transaction {
  private readonly undo: Array<() => Promise<void>> = [];

  onRollback(step: () => Promise<void>): void {
    this.undo.push(step);
  }

  async rollback(log: (line: string) => void): Promise<void> {
    for (const step of this.undo.reverse()) {
      await step().catch((error) => log(`A registration could not be undone completely: ${error instanceof Error ? error.message : String(error)}`));
    }
    this.undo.length = 0;
  }
}

/** The book that owns the working copy of a book's repository: its own id unless it shares one. */
const projectOf = (book: StoredBook): string => book.projectId ?? book.bookId;

/** `project.md` is a layout marker of the repository, not a file of a book: a book stored here refuses it, and the books of a repository are looked up in it. */
async function readLayout(directory: string, storage: StoredBook["storage"]): Promise<ResolvedLayout> {
  const file = path.join(directory, PROJECT_FILE);
  const present = await lstat(file).then(() => true, (error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT" || error.code === "ENOTDIR") return false;
    throw error;
  });
  if (!present) {
    if (storage.kind !== "github") return { kind: "folder" };
    const entries = (await readdir(directory).catch(() => [] as string[])).filter((name) => name !== ".git");
    return { kind: "legacy", refusal: layoutRefusal(detectLayout(() => null, new Set(entries))) };
  }
  const content = (await new FileBookStore(directory).read(PROJECT_FILE))?.content ?? null;
  const layout = detectLayout((name) => (name === PROJECT_FILE ? content : null), new Set([PROJECT_FILE]));
  if (layout.schema === "unsupported") {
    const why = layout.reason === "newer_schema"
      ? `project.md was written by a newer Narrarium (schema_version ${layout.schemaVersion ?? "?"}): update the server to host this repository.`
      : `project.md cannot be read (${layout.problems[0] ?? "it is not valid"}): fix it in the repository.`;
    throw new HttpError(422, "layout_unsupported", `This repository has a layout this server does not know: ${why}`);
  }
  return storage.kind === "github" ? { kind: "project", entities: entityRoots(layout) } : { kind: "folder" };
}

/**
 * Where a registered book lives in its repository: a project holds its books under roots, and the book is the one `bookUid` names (the manifest is the truth, `root` a cache of it), else the one at
 * `root`, else the only one. A project that has no entry for the book is `404 book_not_in_project`. A repository without `project.md` is `422 legacy_layout`. A book stored on this server has no root.
 */
function resolveBookRoot(layout: ResolvedLayout, wanted: { root: string; bookUid?: string }): { root: string; bookUid?: string } {
  if (layout.kind === "legacy") throw new HttpError(422, "legacy_layout", layout.refusal);
  if (layout.kind === "folder") {
    if (wanted.root) throw new HttpError(409, "project_required", `A book stored on this server has no project: it cannot be at \`${wanted.root}\`.`);
    return { root: "" };
  }
  const { entities } = layout;
  const found = (wanted.bookUid ? entities.find((entity) => entity.uid === wanted.bookUid) : undefined)
    ?? (!wanted.bookUid && wanted.root ? entities.find((entity) => entity.root === wanted.root) : undefined)
    ?? (!wanted.bookUid && !wanted.root && entities.filter((entity) => entity.kind === "book").length === 1 ? entities.find((entity) => entity.kind === "book") : undefined);
  if (found) return { root: found.root, ...(found.uid ? { bookUid: found.uid } : {}) };
  if (!wanted.bookUid && !wanted.root && entities.filter((entity) => entity.kind === "book").length > 1) {
    throw new HttpError(400, "book_root_required", "This repository holds several books: say which one with `root` or `bookUid`.");
  }
  throw new HttpError(404, "book_not_in_project", `project.md has no entry for ${wanted.bookUid ? `the book ${wanted.bookUid}` : wanted.root ? `the book at \`${wanted.root}\`` : "a book"}.`);
}

/** What a registration says of where the book lives, checked for its form: a safe root, a uid, and the id of the book that owns the working copy. */
function layoutRequest(bookId: string, request: RegisterBookRequest, existing: StoredBook | undefined): { projectId: string; root: string; bookUid?: string } {
  const { projectId, root, bookUid } = request;
  if (projectId !== undefined && typeof projectId !== "string") throw new HttpError(400, "invalid_request", "`projectId` must be a book id.");
  if (root !== undefined && typeof root !== "string") throw new HttpError(400, "invalid_request", "`root` must be a folder path of the repository.");
  if (bookUid !== undefined && (typeof bookUid !== "string" || !/^[A-Za-z0-9._:-]{1,80}$/.test(bookUid))) throw new HttpError(400, "invalid_request", "`bookUid` must be the uid of the book in its project.md.");
  // A book that moves to the server's own storage leaves its repository: what it had there (the root, the uid, the shared working copy) is not carried over.
  const leaving = request.storage?.kind === "local" && projectId === undefined && root === undefined;
  let normalized = "";
  try {
    normalized = leaving ? "" : root === undefined ? existing?.root ?? "" : normalizeRoot(root);
  } catch (error) {
    if (error instanceof RootedStorePathError) throw new HttpError(400, "invalid_root", "`root` must be a safe folder path of the repository, like `books/book_001`.");
    throw error;
  }
  const owner = projectId === undefined ? existing && !leaving ? projectOf(existing) : bookId : assertBookId(projectId);
  if (owner !== bookId && !existing) assertNewBookId(owner);
  return { projectId: owner, root: normalized, ...(bookUid !== undefined ? { bookUid } : root === undefined && !leaving && existing?.bookUid ? { bookUid: existing.bookUid } : {}) };
}

/** Books hosted by the server, each with its working copy and its autopilot session. */
export class BookRegistry {
  private readonly runtimes = new Map<string, BookRuntime>();
  /** Ids of new books being registered right now: they already take a place. */
  private readonly arriving = new Set<string>();
  /** `register` and `remove` of one book never overlap. */
  private readonly locks = new KeyedMutex();
  /** The registrations and removals of the books of one repository never overlap either: they put the working copy they share in place, or take it away. */
  private readonly projectLocks = new KeyedMutex();
  /** The working copies, by the id of the book that owns each: a book stored here is alone in its own. */
  private readonly checkouts = new Map<string, ProjectCheckout>();
  /** Set once an update is accepted: the server only finishes what it is doing and then restarts. */
  private maintenance = false;
  /** The fingerprint of the conflicts with GitHub that the list last gave for each book: what a resolution that sends none was chosen from. */
  private readonly listedConflicts = new Map<string, string>();

  constructor(private readonly data: DataDirectory, private readonly options: BookRegistryOptions) {}

  get inMaintenance(): boolean {
    return this.maintenance;
  }

  /** Refuse new work while an accepted update waits for the supervisor. */
  assertNotInMaintenance(): void {
    if (this.maintenance) throw new HttpError(503, "maintenance", "The server is about to restart for an update: try again in a minute.");
  }

  /**
   * Accept an update only when no autopilot runs; from then on every new command is refused until
   * the supervisor restarts the server. If `action` fails the server leaves maintenance.
   */
  async requestUpdate(action: () => Promise<void>): Promise<void> {
    this.assertNotInMaintenance();
    if (this.runningCount() > 0) throw new HttpError(409, "running", "Pause every autopilot on the server before updating it.");
    this.maintenance = true;
    try {
      await action();
    } catch (error) {
      this.maintenance = false;
      throw error;
    }
  }

  /** The supervisor reported that the accepted update did not happen: accept work again. */
  leaveMaintenance(): void {
    this.maintenance = false;
  }

  /** The owner's switch and caps, as the configuration says now. */
  private get spendSettings(): SpendSettings {
    return spendSettingsOf(this.data.config);
  }

  /**
   * Refuse a new run when the owner's switch is off or a cap of the day is reached: a run that would stop at its first call is not started (it
   * would only leave an error in the book). Throws the same `SpendLimitError` a call would, answered `429 spend_limit`.
   */
  assertSpendAllowed(): void {
    this.options.spend.assertAllowed(this.spendSettings);
  }

  /**
   * Start or resume the autopilot of a book, in the order that every start has: the AI must be configured, the server may not already run as many
   * autopilots as the owner allows, and the owner's switch and caps must allow a run. The route that starts a run, the tool of the MCP endpoint
   * that resumes one and the server's own resume after a restart (`afterRestart`) all come here, so that no way of starting a run skips one of them.
   */
  async startRun(runtime: BookRuntime, start: StartOptions & { force?: boolean; afterRestart?: boolean }): Promise<void> {
    this.assertLayoutOk(runtime);
    await this.assertStartAllowed();
    await runtime.session.start(start);
  }

  /** What every start asks of the server before the run (see `startRun`); it throws the refusal a start would answer. */
  async assertStartAllowed(): Promise<void> {
    if (!(await this.aiConfigured())) throw new HttpError(412, "ai_not_configured", "Send your AI router configuration to the server before starting the autopilot.");
    this.assertCanStart();
    // The owner's switch or a cap of the day would stop the run at its first call: it is not started (and leaves nothing in the book).
    this.assertSpendAllowed();
  }

  /**
   * What a commit from a client is: the files are committed (compare-and-swap, one writer at a time), and a GitHub book that no run publishes is
   * pulled and pushed at once (a run publishes by its own rules: see `publishEvery`). A sync that fails never fails the commit. The commit route
   * and the write tools of the MCP endpoint both come here, so that a change made through either reaches GitHub the same way.
   */
  async commitFiles(runtime: BookRuntime, changes: BookFileChange[], message: string): Promise<BookCommitResult> {
    this.assertLayoutOk(runtime);
    const result = await runtime.store.commit(changes, message);
    if (runtime.book.storage.kind === "github" && runtime.git && !runtime.session.running) await this.syncGitHub(runtime.book.bookId).catch(() => undefined);
    return result;
  }

  /** The books of a working copy that are at work now; a pull or a push of the copy is told which, so that the autopilot's own files of a book that runs here are never taken from GitHub. */
  private policyFor(runtime: BookRuntime, active = runtime.session.running): GithubPolicy {
    const roots = (): Map<string, boolean> => {
      const running = new Map<string, boolean>();
      for (const bookId of runtime.checkout.members) {
        const member = this.runtimes.get(bookId);
        if (member) running.set(member.book.root ?? "", (running.get(member.book.root ?? "") ?? false) || member.session.running);
      }
      return running;
    };
    return { runActive: active, runActiveIn: (root) => (root === (runtime.book.root ?? "") ? active : roots().get(root) ?? false) };
  }

  /** Whether any book that shares this book's working copy has a run going (a book stored here shares it with none). */
  private checkoutRunning(runtime: BookRuntime): boolean {
    return [...runtime.checkout.members].some((bookId) => this.runtimes.get(bookId)?.session.running);
  }

  /**
   * Whether the repository still has the layout the book was registered with, read from the working copy as it is now: a repository that was migrated to a project (or back), or whose `project.md`
   * is of a newer schema or lost its entry for the book, is not one the book can be written to. The book says so (`error`) until it is registered again; nothing is written to the repository root meanwhile.
   */
  async verifyLayout(runtime: BookRuntime): Promise<void> {
    try {
      const layout = await readLayout(runtime.checkout.directory, runtime.book.storage);
      const root = runtime.book.root ?? "";
      if (layout.kind === "legacy") throw new HttpError(422, "legacy_layout", layout.refusal);
      if (layout.kind === "project" && !root) throw new HttpError(409, "layout_changed", "The repository now has a project.md and the book is registered at the repository root: register it again with its root.");
      if (layout.kind === "project" && !layout.entities.some((entity) => entity.root === root)) throw new HttpError(404, "book_not_in_project", `project.md has no entry for the book at \`${root}\` any more.`);
      runtime.layoutError = undefined;
    } catch (error) {
      runtime.layoutError = error instanceof HttpError ? error : new HttpError(409, "layout_unreadable", error instanceof Error ? error.message : String(error));
    }
  }

  /** Refuse to write, or to run, in a repository whose layout is not the book's (see `verifyLayout`). */
  assertLayoutOk(runtime: BookRuntime): void {
    if (runtime.layoutError) throw runtime.layoutError;
  }

  /** Stop every autopilot at once (the owner switched AI spending off): each pauses, and the call in flight is abandoned. */
  stopAll(): void {
    for (const runtime of this.all()) runtime.session.pause("now");
  }

  /** The AI port of one book: the latest saved configuration is read on every call (the owner's switch and caps first). The MCP's writing tools use it too. */
  aiFor(bookId: string): AiPort {
    return { complete: (request) => this.complete(bookId, request) };
  }

  /**
   * One AI call, in this order: the owner's switch and caps (for every AI port); the configuration; the approval of every endpoint the call can
   * reach (an endpoint that is not approved is never called, and the run stops saying which one to approve); then the engine's AI client, whose
   * `onAttemptEnd` counts every attempt, the failed ones that used tokens included.
   */
  private async complete(bookId: string, request: AiRequest): Promise<AiResponse> {
    const { spend } = this.options;
    const runId = this.runtimes.get(bookId)?.session.running ? spend.activeRun(bookId) : undefined;
    const scope: SpendScope | undefined = runId ? { bookId, runId } : undefined;
    spend.assertAllowed(this.spendSettings, scope);
    if (this.options.ai) return this.options.ai.complete(request);
    const { config } = await this.data.aiConfig();
    if (!hasAiCandidates(config, request.capability)) throw new AiUnavailableError(request.capability);
    assertAiApproved(config, request.capability, this.data.config.allowedAiBases);
    // `githubModelsBaseUrl` is not given: the server calls https://models.github.ai itself (there is no CORS here, so no proxy is needed).
    return createFetchAi(config, { onAttemptEnd: (end) => spend.record(end, scope) }).complete(request);
  }

  async load(): Promise<void> {
    await this.data.purgeTrash().then(
      (removed) => {
        if (removed.length) this.options.log(`Deleted ${removed.length} book copies from the trash after the retention period.`);
      },
      (error) => this.options.log(`The trash could not be cleaned: ${error instanceof Error ? error.message : String(error)}`),
    );
    for (const book of await this.data.books()) {
      try {
        const runtime = this.instantiate(book);
        // A server that stopped in the middle of a change of the copy (a merge, a rebase, git's lock) finds it as it was before that change.
        if (runtime.git && existsSync(path.join(runtime.checkout.directory, ".git")) && await runtime.git.recover()) this.options.log(`Book ${book.bookId}: an interrupted git operation was undone.`);
        await this.verifyLayout(runtime);
        if (runtime.layoutError) this.options.log(`Book ${book.bookId}: ${runtime.layoutError.code}: ${runtime.layoutError.message}`);
      } catch (error) {
        this.options.log(`Book ${book.bookId} could not be loaded: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  }

  /** The git side of a working copy; `null` when git is not installed. Git runs in a private home inside the data folder. */
  private makeGit(directory: string, storage: StoredBook["storage"], token: () => string | undefined, roots?: () => readonly string[]): GitRepository | null {
    if (!this.options.gitAvailable) return null;
    const remote = storage.kind === "github"
      ? { owner: storage.owner, repo: storage.repo, branch: storage.branch, token, url: this.options.githubRemoteUrl?.(storage.owner, storage.repo) }
      : undefined;
    return new GitRepository(directory, remote, { home: this.data.file("private", "git-home"), ...(roots ? { roots } : {}) });
  }

  /**
   * The working copy of a book's repository: the one that exists (the books of one repository share it), else a new one. A book cannot join a copy that holds another repository, and a copy
   * that other books work in cannot be given another storage.
   */
  private checkoutOf(book: StoredBook): ProjectCheckout {
    const key = projectOf(book);
    const existing = this.checkouts.get(key);
    if (existing && sameStorage(existing.storage, book.storage)) {
      existing.members.add(book.bookId);
      return existing;
    }
    if (existing && [...existing.members].some((member) => member !== book.bookId)) {
      throw new HttpError(409, "project_storage_mismatch", "The books that share a working copy must be stored in the same repository and branch.");
    }
    const members = new Set<string>([book.bookId]);
    const roots = () => [...members].map((member) => this.runtimes.get(member)?.book.root ?? (member === book.bookId ? book.root ?? "" : "")).filter((root, index, all) => all.indexOf(root) === index);
    const checkout: ProjectCheckout = {
      key,
      directory: this.data.bookDirectory(key),
      storage: book.storage,
      mutex: new KeyedMutex(),
      git: this.makeGit(this.data.bookDirectory(key), book.storage, () => undefined, roots),
      members,
    };
    this.checkouts.set(key, checkout);
    return checkout;
  }

  /** A book leaves its working copy; the copy is forgotten when no book is left in it. */
  private leaveCheckout(runtime: BookRuntime): void {
    runtime.checkout.members.delete(runtime.book.bookId);
    if (!runtime.checkout.members.size && this.checkouts.get(runtime.checkout.key) === runtime.checkout) this.checkouts.delete(runtime.checkout.key);
  }

  private instantiate(book: StoredBook): BookRuntime {
    const previous = this.runtimes.get(book.bookId);
    if (previous) {
      previous.session.pause("now");
      previous.unsubscribe();
    }
    const checkout = this.checkoutOf(book);
    if (previous && previous.checkout !== checkout) this.leaveCheckout(previous);
    const root = book.root ?? "";
    const git = checkout.git?.view(root, () => this.tokenCache.get(book.bookId)) ?? null;
    const { calls, callsEnabled } = this.options;
    // The book's own folder of the working copy: every path the engine, the autopilot, the editorial files and the memory see is relative to it, as it is for a book at the root. The files of the other
    // books and of the project are out of its reach, and the stores of the books of one repository take turns on the repository's one mutex.
    const store = new FileBookStore(root ? path.join(checkout.directory, ...root.split("/")) : checkout.directory, {
      mutex: checkout.mutex,
      afterWrite: async (paths, message) => git && existsSync(path.join(checkout.directory, ".git")) ? git.commit(paths, message) : undefined,
    });
    const runtime: BookRuntime = {
      book,
      store,
      git,
      checkout,
      resolution: new ResolutionJob(),
      session: new (this.options.autopilotSession ?? AutopilotSession)({
        bookId: book.bookId,
        store,
        ai: this.aiFor(book.bookId),
        host: "server",
        hostLabel: publicLabel(this.data.config.label),
        hostId: this.data.config.serverId,
        defaultPublish: DEFAULT_PUBLISH,
        // The memory of the book is kept up to date after the events of a run: always on, it has no switch.
        bookMemory: true,
        ...this.options.autopilot,
        // The records of the AI calls of its runs. The engine asks for the store when a run starts, so the owner's switch holds for the next run (a run that is going on is stopped by the store itself,
        // which asks the switch at every write); the secrets come from memory, a server has no accounts, and the budget is the server's, not the browser's.
        get calls() {
          return calls && (callsEnabled?.() ?? true) ? calls : undefined;
        },
        callsSecrets: () => this.options.callsSecrets?.() ?? [],
        callsBudgetBytes: this.options.callsBudgetBytes,
        callsAccountScope: null,
        // Git's own work on the working copy (a pull may rewrite files) takes its turn among the commits and the syncs of the book. The engine decides
        // when to publish (`publishEvery`, read at the end of every step and chapter): `afterCommit` is called after a step when the book is published
        // after every step, `afterChapter` when a chapter is closed and the book is published by chapter or by step, `afterRun` when a run ends that saved the proposals of an editorial
        // run not published yet, and none of them when it is not published.
        hooks: book.storage.kind === "github" && git ? {
          beforeStep: async () => {
            await this.refreshToken(book.bookId);
            try {
              // The run is active: the autopilot's own files are its own, whatever GitHub holds.
              const result = await store.exclusive(() => git.pull(this.policyFor(runtime, true)));
              if (result.changed) {
                // GitHub may have moved the book (a migrated repository): the run stops rather than write where the book no longer is.
                await this.verifyLayout(runtime);
                this.assertLayoutOk(runtime);
                this.options.onBookChanged(book.bookId);
              }
            } catch (error) {
              // A conflict stops the run (the author chooses); the book says it too, with how many files, until it is resolved.
              if (error instanceof GithubConflictError) {
                runtime.lastSync = { at: new Date().toISOString(), ok: false, message: error.message, conflicts: error.total };
                this.options.onBookChanged(book.bookId);
              }
              throw error;
            }
          },
          afterCommit: () => this.publish(runtime, git),
          afterChapter: () => this.publish(runtime, git),
          // The end of a run that saved editorial work (the proposals of a review close no chapter): published when the book is published by chapter (by step it was, after each step).
          afterRun: () => this.publish(runtime, git),
        } : undefined,
      }),
      lastSync: null,
      unsubscribe: () => undefined,
    };
    runtime.unsubscribe = runtime.session.subscribe((event) => {
      // A run of the book has its own count of what it spends: it starts when the run does.
      if (event.type === "run-started") this.options.spend.beginRun(book.bookId, event.runId);
      else if (event.type === "run-ended") this.options.spend.endRun(book.bookId, event.runId);
      this.options.onEvent(event);
      if (event.type === "task-finished" || event.type === "run-ended" || event.type === "state") this.options.onBookChanged(book.bookId);
    });
    this.runtimes.set(book.bookId, runtime);
    return runtime;
  }

  private readonly tokenCache = new Map<string, string | undefined>();

  /**
   * The token the next git operation of a book uses, asked before each one: a book on the server's own GitHub connection gets the connection's current access token (renewed first when it ends
   * soon, so that a run that lasts days never meets an ended one); any other book, the copy that was sent for it.
   */
  private async refreshToken(bookId: string): Promise<void> {
    if (this.runtimes.get(bookId)?.book.githubAuth === "connection") {
      this.tokenCache.delete(bookId);
      this.tokenCache.set(bookId, await this.connectionToken());
      return;
    }
    this.tokenCache.set(bookId, await this.data.bookToken(bookId));
  }

  /** The connection's access token, or the refusal that says why a book cannot use it (`412 github_connection_required`, `502 github_connection_unavailable`). */
  private async connectionToken(): Promise<string> {
    if (!this.options.connection) throw new HttpError(412, GITHUB_CONNECTION_ERROR_CODES.required, "This server has no GitHub connection to use: connect it first.");
    return this.options.connection.accessToken();
  }

  /**
   * Push a GitHub book, one at a time with its commits and syncs, and record how it went: `lastSync` says it whether it worked or not. A failure is
   * thrown again, with what a token could be in it removed, so that the run reports it as a warning and goes on (a publish never stops a run).
   */
  private async publish(runtime: BookRuntime, git: GitRepository): Promise<void> {
    const { bookId } = runtime.book;
    try {
      await this.refreshToken(bookId);
      await runtime.store.exclusive(() => git.push(this.policyFor(runtime)));
      runtime.lastSync = { at: new Date().toISOString(), ok: true, message: "Pushed to GitHub.", head: await git.head() };
    } catch (error) {
      const message = redactSecrets(error instanceof Error ? error.message : String(error), [this.tokenCache.get(bookId) ?? ""]).slice(0, PUBLISH_MESSAGE_CHARACTERS);
      runtime.lastSync = { at: new Date().toISOString(), ok: false, message, ...(error instanceof GithubConflictError ? { conflicts: error.total } : {}) };
      throw new Error(message);
    } finally {
      this.options.onBookChanged(bookId);
    }
  }

  get(bookId: string): BookRuntime {
    const runtime = this.runtimes.get(assertBookId(bookId));
    if (!runtime) throw new HttpError(404, "book_not_found", "This book is not registered on the server.");
    return runtime;
  }

  has(bookId: string): boolean {
    return this.runtimes.has(bookId);
  }

  all(): BookRuntime[] {
    return [...this.runtimes.values()];
  }

  runningCount(): number {
    return this.all().filter((runtime) => runtime.session.running).length;
  }

  assertCanStart(): void {
    this.assertNotInMaintenance();
    const max = this.data.config.maxConcurrentRuns;
    if (this.runningCount() >= max) {
      throw new HttpError(429, "too_many_runs", `The server already runs ${max} autopilots: pause one before starting another.`);
    }
  }

  async register(bookId: string, request: RegisterBookRequest): Promise<ServerBookSummary> {
    assertBookId(bookId);
    this.assertNotInMaintenance();
    assertBookToken(request.githubToken);
    assertGithubAuth(request);
    const wish = layoutRequest(bookId, request, this.runtimes.get(bookId)?.book);
    // A new book needs a free place; one that is already hosted (or being registered right now) never does.
    const isNew = !this.runtimes.has(bookId) && !this.arriving.has(bookId);
    if (isNew) {
      assertNewBookId(bookId);
      if (this.runtimes.size + this.arriving.size >= MAX_BOOKS) throw new HttpError(409, "too_many_books", `This server hosts at most ${MAX_BOOKS} books: remove one before adding another.`);
      this.arriving.add(bookId);
    }
    try {
      return await this.locks.run(bookId, () => this.projectLocks.run(wish.projectId, () => this.registerExclusive(bookId, request, wish)));
    } finally {
      if (isNew) this.arriving.delete(bookId);
    }
  }

  private async registerExclusive(bookId: string, request: RegisterBookRequest, wish: { projectId: string; root: string; bookUid?: string }): Promise<ServerBookSummary> {
    this.assertNotInMaintenance();
    const title = typeof request.title === "string" && request.title.trim() ? request.title.trim().slice(0, 300) : bookId;
    const storage = validStorage(request.storage);
    const existing = this.runtimes.get(bookId);
    const unchanged = existing !== undefined && sameStorage(existing.book.storage, storage);
    if (existing && projectOf(existing.book) !== wish.projectId) throw new HttpError(409, "project_change", "A hosted book keeps the working copy it was registered with: remove the book from the server and register it again to move it to another project.");
    const mates = [...this.runtimes.values()].filter((other) => projectOf(other.book) === wish.projectId && other.book.bookId !== bookId);
    if (mates.some((other) => !sameStorage(other.book.storage, storage))) throw new HttpError(409, "project_storage_mismatch", "The books that share a working copy must be stored in the same repository and branch.");
    if (existing && !unchanged && mates.length) throw new HttpError(409, "project_shared", "Other books of this repository work in the same working copy: remove them from the server before changing where this one is stored.");
    if (existing?.session.running && !unchanged) throw new HttpError(409, "busy", "Pause the autopilot before changing where the book is stored.");
    if (request.githubAuth === "connection" && storage.kind !== "github") throw new HttpError(400, "invalid_request", "`githubAuth: \"connection\"` is for a book stored on GitHub: a local book has nothing to sign in to.");
    // A book that moves off GitHub leaves the connection behind, whatever it used there.
    const mode = storage.kind === "github" ? githubAuthOf(request, existing?.book) : "token";
    // A book on the server's own connection keeps no token: a copy it held before is dropped with this registration, and one sent with it is refused.
    const registration: RegisterBookRequest = mode === "connection" ? { ...request, githubToken: null } : request;
    let token: string | undefined;
    if (mode === "connection" && storage.kind === "github") {
      if (!this.options.gitAvailable) throw new HttpError(412, "git_unavailable", "Install git on the server to host GitHub books.");
      token = await this.connectionToken();
    } else {
      token = request.githubToken === undefined ? await this.data.bookToken(bookId) : request.githubToken?.trim() || undefined;
      if (storage.kind === "github") {
        if (!this.options.gitAvailable) throw new HttpError(412, "git_unavailable", "Install git on the server to host GitHub books.");
        if (!token) throw new HttpError(412, "github_token_required", "Send the book's GitHub token (with your consent) so the server can clone and push it.");
      }
    }
    const now = new Date().toISOString();
    const book: StoredBook = { bookId, title, storage, ...(mode === "connection" ? { githubAuth: "connection" as const } : {}), ...(wish.projectId !== bookId ? { projectId: wish.projectId } : {}), createdAt: existing?.book.createdAt ?? now, updatedAt: now };
    if (existing && !unchanged) return this.move(existing, book, registration, token, wish);
    return existing ? this.update(existing, book, registration, wish) : this.create(book, registration, token, wish);
  }

  /** Bring a working copy that other books work in up to date with GitHub, on its own turn, with a token that is not yet any book's. */
  private async pullCheckout(key: string, storage: StoredBook["storage"], token: string | undefined): Promise<void> {
    const git = this.makeGit(this.data.bookDirectory(key), storage, () => token);
    if (!git) return;
    const turn = this.checkouts.get(key)?.mutex;
    const pull = () => git.pull();
    await (turn ? turn.run("write", pull) : pull());
  }

  /**
   * Put the book where the repository says it lives (see `resolveBookRoot`), in the working copy at `directory` (the one the book works in, or the one that is about to be put in place): the
   * book as it is stored, with its root and uid when it is not at the repository root. Two books never live at the same place.
   */
  private async place(book: StoredBook, directory: string, wish: { root: string; bookUid?: string }, refresh?: () => Promise<void>): Promise<StoredBook> {
    let layout = await readLayout(directory, book.storage);
    // A book that the project of the working copy does not list yet may be one that GitHub lists: the copy is brought up to date once, and the book looked for again.
    // A copy that has no project.md is one that GitHub may have migrated since (a book registered at the root of its repository, before the repository became a project): it is healed here or refused.
    if (refresh && (layout.kind === "legacy" || (layout.kind === "project" && !layout.entities.some((entity) => (wish.bookUid ? entity.uid === wish.bookUid : entity.root === wish.root))))) {
      await refresh().catch(() => undefined);
      layout = await readLayout(directory, book.storage);
    }
    const where = resolveBookRoot(layout, wish);
    const taken = [...this.runtimes.values()].find((other) => other.book.bookId !== book.bookId && projectOf(other.book) === projectOf(book) && (other.book.root ?? "") === where.root);
    if (taken) throw new HttpError(409, "root_in_use", `Another book of this server (${taken.book.bookId}) already lives at ${where.root ? `\`${where.root}\`` : "the root"} of this repository.`);
    const { root: _root, bookUid: _uid, ...rest } = book;
    return { ...rest, ...(where.root ? { root: where.root } : {}), ...(where.bookUid ? { bookUid: where.bookUid } : {}) };
  }

  /**
   * Store a registration: the token (when one was sent) and the entry in the list of books. If the second fails the first is put
   * back (through `transaction`), so a registration that did not happen leaves neither a token nor an entry.
   */
  private async persist(book: StoredBook, request: RegisterBookRequest, transaction: Transaction): Promise<void> {
    const { bookId } = book;
    if (request.githubToken !== undefined) {
      // A stored token that cannot be read (a damaged entry) must not stop a new one from replacing it.
      const previous = await this.data.bookToken(bookId).catch(() => undefined);
      await this.data.setBookToken(bookId, request.githubToken);
      transaction.onRollback(() => this.data.setBookToken(bookId, previous ?? null));
    }
    const previousEntry = (await this.data.books()).find((entry) => entry.bookId === bookId);
    await this.data.saveBook(book);
    transaction.onRollback(() => (previousEntry ? this.data.saveBook(previousEntry) : this.data.forgetBook(bookId)));
  }

  /** A book that is hosted already, with the storage it had: its token and entry are updated together, its runtime (and a run in progress) kept. */
  private async update(existing: BookRuntime, registered: StoredBook, request: RegisterBookRequest, wish: { root: string; bookUid?: string }): Promise<ServerBookSummary> {
    const book = await this.place(registered, existing.checkout.directory, wish, registered.storage.kind === "github" ? async () => {
      await this.refreshToken(registered.bookId);
      await existing.store.exclusive(async () => {
        await existing.git?.pull(this.policyFor(existing));
      });
    } : undefined);
    const { bookId } = book;
    // A book that the repository now keeps somewhere else (a migrated repository) is put there, with its runtime made again: only when no run holds its folder.
    const moved = (book.root ?? "") !== (existing.book.root ?? "");
    if (moved && existing.session.running) throw new HttpError(409, "busy", "Pause the autopilot before the book moves to another place of its repository.");
    const transaction = new Transaction();
    try {
      await this.persist(book, request, transaction);
    } catch (error) {
      await transaction.rollback(this.options.log);
      throw error;
    }
    // The same book again keeps its runtime: its session, its listeners and a run in progress.
    let runtime = existing;
    if (moved) {
      runtime = this.instantiate(book);
      runtime.lastSync = existing.lastSync;
    }
    runtime.book = book;
    try {
      if (book.storage.kind === "github") await this.refreshToken(bookId);
      // A running book is never cloned or synced from here: the run owns its folder (and so does a run of another book of the same working copy).
      if (!this.checkoutRunning(runtime)) {
        await this.prepareRepository(runtime);
        // The pull may have brought in a migration of the repository: the book is looked for again where the project now keeps it (a registration that names no root must not need a second one).
        const placed = await this.place(runtime.book, runtime.checkout.directory, wish);
        if ((placed.root ?? "") !== (runtime.book.root ?? "")) {
          await this.persist(placed, { ...request, githubToken: undefined }, new Transaction());
          const lastSync = runtime.lastSync;
          runtime = this.instantiate(placed);
          runtime.lastSync = lastSync;
        }
      }
      await this.verifyLayout(runtime);
      runtime.error = undefined;
    } catch (error) {
      runtime.error = error instanceof Error ? error.message : String(error);
      if (error instanceof HttpError && error.code === "legacy_layout") throw error;
      throw new HttpError(502, "repository_unavailable", runtime.error);
    } finally {
      this.options.onBookChanged(bookId);
    }
    return this.summary(runtime);
  }

  /**
   * A new book is registered completely or not at all. The clone (the step that fails for reasons outside the server) comes first, in
   * a folder of its own; then the token and the entry are stored, the clone is put in place and the runtime is made. If any of it
   * fails the registration is undone: no token, no entry, no runtime, and no folder that this call made.
   */
  private async create(registered: StoredBook, request: RegisterBookRequest, token: string | undefined, wish: { root: string; bookUid?: string }): Promise<ServerBookSummary> {
    const { bookId, storage } = registered;
    let book = registered;
    const key = projectOf(registered);
    const directory = this.data.bookDirectory(key);
    const parent = path.dirname(directory);
    const folderExisted = existsSync(directory);
    const parentExisted = existsSync(parent);
    const transaction = new Transaction();
    let staged: { directory: string; head: string | undefined } | undefined;
    let runtime: BookRuntime | undefined;
    try {
      // A working copy that is already there (put there by its owner, or left by a crash) is used as it is; otherwise a GitHub book is cloned.
      if (storage.kind === "github" && this.options.gitAvailable && !existsSync(path.join(directory, ".git"))) {
        try {
          staged = await this.stage(key, storage, () => token);
        } catch (error) {
          throw new HttpError(502, "repository_unavailable", error instanceof Error ? error.message : String(error));
        }
      }
      // Where the book lives is read from the copy it will work in, before anything is stored: a repository that has no entry for it, or a layout this server does not know, leaves no trace.
      const joining = !staged && storage.kind === "github" && this.options.gitAvailable && existsSync(path.join(directory, ".git"));
      book = await this.place(registered, staged?.directory ?? directory, wish, joining ? () => this.pullCheckout(key, storage, token) : undefined);
      await this.persist(book, request, transaction);
      if (staged) {
        const trashed = await this.swapIn(key, staged.directory);
        transaction.onRollback(async () => {
          await rm(directory, { recursive: true, force: true });
          if (trashed) await renameReplacing(trashed, directory);
        });
      }
      runtime = this.instantiate(book);
      const made = runtime;
      transaction.onRollback(async () => {
        made.unsubscribe();
        this.runtimes.delete(bookId);
        this.leaveCheckout(made);
        this.tokenCache.delete(bookId);
      });
      if (storage.kind === "github") await this.refreshToken(bookId);
      if (staged) runtime.lastSync = { at: new Date().toISOString(), ok: true, message: "Cloned from GitHub.", head: staged.head };
      else {
        try {
          await this.prepareRepository(runtime);
        } catch (error) {
          throw new HttpError(502, "repository_unavailable", error instanceof Error ? error.message : String(error));
        }
      }
      runtime.error = undefined;
    } catch (error) {
      await transaction.rollback(this.options.log);
      if (staged) await rm(staged.directory, { recursive: true, force: true }).catch(() => undefined);
      if (!folderExisted) await rm(directory, { recursive: true, force: true }).catch(() => undefined);
      if (!parentExisted) await rmdir(parent).catch(() => undefined);
      throw error;
    }
    this.options.onBookChanged(bookId);
    return this.summary(runtime);
  }

  /** Make sure the working copy exists and, for a GitHub book, is up to date. */
  private async prepareRepository(runtime: BookRuntime): Promise<void> {
    const { book, git } = runtime;
    const directory = runtime.checkout.directory;
    if (book.storage.kind === "github" && git) {
      if (existsSync(path.join(directory, ".git"))) {
        // A copy that conflicts with GitHub is still a book: `lastSync` says it, and the author resolves it.
        await this.syncGitHub(book.bookId).catch((error) => {
          if (!(error instanceof HttpError && error.code === "github_conflict")) throw error;
        });
        return;
      }
      const staged = await this.stage(runtime.checkout.key, book.storage, () => this.tokenCache.get(book.bookId));
      await runtime.store.exclusive(() => this.swapIn(runtime.checkout.key, staged.directory));
      runtime.lastSync = { at: new Date().toISOString(), ok: true, message: "Cloned from GitHub.", head: staged.head };
    } else {
      await mkdir(directory, { recursive: true });
      if (git && !existsSync(path.join(directory, ".git"))) await git.init();
    }
  }

  /**
   * Build a working copy next to the final one (a clone, or an empty repository), so the copy in place
   * stays untouched until the new one is complete.
   */
  private async stage(projectId: string, storage: StoredBook["storage"], token: () => string | undefined): Promise<{ directory: string; head: string | undefined }> {
    const final = this.data.bookDirectory(projectId);
    const parent = path.dirname(final);
    await mkdir(parent, { recursive: true, mode: 0o700 });
    for (const entry of await readdir(parent)) if (entry.startsWith("repo.new-")) await rm(path.join(parent, entry), { recursive: true, force: true });
    const directory = `${final}.new-${randomUUID().slice(0, 8)}`;
    try {
      const git = this.makeGit(directory, storage, token);
      if (storage.kind === "github") {
        await git?.clone();
      } else {
        await mkdir(directory, { recursive: true });
        await git?.init();
      }
      return { directory, head: await git?.head() };
    } catch (error) {
      await rm(directory, { recursive: true, force: true }).catch(() => undefined);
      throw error;
    }
  }

  /** Put a staged working copy in place; the copy it replaces goes to the trash, never to waste (and its place in the trash is returned). */
  private async swapIn(projectId: string, staged: string): Promise<string | undefined> {
    const directory = this.data.bookDirectory(projectId);
    const trashed = await this.data.moveToTrash(projectId);
    try {
      await renameReplacing(staged, directory);
    } catch (error) {
      if (trashed) await renameReplacing(trashed, directory).catch(() => undefined);
      await rm(staged, { recursive: true, force: true }).catch(() => undefined);
      throw error;
    }
    return trashed;
  }

  /**
   * Change where a book is stored: the new copy is built first, the token and the entry are stored, and only then is the new copy put in
   * place. A failure at any step leaves the old copy, the old registration and the old token as they were.
   */
  private async move(existing: BookRuntime, registered: StoredBook, request: RegisterBookRequest, token: string | undefined, wish: { root: string; bookUid?: string }): Promise<ServerBookSummary> {
    const { bookId } = registered;
    const key = projectOf(registered);
    let staged: { directory: string; head: string | undefined };
    try {
      staged = await this.stage(key, registered.storage, () => token);
    } catch (error) {
      throw new HttpError(502, "repository_unavailable", error instanceof Error ? error.message : String(error));
    }
    let book = registered;
    try {
      if (existing.session.running) throw new HttpError(409, "busy", "Pause the autopilot before changing where the book is stored.");
      // The new copy is read before the old one is touched: a repository that has no entry for the book, or a layout this server does not know, changes nothing.
      book = await this.place(registered, staged.directory, wish);
    } catch (error) {
      await rm(staged.directory, { recursive: true, force: true }).catch(() => undefined);
      throw error;
    }
    const directory = this.data.bookDirectory(key);
    const transaction = new Transaction();
    try {
      await this.persist(book, request, transaction);
      // No commit of the old copy is in flight while it moves to the trash.
      const trashed = await existing.store.exclusive(() => this.swapIn(key, staged.directory));
      transaction.onRollback(async () => {
        await rm(directory, { recursive: true, force: true });
        if (trashed) await renameReplacing(trashed, directory);
      });
    } catch (error) {
      await transaction.rollback(this.options.log);
      await rm(staged.directory, { recursive: true, force: true }).catch(() => undefined);
      throw error;
    }
    const runtime = this.instantiate(book);
    if (book.storage.kind === "github") await this.refreshToken(bookId);
    runtime.lastSync = book.storage.kind === "github" ? { at: new Date().toISOString(), ok: true, message: "Cloned from GitHub.", head: staged.head } : null;
    this.options.onBookChanged(bookId);
    return this.summary(runtime);
  }

  async remove(bookId: string): Promise<void> {
    assertBookId(bookId);
    return this.locks.run(bookId, () => this.projectLocks.run(projectOf(this.get(bookId).book), async () => {
      const runtime = this.get(bookId);
      if (runtime.session.running) throw new HttpError(409, "busy", "Pause the autopilot before removing the book from the server.");
      // The working copy of a repository that other books work in stays: only this book's own things go. The last book takes the copy to the trash with it.
      const shared = [...runtime.checkout.members].some((member) => member !== bookId);
      // No commit or sync of the book is in the middle of its folder while that folder goes to the trash.
      await runtime.store.exclusive(() => this.data.removeBook(bookId, { projectId: runtime.checkout.key, keepCheckout: shared }));
      await this.options.calls?.forget(bookId).catch((error) => this.options.log(`The AI call records of ${bookId} could not be let go: ${error instanceof Error ? error.message : String(error)}`));
      runtime.unsubscribe();
      this.runtimes.delete(bookId);
      this.leaveCheckout(runtime);
      this.tokenCache.delete(bookId);
      this.options.spend.forgetBook(bookId);
    }));
  }

  async syncGitHub(bookId: string): Promise<ServerBookSummary> {
    const runtime = this.get(bookId);
    const { git } = runtime;
    if (runtime.book.storage.kind !== "github" || !git) throw new HttpError(400, "not_github", "This book is not linked to GitHub.");
    await this.refreshToken(bookId);
    try {
      // One at a time per book, and never during a commit: a pull rewrites files, two pulls fight over git's index lock.
      await runtime.store.exclusive(async () => {
        const policy = this.policyFor(runtime);
        const pulled = await git.pull(policy);
        await git.push(policy);
        runtime.lastSync = { at: new Date().toISOString(), ok: true, message: pulled.changed ? "Pulled and pushed." : "Up to date.", head: await git.head() };
      });
    } catch (error) {
      if (error instanceof GithubConflictError) {
        runtime.lastSync = { at: new Date().toISOString(), ok: false, message: error.message, conflicts: error.total };
        throw new HttpError(409, "github_conflict", error.message, {}, { conflicts: error.total });
      }
      runtime.lastSync = { at: new Date().toISOString(), ok: false, message: error instanceof Error ? error.message : String(error) };
      throw new HttpError(409, "sync_failed", runtime.lastSync.message);
    } finally {
      // What GitHub brought in may have changed the layout of the repository: the book says so at once.
      await this.verifyLayout(runtime);
      this.options.onBookChanged(bookId);
    }
    return this.summary(runtime);
  }

  /** The working copy of a book on GitHub: `409 no_remote` for any other. */
  private githubOf(runtime: BookRuntime): GitRepository {
    if (runtime.book.storage.kind !== "github" || !runtime.git) throw new HttpError(409, "no_remote", "This book is not on GitHub: it has no conflicts with GitHub to resolve.");
    return runtime.git;
  }

  /** A failure of git that is not a refusal of the request: what it said, without the token, as a `502`. */
  private gitFailure(bookId: string, error: unknown): unknown {
    if (error instanceof HttpError) return error;
    const message = redactSecrets(error instanceof Error ? error.message : String(error), [this.tokenCache.get(bookId) ?? ""]).slice(0, PUBLISH_MESSAGE_CHARACTERS);
    return new HttpError(502, "git_failed", message);
  }

  /**
   * The conflicts of a GitHub book with GitHub, a page at a time (`GET …/github-conflicts`): GitHub is fetched, and the two are compared by a merge that
   * writes nothing, one operation of the book at a time. The list it gives is the one a resolution without a fingerprint is checked against.
   */
  async githubConflicts(bookId: string, page: { offset: number; limit: number }): Promise<GithubConflictsResponse> {
    const runtime = this.get(bookId);
    const git = this.githubOf(runtime);
    await this.refreshToken(bookId);
    try {
      const listing = await runtime.store.exclusive(() => git.githubConflicts(page, this.policyFor(runtime)));
      this.listedConflicts.set(bookId, listing.fingerprint);
      return listing;
    } catch (error) {
      throw this.gitFailure(bookId, error);
    }
  }

  /**
   * Resolve them (`POST …/github-conflicts/resolve`): one merge commit with the version the author chose of every file, pushed when the book is
   * published (`publishEvery` other than `off`), with the run stopped (`409 busy` otherwise: the run's files must not change under it). The run is
   * not started again: the author resumes it. `lastSync` says how it went; the log says that it happened, with the counts and never a file.
   */
  async resolveGithubConflicts(bookId: string, request: ResolveGithubConflictsRequest): Promise<ResolveGithubConflictsResponse> {
    this.assertNotInMaintenance();
    const runtime = this.get(bookId);
    const git = this.githubOf(runtime);
    if (runtime.session.running) throw new HttpError(409, "busy", "Pause the autopilot before resolving the conflicts with GitHub.");
    await this.refreshToken(bookId);
    const publish = (await runtime.session.snapshot()).summary?.publish ?? DEFAULT_PUBLISH;
    const fingerprint = request.fingerprint ?? this.listedConflicts.get(bookId);
    try {
      const result = await runtime.store.exclusive(() => git.resolveGithubConflicts({ ...request, ...(fingerprint ? { fingerprint } : {}) }, { ...this.policyFor(runtime, false), push: publish !== "off" }));
      const { counts } = result;
      const files = (count: number) => `${count} ${count === 1 ? "file" : "files"}`;
      runtime.lastSync = {
        at: new Date().toISOString(),
        ok: result.pushed || publish === "off",
        message: result.pushed ? "The conflicts with GitHub were resolved and pushed." : result.pushError ? `The conflicts with GitHub were resolved on the server; the push failed: ${redactSecrets(result.pushError, [this.tokenCache.get(bookId) ?? ""])}` : "The conflicts with GitHub were resolved on the server (the book is not published).",
        head: result.head,
      };
      this.listedConflicts.delete(bookId);
      this.options.log(`Book ${bookId}: the conflicts with GitHub were resolved (${files(counts.total)}: ${counts.server} kept from the server, ${counts.github} taken from GitHub, ${counts.unresolvable} kept because they cannot be chosen for here)${result.pushed ? "" : ", not pushed"}.`);
      return result;
    } catch (error) {
      throw this.gitFailure(bookId, error);
    } finally {
      await this.verifyLayout(runtime);
      this.options.onBookChanged(bookId);
    }
  }

  async summary(runtime: BookRuntime): Promise<ServerBookSummary> {
    const snapshot = await runtime.session.snapshot();
    const revision = (runtime.git && existsSync(path.join(runtime.checkout.directory, ".git")) ? await runtime.git.bookRevision() : undefined) ?? await runtime.store.contentRevision();
    // Why the book cannot be used: the repository failed, its layout is not the book's, or the autopilot's state file exists but cannot be read.
    const error = runtime.error ?? runtime.layoutError?.message ?? snapshot.stateError?.message;
    return {
      bookId: runtime.book.bookId,
      title: runtime.book.title,
      storage: runtime.book.storage,
      hasGithubToken: Boolean(await this.data.bookToken(runtime.book.bookId)),
      ...(runtime.book.storage.kind === "github" ? { githubAuth: runtime.book.githubAuth ?? "token" } : {}),
      ...(runtime.book.projectId ? { projectId: runtime.book.projectId } : {}),
      ...(runtime.book.root ? { root: runtime.book.root } : {}),
      ...(runtime.book.bookUid ? { bookUid: runtime.book.bookUid } : {}),
      ready: existsSync(runtime.store.root),
      revision,
      // What the live session says: the pause that waits, the limits of the run and where the book is published (the state file alone says none of them, and nothing of the server's default).
      autopilot: snapshot.summary ?? null,
      running: runtime.session.running,
      lastSync: runtime.lastSync,
      ...(error ? { error } : {}),
    };
  }

  async summaries(): Promise<ServerBookSummary[]> {
    return Promise.all(this.all().map((runtime) => this.summary(runtime)));
  }

  async aiConfigured(): Promise<boolean> {
    if (this.options.ai) return true;
    return (await this.data.aiConfig()).config.aiIntegrations.length > 0;
  }

  /**
   * The server is stopping: every run pauses now, and its state says that the server stopped it (`stoppedBy: "server-shutdown"`), so that the
   * server resumes it when it starts again if its author asked for it (`options.resumeAfterRestart`). A pause the author asked for stays the author's.
   */
  async close(): Promise<void> {
    for (const runtime of this.all()) runtime.session.stopForShutdown();
    await Promise.all(this.all().map((runtime) => runtime.session.waitForIdle()));
  }
}
