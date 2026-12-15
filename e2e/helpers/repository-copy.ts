import type { Page } from "@playwright/test";
import { layoutFiles, repositoryPath, resolveLayout, type SeedLayout } from "./layout-seed";

// A GitHub that answers in the browser (its API stubbed by `page.route`) and the working copy of a book on this device, for the specs of the sync of the repository.
// The copy has three autopilot files that GitHub changed too (`conflicts`), or none, and the plain files of a small book.

export const WORKSPACE_ID = "e2e-workspace";
export const ACCOUNT_IDENTITY = `workspace:${WORKSPACE_ID}`;
export const BOOK_ID = "book-jesus";
const LONG_TOKEN = `"request_id":"${"7f3c2a91b8e44d0c".repeat(20)}"`;

function activity(side: "base" | "local" | "remote"): string {
  const entries = Array.from({ length: 40 }, (_, index) => ({
    id: `act-${index}${index >= 36 && side !== "base" ? `-${side}` : ""}`,
    title: `Writing scene ${index} of the chapter where the keeper climbs the tower before the storm reaches the cliffs of the old town`,
    changedPaths: ["chapters/012-the-long-night-of-the-harbour-and-the-lighthouse-keeper/003-the-last-light-before-the-storm-reaches-the-cliffs.md"],
    ...(index >= 36 && side === "remote" ? { error: `400 {${LONG_TOKEN}}` } : {}),
  }));
  return `${JSON.stringify({ schemaVersion: 1, activities: entries }, null, 2)}\n`;
}

const conflicted = [
  { path: "autopilot/activity.json", make: activity },
  { path: "autopilot/state.json", make: (side: string) => `${JSON.stringify({ schemaVersion: 1, version: side === "remote" ? 412 : side === "local" ? 409 : 400, status: "paused", expectedHash: `sha256:${(side === "remote" ? "9f2c" : "1a2b").repeat(40)}` }, null, 2)}\n` },
  { path: "evaluations/director/book.md", make: (side: string) => `---\ntype: director-evaluation\n---\n\n# The director on the whole book\n\n${"The harbour is alive and the storm is felt before it is seen, but the second half repeats the climb to the tower three times. ".repeat(6)}${side}\n\n- Source: https://github.com/KeyserDSoze/Jesus/blob/test2/chapters/001-the-long-night-of-the-harbour-and-the-lighthouse-keeper/001-the-keeper-climbs-the-tower-before-the-storm.md#L1-L400\n` },
];
const plain = [
  { path: "book.md", content: "---\ntype: book\nid: book\ntitle: Jesus\nlanguage: en\nghostwriter: default\n---\n\nA deterministic E2E book.\n" },
  { path: "ghostwriters/default.md", content: "---\ntype: ghostwriter\nid: ghostwriter:default\nname: Default\n---\n\nWrite plainly.\n" },
  { path: "chapters/001-the-arrival/chapter.md", content: "---\ntitle: The Arrival\nnumber: 1\n---\n\nThe opening chapter.\n" },
  { path: "chapters/001-the-arrival/001-opening.md", content: "---\ntype: paragraph\nid: paragraph:001-the-arrival:001-opening\nnumber: 001\n---\n\nThe gate stood open beneath a sky the color of old steel.\n" },
];

/** GitHub with the three files changed since this device's copy, and a push slow enough to be seen. */
export interface FakeGitHubControl {
  /** The writes GitHub received (blobs, trees, commits, reference moves). */
  pushes: string[];
  /** How GitHub answers the question «where is the branch?»: as usual, never (the check hangs), or with this error status. */
  ref: "ok" | "hang" | number;
  /** The head of the branch now. */
  head(): string;
  /** The blob requests GitHub received (every try is one). */
  blobRequests: string[];
  /** How GitHub answers a blob: as usual, slowly, never, with an error status, or with a rate limit (Retry-After in seconds). Set it to change the scene. */
  blob: (sha: string, attempt: number) => "ok" | "hang" | number | { limitSeconds: number };
  /** The time every blob takes to answer. */
  blobDelayMs: number;
}

/** A book that is big on GitHub: `files` files that this device lacks and `bigBlobs` binary blobs of 5 MB. */
export interface FakeBigBook { files: number; bigBlobs: number }

const EXTRA_SIZE = 600;
const BIG_SIZE = 5 * 1024 * 1024;
const extraBody = (index: number) => `Chapter ${index}: ${"the tide came in over the harbour wall. ".repeat(14)}\n`.slice(0, EXTRA_SIZE).padEnd(EXTRA_SIZE, ".");

