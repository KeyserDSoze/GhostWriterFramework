import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { layoutFiles, resolveLayout, type SeedLayout } from "./layout-seed";

// A real personal server, started in the process of the spec on free ports with an empty data folder and no AI of its own: what a browser pairs with, and
// what the specs read back (the server's own answers) to say what was and was not sent to it.

const nativeImport = new Function("specifier", "return import(specifier)") as (specifier: string) => Promise<any>;

/** The origin the specs' pages are served from: the only browser origin the server lets call it. */
export const E2E_ORIGIN = "http://127.0.0.1:4173";

export interface PersonalServerOptions {
  /**
   * The server's own connection to GitHub, as `startNarrariumServer` takes it: where GitHub's device flow, token endpoint and API are (a fake in this process, see `fake-github.ts`). Without it the server
   * would talk to the real GitHub, which a spec never does.
   */
  githubConnection?: { deviceUrl: string; tokenUrl: string; apiUrl: string };
  /** The git remote of a GitHub book of the server: a bare repository on this machine stands in for GitHub. */
  githubRemoteUrl?: (owner: string, repo: string) => string;
  /** The AI of the server's autopilot, as `startNarrariumServer` takes it (an `AiPort`: see `server-run.ts` for one that is slow). Without it the server has none of its own. */
  ai?: unknown;
}

export interface TestPersonalServer {
  url: string;
  /** What the settings of the page hold to pair with it: the address, the client token and the identity it pins. */
  pairing: { url: string; token: string; serverId: string; fingerprint: string; clientLabel: string };
  /** Whether the server holds an AI configuration (`GET /api/v1/ai`). */
  aiConfigured(): Promise<boolean>;
  /** The books it hosts, as it lists them. `githubAuth`: how a GitHub book signs in to GitHub (`token`: a copy of a token the browser sent; `connection`: the server's own GitHub connection). */
  books(): Promise<Array<{ bookId: string; hasGithubToken?: boolean; githubAuth?: "token" | "connection" }>>;
  /** The autopilot of a book as the server tells it (`GET /api/v1/books/:id/autopilot`): the state with the pilot's plan in `options.pilot` and `summary.pilot` (what the engine says is next), to read back what a plan edit (`PATCH …/autopilot/pilot`) did. */
  autopilot(bookId: string): Promise<{ running: boolean; state: { options: { pilot?: any } } | null; summary: { pilot?: any } | null }>;
  /** The status of the server's own GitHub connection, as the server tells it (`GET /api/v1/github/connection`). */
  githubConnection(): Promise<{ state: string; login?: string; problem?: { code: string } }>;
  /** Start the server's own GitHub connection the way the page does (`POST /api/v1/github/connection`), for a spec that is about what comes after it. */
  startGitHubConnection(site: { clientId: string; broker: string }): Promise<{ state: string }>;
  close(): Promise<void>;
}

export async function startPersonalServer(options: PersonalServerOptions = {}): Promise<TestPersonalServer> {
  const { startNarrariumServer } = await nativeImport(pathToFileURL(resolve(__dirname, "../../packages/server/dist/testing.mjs")).href);
  const dataDir = await mkdtemp(join(tmpdir(), "narrarium-e2e-server-"));
  const server = await startNarrariumServer({
    dataDir,
    port: 0,
    adminPort: 0,
    origins: [E2E_ORIGIN],
    supervised: false,
    checkRelease: async (installedVersion: string) => ({ packageName: "narrarium-server", installedVersion, available: false, signed: false, reason: "not_published", message: "Not published." }),
    tunnel: { findBinary: () => undefined, detectOtherConnectors: async () => [] },
    ...(options.githubConnection ? { githubConnection: options.githubConnection } : {}),
    ...(options.githubRemoteUrl ? { githubRemoteUrl: options.githubRemoteUrl } : {}),
    ...(options.ai ? { ai: options.ai } : {}),
  });
  const { token } = await server.auth.issue("e2e browser", ["read", "write", "run"]);
  const call = async (path: string) => (await fetch(`${server.url}/api/v1${path}`, { headers: { authorization: `Bearer ${token}` } })).json() as Promise<any>;
  return {
    url: server.url,
    pairing: { url: server.url, token, serverId: server.data.config.serverId, fingerprint: server.data.fingerprint, clientLabel: "e2e browser" },
    aiConfigured: async () => (await call("/ai")).configured === true,
    books: async () => ((await call("/books")).books ?? []) as Array<{ bookId: string; hasGithubToken?: boolean; githubAuth?: "token" | "connection" }>,
    autopilot: async (bookId) => call(`/books/${encodeURIComponent(bookId)}/autopilot`),
    githubConnection: async () => call("/github/connection"),
    startGitHubConnection: async (site) => (await fetch(`${server.url}/api/v1/github/connection`, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(site) })).json() as Promise<{ state: string }>,
    close: async () => {
      await server.close();
      await rm(dataDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    },
  };
}

/**
 * A bare repository with the files of a book on `main`: what GitHub's remote of the book is for the server, which clones it. `layout` 2 (or `LAYOUT=2`) lays the same
 * book out as a project (`project.md` and `books/book_001/…`); the default is layout 1, the repository is the book.
 */
export async function bareRemote(files: Record<string, string>, options: { layout?: SeedLayout } = {}): Promise<string> {
  const laid = await layoutFiles(files, resolveLayout(options.layout));
  const root = await mkdtemp(join(tmpdir(), "narrarium-e2e-remote-"));
  const bare = join(root, "remote.git");
  const work = join(root, "work");
  const git = (cwd: string, ...args: string[]) => execFileSync("git", ["-c", "user.name=e2e", "-c", "user.email=e2e@example.invalid", "-C", cwd, ...args], { stdio: "pipe" });
  execFileSync("git", ["init", "--quiet", "--bare", "-b", "main", bare]);
  await mkdir(work, { recursive: true });
  git(work, "init", "--quiet", "-b", "main");
  for (const [file, text] of Object.entries(laid.files)) {
    await mkdir(dirname(join(work, file)), { recursive: true });
    await writeFile(join(work, file), text);
  }
  git(work, "add", "-A");
  git(work, "commit", "--quiet", "-m", "seed");
  git(work, "push", "--quiet", bare, "main");
  return bare;
}