/** The `project.md` of a layout-2 repository of the plain book (the engine's own, the same for every spec). */
async function projectFile(): Promise<string> {
  const laid = await layoutFiles(Object.fromEntries(plain.map((file) => [file.path, file.content])), 2);
  return laid.files["project.md"];
}

export async function mockNetwork(page: Page, options: { owner: string; repo: string; branch: string; conflicts: boolean; big?: FakeBigBook; /** 1 (default, or `LAYOUT` of the run) or 2: the book under `books/book_001/` with a `project.md` at the root. */ layout?: SeedLayout }): Promise<FakeGitHubControl> {
  const layout = resolveLayout(options.layout);
  const at = (path: string) => repositoryPath(layout, path);
  const project = layout === 2 ? await projectFile() : null;
  const pushes: string[] = [];
  let head = options.conflicts ? "head-remote" : "head-base";
  const attempts = new Map<string, number>();
  const control: FakeGitHubControl = { pushes, ref: "ok", head: () => head, blobRequests: [], blob: () => "ok", blobDelayMs: 0 };
  await page.route("https://www.googleapis.com/**", async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/oauth2/v3/userinfo") return route.fulfill({ json: { sub: "e2e-google-user", name: "E2E User", email: "e2e@example.test", picture: "" } });
    if (url.pathname === "/drive/v3/about") return route.fulfill({ json: { user: { permissionId: "e2e-google-user", emailAddress: "e2e@example.test" } } });
    return route.fulfill({ json: { files: [], nextPageToken: null } });
  });
  await page.route("https://api.github.com/**", async (route) => {
    const request = route.request();
    const method = request.method();
    const path = decodeURIComponent(new URL(request.url()).pathname);
    const tree = (side: "base" | "remote") => [...plain.map((file, index) => ({ path: at(file.path), sha: `plain-${index}` })), ...conflicted.map((file, index) => ({ path: at(file.path), sha: `${side}-${index}` })), ...(project ? [{ path: "project.md", sha: "project-0" }] : [])]
      .map((entry) => ({ ...entry, mode: "100644", type: "blob", size: 100 }))
      .concat(side === "remote" && options.big ? [
        ...Array.from({ length: options.big.files }, (_, index) => ({ path: at(`chapters/${String(index + 2).padStart(3, "0")}-scene.md`), sha: `extra-${index}`, mode: "100644", type: "blob", size: EXTRA_SIZE })),
        ...Array.from({ length: options.big.bigBlobs }, (_, index) => ({ path: at(`assets/map-${index}.png`), sha: `big-${index}`, mode: "100644", type: "blob", size: BIG_SIZE })),
      ] : []);
    if (control.ref !== "ok" && method === "GET" && (path.endsWith(`/git/ref/heads/${options.branch}`) || /\/branches$/.test(path))) {
      if (control.ref === "hang") return new Promise<void>(() => undefined);
      return route.fulfill({ status: control.ref, json: { message: "Service Unavailable" } });
    }
    if (/\/branches$/.test(path)) return route.fulfill({ json: [{ name: options.branch, commit: { sha: head }, protected: false }] });
    if (method === "GET" && path.endsWith(`/git/ref/heads/${options.branch}`)) return route.fulfill({ json: { ref: `refs/heads/${options.branch}`, object: { type: "commit", sha: head } } });
    const commit = /\/git\/commits\/(.+)$/.exec(path)?.[1];
    if (method === "GET" && commit) return route.fulfill({ json: { sha: commit, tree: { sha: commit === "head-base" ? "tree-base" : commit === "head-remote" ? "tree-remote" : "tree-pushed" }, parents: [] } });
    const treeSha = /\/git\/trees\/(.+)$/.exec(path)?.[1];
    if (method === "GET" && treeSha) return route.fulfill({ json: { sha: treeSha, truncated: false, tree: tree(treeSha === "tree-base" ? "base" : "remote") } });
    const generated = /\/git\/blobs\/((?:extra|big)-(\d+))$/.exec(path);
    if (method === "GET" && generated) {
      const sha = generated[1];
      const attempt = (attempts.get(sha) ?? 0) + 1;
      attempts.set(sha, attempt);
      control.blobRequests.push(sha);
      const behaviour = control.blob(sha, attempt);
      if (control.blobDelayMs) await new Promise((resolve) => setTimeout(resolve, control.blobDelayMs));
      if (behaviour === "hang") return new Promise<void>(() => undefined);
      if (typeof behaviour === "number") return route.fulfill({ status: behaviour, json: { message: "Server Error" } });
      if (typeof behaviour === "object") return route.fulfill({ status: 429, headers: { "retry-after": String(behaviour.limitSeconds), "access-control-expose-headers": "Retry-After, X-RateLimit-Limit, X-RateLimit-Remaining, X-RateLimit-Reset" }, json: { message: "API rate limit exceeded" } });
      return route.fulfill({ contentType: "application/octet-stream", body: sha.startsWith("big-") ? Buffer.alloc(BIG_SIZE, 7) : extraBody(Number(generated[2])) });
    }
    if (project && method === "GET" && path.endsWith("/git/blobs/project-0")) return route.fulfill({ contentType: "application/octet-stream", body: project });
    const blob = /\/git\/blobs\/(plain|base|remote)-(\d+)$/.exec(path);
    if (method === "GET" && blob) {
      const index = Number(blob[2]);
      return route.fulfill({ contentType: "application/octet-stream", body: blob[1] === "plain" ? plain[index].content : conflicted[index].make(blob[1]) });
    }
    if (new RegExp(`/repos/${options.owner}/${options.repo}$`, "i").test(path)) return route.fulfill({ json: { id: 1, name: options.repo, full_name: `${options.owner}/${options.repo}`, default_branch: options.branch, permissions: { pull: true, push: true } } });
    if (method === "POST" && /\/git\/(blobs|trees|commits)$/.test(path)) {
      pushes.push(path);
      return route.fulfill({ status: 201, json: { sha: `pushed-${pushes.length}`, tree: { sha: "pushed-tree" } } });
    }
    if (method === "PATCH" && path.endsWith(`/git/refs/heads/${options.branch}`)) {
      // GitHub takes its time with the reference: the window shows that it is publishing meanwhile.
      await new Promise((resolve) => setTimeout(resolve, 2500));
      pushes.push(path);
      head = "pushed-commit";
      return route.fulfill({ json: { ref: `refs/heads/${options.branch}`, object: { sha: head } } });
    }
    return route.fulfill({ status: 404, json: { message: "Not Found" } });
  });
  return control;
}

/** The working copy of this device: the three files changed here, or (`attached`) a book made on this device that was then put on GitHub, with the id it had. */
export async function seed(page: Page, options: { repositoryId: string; owner: string; repo: string; branch: string; conflicts: boolean; book: Record<string, unknown>; /** A plain file this device edited, that GitHub did not change. */ localEdit?: string; /** 1 (default, or `LAYOUT` of the run) or 2: the working copy of a project, the book entry carrying `root`. */ layout?: SeedLayout; /** The library entry as it was before the repository became a project: no `root`, whatever the layout of the files. */ entryWithoutRoot?: boolean }): Promise<void> {
  const layout = resolveLayout(options.layout);
  const at = (path: string) => repositoryPath(layout, path);
  const projectContent = layout === 2 ? await projectFile() : null;
  const files = [
    ...plain.map((file, index) => ({ path: at(file.path), base: file.content, local: file.path === options.localEdit ? `${file.content}\nEdited on this device.\n` : file.content, baseSha: `plain-${index}` })),
    ...conflicted.map((file, index) => ({ path: at(file.path), base: file.make("base"), local: file.make(options.conflicts ? "local" : "base"), baseSha: `base-${index}` })),
    ...(projectContent ? [{ path: "project.md", base: projectContent, local: projectContent, baseSha: "project-0" }] : []),
  ];
  const { layout: _layout, entryWithoutRoot, ...rest } = options;
  const book = layout === 2 && !entryWithoutRoot ? { ...options.book, root: "books/book_001" } : options.book;
  await page.addInitScript(({ files, accountIdentity, workspaceId, repositoryId, owner, repo, branch, book, now }) => {
    const target = window as unknown as { __narrariumE2eSeedReady?: Promise<void> };
    const marker = "narrarium-repository-conflicts-seeded-v1";
    if (window.localStorage.getItem(marker)) { target.__narrariumE2eSeedReady = Promise.resolve(); return; }
    window.localStorage.setItem(marker, "1");
    window.localStorage.setItem("narrarium-local-workspace-id-v1", workspaceId);
    window.localStorage.setItem("narrarium-account-scope-v1", accountIdentity);
    const user = { provider: "google", providerAccountId: "e2e-google-user", name: "E2E User", email: "e2e@example.test", picture: "" };
    const cachedSettings = { schemaVersion: 2, accountScope: "google:e2e-google-user", baseRevision: "1", base: { ui: { language: "en", theme: "light" }, repository: { autoFetchOnOpen: true, autoFetchIntervalMinutes: 0, autoPullWhenClean: false }, books: [book] } };
    window.localStorage.setItem(`narrarium-settings-cache-v2:${encodeURIComponent("google:e2e-google-user")}`, JSON.stringify(cachedSettings));
    window.sessionStorage.setItem(`narrarium-settings-credentials-v1:${encodeURIComponent("google:e2e-google-user")}`, JSON.stringify({ defaultGitHubToken: "e2e-github-token", extraGitHubTokens: [], azureOpenAIApiKey: "", integrationApiKeys: {}, deepSearchApiKeys: { braveApiKey: "", tavilyApiKey: "" }, bookTokens: { [book.id as string]: { token: "e2e-github-token" } } }));
    window.localStorage.setItem("narrarium-account-continuity-v1", JSON.stringify({ version: 1, accounts: { google: { version: 1, provider: "google", providerAccountId: user.providerAccountId, normalizedEmail: user.email, displayName: user.name, picture: user.picture, createdAt: 1704067200000, lastSeen: now } } }));
    window.sessionStorage.setItem("narrarium-auth-session-v1", JSON.stringify({ version: 1, state: { accessToken: "e2e-google-token", accessTokenExpiry: now + 3_600_000, provider: user.provider, providerAccountId: user.providerAccountId } }));
    const sha256 = async (value: string) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)))].map((byte) => byte.toString(16).padStart(2, "0")).join("");
    const open = () => new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("narrarium-local-repositories", 12);
      request.onupgradeneeded = () => {
        const db = request.result;
        const index = (store: IDBObjectStore, name: string, keyPath: string | string[]) => { if (!store.indexNames.contains(name)) store.createIndex(name, keyPath, { unique: false }); };
        const repositories = db.createObjectStore("repositories", { keyPath: "id" });
        index(repositories, "bookId", "bookId"); index(repositories, "remote", ["owner", "repo", "branch"]);
        const filesStore = db.createObjectStore("files", { keyPath: "key" });
        index(filesStore, "repoId", "repoId"); index(filesStore, "repoStatus", ["repoId", "status"]);
        for (const name of ["commits", "logs", "recoveries"]) index(db.createObjectStore(name, { keyPath: "id" }), "repoId", "repoId");
        for (const name of ["migrationJournals", "maintenanceFences", "removalJournals", "consumedBackupReceipts", "maintenanceTombstones", "maintenanceCompletions"]) db.createObjectStore(name, { keyPath: name === "migrationJournals" ? "id" : name === "consumedBackupReceipts" ? "receiptId" : "repoId" });
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    target.__narrariumE2eSeedReady = (async () => {
      const db = await open();
      const rows: Array<{ store: string; value: unknown }> = [{ store: "repositories", value: { id: repositoryId, localInstanceId: "e2e-conflicts", bookId: book.id, repositoryKind: "book", remoteKind: "github", owner, repo, branch, defaultBranch: branch, remoteHeadSha: "head-base", remoteChanged: false, remoteStatus: "clean", remoteCheckedAt: "2024-01-01T00:00:00.000Z", lastRemoteHead: "head-base", lastKnownChanged: false, clonedAt: "2024-01-01T00:00:00.000Z", updatedAt: "2024-01-01T00:00:00.000Z", lastFetchAt: "2024-01-01T00:00:00.000Z", cloneComplete: true, cloneStatus: "complete", expectedFileCount: files.length, nextCommitOrder: 0, accountScope: accountIdentity, operationFence: 0 } }];
      for (const file of files) {
        const baseHash = await sha256(file.base);
        const currentHash = await sha256(file.local);
        rows.push({ store: "files", value: { key: `${repositoryId}::${file.path}`, repoId: repositoryId, path: file.path, kind: "text", text: file.local, baseSha: file.baseSha, baseHash, currentHash, status: currentHash === baseHash ? "clean" : "modified", committed: false, size: file.local.length, updatedAt: "2024-01-01T00:00:00.000Z" } });
      }
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(["repositories", "files"], "readwrite");
        for (const row of rows) tx.objectStore(row.store).put(row.value);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      db.close();
    })();
  }, { files, accountIdentity: ACCOUNT_IDENTITY, workspaceId: WORKSPACE_ID, ...rest, book, now: Date.now() });
}

