import { expect, test, type Page, type Request, type Route } from "@playwright/test";
import { BOOK_ROOT, layoutFiles } from "./helpers/layout-seed";

test.use({ serviceWorkers: "block" });

const WORKSPACE_ID = "e2e-workspace";
const ACCOUNT_IDENTITY = `workspace:${WORKSPACE_ID}`;
const BOOK_ID = "book-jesus";
const REPOSITORY_ID = `${ACCOUNT_IDENTITY}::keyserdsoze/jesus#test2`;
const PARAGRAPH_PATH = "chapters/001-the-arrival/001-opening.md";
const DRAFT_PATH = "drafts/001-the-arrival/001-opening.md";
const INITIAL_HEAD = "head-test2";
const UPDATED_HEAD = "head-test2-after-edit";
const INITIAL_BODY = "The gate stood open beneath a sky the color of old steel.";
const EDITED_BODY = `${INITIAL_BODY}\n\nE2E edit: the gate remembered every name.`;
const configuredBase = process.env.SITE_BASE ?? "/";
const basePath = `${configuredBase.startsWith("/") ? configuredBase : `/${configuredBase}`}`.replace(/\/?$/, "/");
const baseURL = `http://127.0.0.1:4173${basePath}`;

const paragraphContent = `---
type: paragraph
id: paragraph:001-the-arrival:001-opening
number: 001
---

${INITIAL_BODY}
`;

const draftContent = `---
type: paragraph-draft
id: paragraph:001-the-arrival:001-opening
number: 001
---

${INITIAL_BODY}
`;

// The book's own files; the repository is a project (`project.md`, the book under `books/book_001/`): `seededFiles` is what GitHub and the working copy hold.
const bookFiles = [
  { path: "book.md", content: "---\ntitle: Jesus\nlanguage: en\n---\n\nA deterministic E2E book.\n" },
  { path: "chapters/001-the-arrival/chapter.md", content: "---\ntitle: The Arrival\nnumber: 1\n---\n\nThe opening chapter.\n" },
  { path: PARAGRAPH_PATH, content: paragraphContent },
  { path: DRAFT_PATH, content: draftContent },
  { path: "guidelines/writing-style.md", content: "# Writing style\n\nKeep the prose concrete.\n" },
];
let seededFiles: Array<{ path: string; content: string }> = [];
let seededBookUid = "";
test.beforeAll(async () => {
  const laid = await layoutFiles(Object.fromEntries(bookFiles.map((file) => [file.path, file.content])));
  seededFiles = Object.entries(laid.files).map(([path, content]) => ({ path, content }));
  seededBookUid = laid.bookUid;
});

type RequestEvent = { method: string; url: string; body: string | undefined };
type UnexpectedRequest = { method: string; url: string; status: number; body?: string };
type RequestPhase = "opening" | "sync" | "reload";

function requestPath(event: RequestEvent): string {
  return decodeURIComponent(new URL(event.url).pathname);
}

function installDeterministicNetworkMocks(page: Page, options: { credential?: boolean } = {}): { events: RequestEvent[]; headRequests: string[]; headRequestsByPhase: Record<RequestPhase, string[]>; branchLists: Array<{ ifNoneMatch?: string; status: number }>; otherRefs: Map<string, string>; blobDownloads: string[]; contentDownloads: string[]; stalledSettingsRequests: Request[]; unexpected: UnexpectedRequest[]; setPhase: (phase: RequestPhase) => void; setSettingsStalled: (stalled: boolean) => void; setCredential: (credential: boolean) => void } {
  let credential = options.credential ?? true;
  const events: RequestEvent[] = [];
  const headRequests: string[] = [];
  const headRequestsByPhase: Record<RequestPhase, string[]> = { opening: [], sync: [], reload: [] };
  const branchLists: Array<{ ifNoneMatch?: string; status: number }> = [];
  const blobDownloads: string[] = [];
  const contentDownloads: string[] = [];
  const unexpected: UnexpectedRequest[] = [];
  /** The requests for the account's settings that were held unanswered (see `setSettingsStalled`): none of them ever ends unless the app gives it up. */
  const stalledSettingsRequests: Request[] = [];
  let phase: RequestPhase = "opening";
  let remoteHead = INITIAL_HEAD;
  /** The branches made by the app during a test (the switcher's new branches), by name. */
  const otherRefs = new Map<string, string>();
  let settingsStalled = false;
  const stalledSettings = new Promise<never>(() => undefined);

  page.on("request", (request) => {
    const url = request.url();
    if (url.startsWith("https://api.github.com/")) {
      const event = { method: request.method(), url, body: request.postData() };
      events.push(event);
      const path = decodeURIComponent(new URL(url).pathname);
      if (request.method() === "GET" && /\/git\/ref\/heads\/test2$/.test(path)) {
        headRequests.push(url);
        headRequestsByPhase[phase].push(url);
      }
      if (request.method() === "GET" && /\/git\/blobs\//.test(path)) blobDownloads.push(url);
      if (request.method() === "GET" && /\/contents\//.test(path)) contentDownloads.push(url);
    }
  });

  page.route("https://www.googleapis.com/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.pathname === "/oauth2/v3/userinfo") {
      await route.fulfill({ json: { sub: "e2e-google-user", name: "E2E User", email: "e2e@example.test", picture: "" } });
      return;
    }
    if (url.pathname === "/drive/v3/about") {
      await route.fulfill({ json: { user: { permissionId: "e2e-google-user", emailAddress: "e2e@example.test" } } });
      return;
    }
    if (url.pathname === "/drive/v3/files/root") {
      await route.fulfill({ json: { id: "e2e-root" } });
      return;
    }
    if (url.pathname === "/drive/v3/files" && url.searchParams.get("q")?.includes("mimeType=")) {
      await route.fulfill({ json: { files: [{ id: "e2e-folder", name: "Narrarium", createdTime: "2024-01-01T00:00:00.000Z", mimeType: "application/vnd.google-apps.folder", parents: ["e2e-root"], ownedByMe: true, trashed: false, appProperties: { narrariumAppFolder: "v1" } }] } });
      return;
    }
    if (url.pathname === "/drive/v3/files" && url.searchParams.get("q")?.includes("settings.json")) {
      await route.fulfill({ json: { files: [{ id: "e2e-settings", name: "settings.json", parents: ["e2e-folder"], trashed: false, ownedByMe: true, mimeType: "application/json", createdTime: "2024-01-01T00:00:00.000Z" }] } });
      return;
    }
    if (url.pathname === "/drive/v3/files/e2e-settings" && url.searchParams.has("alt")) {
      if (settingsStalled) { stalledSettingsRequests.push(request); await stalledSettings; }
      const token = credential ? "e2e-github-token" : "";
      await route.fulfill({ json: { version: 2, defaultGitHubToken: token, extraGitHubTokens: [], repository: { autoFetchOnOpen: true, autoFetchIntervalMinutes: 0, autoPullWhenClean: false }, ui: { language: "en", theme: "light" }, books: [{ id: BOOK_ID, owner: "KeyserDSoze", repo: "Jesus", name: "Jesus", tokenIndex: null, ...(credential ? { bookToken: token } : {}), activeBranch: "test2", addedAt: "2024-01-01T00:00:00.000Z" }] } });
      return;
    }
    if (url.pathname === "/drive/v3/files/e2e-settings") {
      await route.fulfill({ json: { id: "e2e-settings", name: "settings.json", parents: ["e2e-folder"], trashed: false, ownedByMe: true, mimeType: "application/json", version: "1", modifiedTime: "2024-01-01T00:00:00.000Z" } });
      return;
    }
    if (url.pathname === "/drive/v3/files" && url.searchParams.get("q")?.includes("costs.json")) {
      await route.fulfill({ json: { files: [] } });
      return;
    }
    if (url.pathname === "/drive/v3/files" && url.searchParams.get("q")?.includes("clipboard.json")) {
      await route.fulfill({ json: { files: [] } });
      return;
    }
    if (url.pathname === "/drive/v3/files" && url.searchParams.get("q")?.includes("'e2e-folder' in parents")) {
      await route.fulfill({ json: { files: [], nextPageToken: null } });
      return;
    }
    // The account's own sync files, `account-data.json` and its `manifest.json` (the first sync of an account with an empty Narrarium folder makes both, and after each upload asks for the version of the
    // file it made: that is a request of its own, a few milliseconds after the upload). The sync may do any of this before or after a test looks at what was unexpected, so every step is taken, never
    // something that is unexpected; and what the pages read does not come from these files (the lists of the folder stay empty).
    const accountSyncFile = /^\/(?:upload\/)?drive\/v3\/files\/(e2e-account-data|e2e-manifest)$/.exec(url.pathname)?.[1];
    if (accountSyncFile) {
      await route.fulfill({ json: { id: accountSyncFile, version: "1" } });
      return;
    }
    const createdSyncFile = request.method() === "POST" && url.pathname === "/upload/drive/v3/files" ? /"name":"(account-data|manifest)\.json"/.exec(request.postData() ?? "")?.[1] : undefined;
    if (createdSyncFile) {
      await route.fulfill({ json: { id: `e2e-${createdSyncFile}` } });
      return;
    }
    // A write says what it was about (the name of the file in its metadata), so that a request that no one expected can be found.
    unexpected.push({ method: request.method(), url: request.url(), status: 500, ...(request.method() === "GET" ? {} : { body: (request.postData() ?? "").replace(/\s+/g, " ").slice(0, 240) }) });
    await route.fulfill({ status: 500, json: { error: "Unexpected Google request in deterministic E2E" } });
  });

  page.route("https://api.github.com/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = decodeURIComponent(url.pathname);
    const method = request.method();
    const remoteTree = seededFiles.map((file, index) => ({ path: file.path, mode: "100644", type: "blob", sha: `blob-${index}`, size: new TextEncoder().encode(file.content).byteLength }));

    if (method === "GET" && /\/git\/ref\/heads\/test2$/.test(path)) {
      await route.fulfill({ json: { ref: "refs/heads/test2", node_id: "e2e-ref", url: request.url(), object: { type: "commit", sha: remoteHead, url: "https://api.github.com/e2e-commit" } } });
      return;
    }
    if (method === "GET" && /\/repos\/KeyserDSoze\/Jesus$/i.test(path)) {
      await route.fulfill({ json: { id: 1, name: "Jesus", full_name: "KeyserDSoze/Jesus", default_branch: "main" } });
      return;
    }
    if (method === "GET" && path === "/user/repos") {
      await route.fulfill({ json: [{ id: 1, name: "Jesus", full_name: "KeyserDSoze/Jesus", owner: { login: "KeyserDSoze" }, default_branch: "main", private: false, permissions: { pull: true, push: true, admin: true } }] });
      return;
    }
    if (method === "GET" && /\/repos\/KeyserDSoze\/Jesus\/branches$/i.test(path)) {
      // GitHub's list of branches, with its ETag: the same list asked again with it answers 304.
      const etag = `W/"e2e-branches-${remoteHead}"`;
      const headers = { etag, "access-control-expose-headers": "ETag, Link, X-RateLimit-Remaining, X-RateLimit-Reset", "x-ratelimit-remaining": "4999", "x-ratelimit-reset": String(Math.floor(Date.now() / 1000) + 3600) };
      const ifNoneMatch = request.headers()["if-none-match"];
      if (ifNoneMatch === etag) {
        branchLists.push({ ifNoneMatch, status: 304 });
        await route.fulfill({ status: 304, headers });
        return;
      }
      branchLists.push({ ifNoneMatch, status: 200 });
      await route.fulfill({ json: [{ name: "main", commit: { sha: "head-main" }, protected: true }, { name: "test2", commit: { sha: remoteHead }, protected: false }, ...[...otherRefs].map(([name, sha]) => ({ name, commit: { sha }, protected: false }))], headers });
      return;
    }
    // A branch made by the app: GitHub has it once it was created (POST /git/refs), and its head moves with its pushes.
    const otherRef = /\/git\/refs?\/heads\/(.+)$/.exec(path)?.[1];
    if (otherRef && otherRef !== "test2" && otherRef !== "main") {
      if (method === "GET") {
        const sha = otherRefs.get(otherRef);
        if (sha) await route.fulfill({ json: { ref: `refs/heads/${otherRef}`, object: { type: "commit", sha } } });
        else await route.fulfill({ status: 404, json: { message: "Not Found" } });
        return;
      }
      if (method === "PATCH") {
        const sha = `head-${otherRef}-pushed`;
        otherRefs.set(otherRef, sha);
        await route.fulfill({ json: { ref: `refs/heads/${otherRef}`, object: { sha } } });
        return;
      }
    }
    if (method === "POST" && /\/git\/refs$/.test(path)) {
      const body = JSON.parse(request.postData() ?? "{}") as { ref?: string; sha?: string };
      const name = body.ref?.replace(/^refs\/heads\//, "") ?? "";
      if (!name || otherRefs.has(name) || name === "test2" || name === "main") { await route.fulfill({ status: 422, json: { message: "Reference already exists" } }); return; }
      otherRefs.set(name, body.sha ?? "");
      await route.fulfill({ status: 201, json: { ref: body.ref, object: { type: "commit", sha: body.sha } } });
      return;
    }
    if (method === "GET" && /\/git\/commits\//.test(path)) {
      await route.fulfill({ json: { sha: remoteHead, tree: { sha: "tree-test2" } } });
      return;
    }
    if (method === "GET" && /\/git\/trees\//.test(path)) {
      await route.fulfill({ json: { sha: "tree-test2", truncated: false, tree: remoteTree } });
      return;
    }
    if (method === "GET" && /\/git\/blobs\/blob-(\d+)$/.test(path)) {
      const index = Number(/\/git\/blobs\/blob-(\d+)$/.exec(path)?.[1] ?? -1);
      const file = seededFiles[index];
      if (!file) { await route.fulfill({ status: 404, json: { message: "Unknown deterministic blob" } }); return; }
      await route.fulfill({ contentType: "application/octet-stream", body: file.content });
      return;
    }
    if (method === "GET" && /\/contents\/resumes\/chapters\/001-the-arrival\.md$/.test(path)) {
      await route.fulfill({ status: 404, json: { message: "Not Found" } });
      return;
    }
    if (method === "GET" && /\/contents\/evaluations\/chapters\/001-the-arrival\.md$/.test(path)) {
      await route.fulfill({ status: 404, json: { message: "Not Found" } });
      return;
    }
    if (method === "GET" && /\/contents\//.test(path)) {
      await route.fulfill({ status: 404, json: { message: "Not Found" } });
      return;
    }
    if (method === "POST" && /\/git\/blobs$/.test(path)) {
      await route.fulfill({ json: { sha: "blob-edited" } });
      return;
    }
    if (method === "POST" && /\/git\/trees$/.test(path)) {
      await route.fulfill({ json: { sha: "tree-edited" } });
      return;
    }
    if (method === "POST" && /\/git\/commits$/.test(path)) {
      await route.fulfill({ json: { sha: "commit-edited", tree: { sha: "tree-edited" }, parents: [{ sha: INITIAL_HEAD }] } });
      return;
    }
    if (method === "PATCH" && /\/git\/refs\/heads\/test2$/.test(path)) {
      remoteHead = UPDATED_HEAD;
      await route.fulfill({ json: { ref: "refs/heads/test2", object: { sha: UPDATED_HEAD } } });
      return;
    }
    unexpected.push({ method, url: request.url(), status: 500 });
    await route.fulfill({ status: 500, json: { message: `Unexpected GitHub request: ${method} ${path}` } });
  });

  return { events, headRequests, headRequestsByPhase, branchLists, otherRefs, blobDownloads, contentDownloads, stalledSettingsRequests, unexpected, setPhase: (next) => { phase = next; }, setSettingsStalled: (stalled) => { settingsStalled = stalled; }, setCredential: (next) => { credential = next; } };
}

async function installSeed(page: Page, options: { credential?: boolean; workingCopy?: boolean } = {}): Promise<void> {
  await page.addInitScript(({ repositoryId, files, accountIdentity, workspaceId, bookId, credential, workingCopy, bookRoot, bookUid }) => {
    const marker = "narrarium-e2e-issue-65-seeded-v1";
    const target = window as unknown as { __narrariumE2eSeedReady?: Promise<void> };
    if (window.localStorage.getItem(marker)) {
      target.__narrariumE2eSeedReady = Promise.resolve();
      return;
    }

    const user = { provider: "google", providerAccountId: "e2e-google-user", name: "E2E User", email: "e2e@example.test", picture: "" };
    const now = Date.now();
    window.localStorage.setItem(marker, "1");
    window.localStorage.setItem("narrarium-local-workspace-id-v1", workspaceId);
    window.localStorage.setItem("narrarium-account-scope-v1", accountIdentity);
    const cachedSettings = {
      schemaVersion: 2,
      accountScope: "google:e2e-google-user",
      baseRevision: "1",
      base: {
        ui: { language: "en", theme: "light" },
        repository: { autoFetchOnOpen: true, autoFetchIntervalMinutes: 0, autoPullWhenClean: false },
        books: [{ id: bookId, owner: "KeyserDSoze", repo: "Jesus", root: bookRoot, bookUid, name: "Jesus", tokenIndex: null, activeBranch: "test2", addedAt: "2024-01-01T00:00:00.000Z" }],
      },
    };
    window.localStorage.setItem(`narrarium-settings-cache-v2:${encodeURIComponent("google:e2e-google-user")}`, JSON.stringify(cachedSettings));
    if (credential) window.sessionStorage.setItem(`narrarium-settings-credentials-v1:${encodeURIComponent("google:e2e-google-user")}`, JSON.stringify({ defaultGitHubToken: "e2e-github-token", extraGitHubTokens: [], azureOpenAIApiKey: "", integrationApiKeys: {}, deepSearchApiKeys: { braveApiKey: "", tavilyApiKey: "" }, bookTokens: { [bookId]: { token: "e2e-github-token" } } }));
    window.localStorage.setItem("narrarium-account-continuity-v1", JSON.stringify({ version: 1, accounts: { google: { version: 1, provider: "google", providerAccountId: user.providerAccountId, normalizedEmail: user.email, displayName: user.name, picture: user.picture, createdAt: 1704067200000, lastSeen: now } } }));
    window.sessionStorage.setItem("narrarium-auth-session-v1", JSON.stringify({ version: 1, state: { accessToken: "e2e-google-token", accessTokenExpiry: now + 3_600_000, provider: user.provider, providerAccountId: user.providerAccountId } }));

    async function sha256(value: string): Promise<string> {
      const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
      return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
    }

    function openDatabase(): Promise<IDBDatabase> {
      return new Promise((resolve, reject) => {
        const request = indexedDB.open("narrarium-local-repositories", 12);
        request.onupgradeneeded = () => {
          const db = request.result;
          const ensureIndex = (store: IDBObjectStore, name: string, keyPath: string | string[]) => {
            if (!store.indexNames.contains(name)) store.createIndex(name, keyPath, { unique: false });
          };
          if (!db.objectStoreNames.contains("repositories")) {
            const store = db.createObjectStore("repositories", { keyPath: "id" });
            ensureIndex(store, "bookId", "bookId");
            ensureIndex(store, "remote", ["owner", "repo", "branch"]);
          } else {
            const store = request.transaction!.objectStore("repositories");
            ensureIndex(store, "bookId", "bookId");
            ensureIndex(store, "remote", ["owner", "repo", "branch"]);
          }
          if (!db.objectStoreNames.contains("files")) {
            const store = db.createObjectStore("files", { keyPath: "key" });
            ensureIndex(store, "repoId", "repoId");
            ensureIndex(store, "repoStatus", ["repoId", "status"]);
          } else {
            const store = request.transaction!.objectStore("files");
            ensureIndex(store, "repoId", "repoId");
            ensureIndex(store, "repoStatus", ["repoId", "status"]);
          }
          if (!db.objectStoreNames.contains("commits")) {
            const store = db.createObjectStore("commits", { keyPath: "id" });
            ensureIndex(store, "repoId", "repoId");
          } else ensureIndex(request.transaction!.objectStore("commits"), "repoId", "repoId");
          if (!db.objectStoreNames.contains("logs")) {
            const store = db.createObjectStore("logs", { keyPath: "id" });
            ensureIndex(store, "repoId", "repoId");
          } else ensureIndex(request.transaction!.objectStore("logs"), "repoId", "repoId");
          if (!db.objectStoreNames.contains("recoveries")) {
            const store = db.createObjectStore("recoveries", { keyPath: "id" });
            ensureIndex(store, "repoId", "repoId");
          } else ensureIndex(request.transaction!.objectStore("recoveries"), "repoId", "repoId");
          for (const name of ["migrationJournals", "maintenanceFences", "removalJournals", "consumedBackupReceipts", "maintenanceTombstones", "maintenanceCompletions"] as const) {
            if (!db.objectStoreNames.contains(name)) db.createObjectStore(name, { keyPath: name === "recoveries" ? "id" : name === "migrationJournals" ? "id" : name === "consumedBackupReceipts" ? "receiptId" : name === "recoveries" ? "id" : "repoId" });
          }
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
    }

    target.__narrariumE2eSeedReady = (async () => {
      const db = await openDatabase();
      const prepared = await Promise.all(files.map(async (file, index) => {
        const currentHash = await sha256(file.content);
        return { key: `${repositoryId}::${file.path}`, repoId: repositoryId, path: file.path, kind: "text", text: file.content, baseSha: `blob-${index}`, baseHash: currentHash, currentHash, status: "clean", committed: false, size: new TextEncoder().encode(file.content).byteLength, updatedAt: "2024-01-01T00:00:00.000Z" };
      }));
      await new Promise<void>((resolve, reject) => {
        const storeNames = [...db.objectStoreNames];
        const transaction = db.transaction(storeNames, "readwrite");
        for (const name of storeNames) transaction.objectStore(name).clear();
        if (workingCopy) transaction.objectStore("repositories").put({ id: repositoryId, localInstanceId: "e2e-local-instance", bookId, repositoryKind: "book", remoteKind: "github", owner: "KeyserDSoze", repo: "Jesus", branch: "test2", defaultBranch: "main", remoteHeadSha: "head-test2", remoteChanged: false, remoteStatus: "clean", remoteCheckedAt: "2024-01-01T00:00:00.000Z", lastRemoteHead: "head-test2", lastKnownChanged: false, clonedAt: "2024-01-01T00:00:00.000Z", updatedAt: "2024-01-01T00:00:00.000Z", lastFetchAt: "2024-01-01T00:00:00.000Z", cloneComplete: true, cloneStatus: "complete", expectedFileCount: prepared.length, nextCommitOrder: 0, accountScope: accountIdentity, operationFence: 0 });
        if (workingCopy) for (const file of prepared) transaction.objectStore("files").put(file);
        transaction.oncomplete = () => resolve();
        transaction.onerror = () => reject(transaction.error);
        transaction.onabort = () => reject(transaction.error ?? new Error("E2E IndexedDB seed aborted"));
      });
      db.close();
      await new Promise<void>((resolve, reject) => {
        const request = indexedDB.open("narrarium-local-rewrite-operations", 7);
        request.onupgradeneeded = () => {
          const rewriteDb = request.result;
          if (!rewriteDb.objectStoreNames.contains("rewriteOperationsV3")) {
            const store = rewriteDb.createObjectStore("rewriteOperationsV3", { keyPath: "storageId" });
            store.createIndex("repoKey", "repoKey", { unique: false });
            store.createIndex("bookId", "bookId", { unique: false });
            store.createIndex("repoTargetKey", ["repoKey", "targetKey"], { unique: false });
            store.createIndex("operationId", "operationId", { unique: false });
          }
          if (!rewriteDb.objectStoreNames.contains("maintenanceTombstones")) rewriteDb.createObjectStore("maintenanceTombstones", { keyPath: "repoId" });
          if (!rewriteDb.objectStoreNames.contains("maintenanceCompletions")) rewriteDb.createObjectStore("maintenanceCompletions", { keyPath: "markerId" });
          if (!rewriteDb.objectStoreNames.contains("migrationCompletions")) rewriteDb.createObjectStore("migrationCompletions", { keyPath: "markerId" });
        };
        request.onsuccess = () => { request.result.close(); resolve(); };
        request.onerror = () => reject(request.error);
      });
    })();
  }, { repositoryId: REPOSITORY_ID, files: seededFiles, accountIdentity: ACCOUNT_IDENTITY, workspaceId: WORKSPACE_ID, bookId: BOOK_ID, credential: options.credential ?? true, workingCopy: options.workingCopy ?? true, bookRoot: BOOK_ROOT, bookUid: seededBookUid });
}

async function readLocalFile(page: Page): Promise<{ text: string; status: string; committed: boolean }> {
  return page.evaluate(async ({ repositoryId, path }) => new Promise((resolve, reject) => {
    const request = indexedDB.open("narrarium-local-repositories");
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      const transaction = db.transaction("files", "readonly");
      const read = transaction.objectStore("files").get(`${repositoryId}::${path}`);
      read.onsuccess = () => { db.close(); resolve({ text: read.result?.text ?? "", status: read.result?.status ?? "missing", committed: Boolean(read.result?.committed) }); };
      read.onerror = () => reject(read.error);
    };
  }), { repositoryId: REPOSITORY_ID, path: `${BOOK_ROOT}/${PARAGRAPH_PATH}` });
}

test("edits a locally cloned paragraph and full-syncs it to test2", async ({ page }, testInfo) => {
  const browserErrors: string[] = [];
  const failedResponses: string[] = [];
  page.on("console", (message) => { if (message.type() === "error") browserErrors.push(message.text()); });
  page.on("response", (response) => { if (response.status() >= 400) failedResponses.push(`${response.status()} ${response.url()}`); });
  const network = installDeterministicNetworkMocks(page);
  try {
    await installSeed(page);
    await page.goto(".", { waitUntil: "domcontentloaded" });
    await page.waitForFunction((repositoryId) => new Promise<boolean>((resolve) => {
      const request = indexedDB.open("narrarium-local-repositories");
      request.onerror = () => resolve(false);
      request.onsuccess = () => {
        const db = request.result;
        const read = db.transaction("repositories", "readonly").objectStore("repositories").get(repositoryId);
        read.onsuccess = () => { db.close(); resolve(Boolean(read.result)); };
        read.onerror = () => { db.close(); resolve(false); };
      };
    }), REPOSITORY_ID);

  await page.goto(`app/books/${BOOK_ID}/chapters/001-the-arrival/paragraphs/001`);
  const editButton = page.getByRole("button", { name: "Edit paragraph" });
  try {
    await expect(editButton).toBeVisible({ timeout: 15000 });
  } catch (error) {
    throw new Error(`Initial route did not render editor. body=${JSON.stringify(await page.locator("body").innerText())} browserErrors=${JSON.stringify(browserErrors)} failedResponses=${JSON.stringify(failedResponses)} unexpected=${JSON.stringify(network.unexpected)} events=${JSON.stringify(network.events)}`, { cause: error });
  }
  expect(network.blobDownloads).toHaveLength(0);
  expect(network.unexpected).toEqual([]);
  // Opening allows one branch-head check; sync allows one remote check plus
  // the push/final-head verification; reload allows one check.
  expect(network.headRequestsByPhase.opening.length).toBeLessThanOrEqual(1);

  await page.getByRole("button", { name: "Edit paragraph" }).click();
  const editor = page.getByRole("textbox", { name: "Start writing…" });
  await expect(editor).toHaveValue(`${INITIAL_BODY}\n`);
  await editor.fill(EDITED_BODY);
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();

  const localBeforeSync = await readLocalFile(page);
  expect(localBeforeSync.status).toBe("modified");
  expect(localBeforeSync.committed).toBe(false);
  expect(localBeforeSync.text).toContain(EDITED_BODY);

  const headsBeforeSync = network.headRequests.length;
  const statusButton = page.getByRole("button", { name: /Clean|local changes?|Checking GitHub/ }).first();
  await expect(statusButton).toBeVisible();
  await statusButton.click();
  await page.getByRole("menuitem", { name: "View status" }).click();
  const statusDialog = page.getByRole("dialog");
  await expect(statusDialog.getByRole("heading", { name: "Repository status" })).toBeVisible();
  // The dialog reads the maintenance state of the repository after it is shown: «Full sync» is enabled when that has arrived, which is awaited below, not asked once.
  await page.setViewportSize({ width: 375, height: 812 });
  const forceConfirmation = statusDialog.getByRole("textbox", { name: "Type the FORCE RECLONE phrase shown above" });
  const forceReclone = statusDialog.getByRole("button", { name: "Force re-clone from GitHub" });
  await expect(statusDialog.getByText("FORCE RECLONE KeyserDSoze/Jesus#test2", { exact: true })).toBeVisible();
  await expect(forceReclone).toBeDisabled();
  await forceConfirmation.fill("FORCE RECLONE KeyserDSoze/Jesus#wrong");
  await expect(forceReclone).toBeDisabled();
  await forceConfirmation.fill("FORCE RECLONE KeyserDSoze/Jesus#test2");
  await expect(forceReclone).toBeEnabled();
  await forceConfirmation.clear();
  await page.setViewportSize({ width: 1280, height: 720 });
  const fullSync = statusDialog.getByRole("button", { name: "Sync now" });
  await expect(fullSync).toBeEnabled();
  network.setPhase("sync");
  await statusDialog.getByRole("button", { name: "Sync now" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Sync complete:" })).toBeVisible();

  const createBlob = network.events.find((event) => event.method === "POST" && /\/git\/blobs$/.test(requestPath(event)));
  const createCommitIndex = network.events.findIndex((event) => event.method === "POST" && /\/git\/commits$/.test(requestPath(event)));
  const updateRefIndex = network.events.findIndex((event) => event.method === "PATCH" && /\/git\/refs\/heads\/test2$/.test(requestPath(event)));
  expect(headsBeforeSync).toBeLessThanOrEqual(1);
  expect(network.headRequestsByPhase.sync.length).toBeLessThanOrEqual(3);
  expect(createBlob).toBeDefined();
  expect(JSON.parse(createBlob!.body ?? "{}").content).toContain(EDITED_BODY);
  expect(createCommitIndex).toBeGreaterThan(-1);
  expect(updateRefIndex).toBeGreaterThan(createCommitIndex);
  expect(network.events.findIndex((event) => event === createBlob)).toBeLessThan(updateRefIndex);
  expect(network.events.filter((event) => event.method === "PATCH" && /\/git\/refs\/heads\/test2$/.test(requestPath(event)))).toHaveLength(1);
  expect(requestPath(network.events.find((event) => event.method === "PATCH" && /\/git\/refs\/heads\/test2$/.test(requestPath(event)))!)).toContain("heads/test2");
  expect(network.blobDownloads).toHaveLength(0);

  const localAfterSync = await readLocalFile(page);
  expect(localAfterSync.status).toBe("clean");
  expect(localAfterSync.committed).toBe(false);
  expect(localAfterSync.text).toContain(EDITED_BODY);

  const headsBeforeReload = network.headRequests.length;
  network.setPhase("reload");
  await page.reload();
  await expect(page.getByRole("button", { name: "Edit paragraph" })).toBeVisible();
  expect(network.headRequests.length - headsBeforeReload).toBeLessThanOrEqual(1);
  expect(network.headRequestsByPhase.reload.length).toBeLessThanOrEqual(1);
  expect(network.blobDownloads).toHaveLength(0);
  await page.getByRole("button", { name: "Edit paragraph" }).click();
  await expect(page.getByRole("textbox", { name: "Start writing…" })).toHaveValue(EDITED_BODY);
  expect(network.unexpected).toEqual([]);
  } finally {
    if (testInfo.status !== testInfo.expectedStatus) {
      console.log("Unexpected intercepted requests", JSON.stringify(network.unexpected));
      console.log("Repository status dialog", await page.getByRole("dialog").allTextContents().catch(() => []));
    }
  }
});

test("recovers an evicted browser working copy with an explicit verified outcome", async ({ page }) => {
  const network = installDeterministicNetworkMocks(page);
  await installSeed(page);
  await page.goto(".");
  await page.waitForFunction((repositoryId) => new Promise<boolean>((resolve) => {
    const request = indexedDB.open("narrarium-local-repositories");
    request.onsuccess = () => {
      const db = request.result;
      const read = db.transaction("repositories", "readonly").objectStore("repositories").get(repositoryId);
      read.onsuccess = () => { db.close(); resolve(Boolean(read.result)); };
      read.onerror = () => { db.close(); resolve(false); };
    };
    request.onerror = () => resolve(false);
  }), REPOSITORY_ID);
  await page.goto(`app/books/${BOOK_ID}/chapters/001-the-arrival/paragraphs/001`);
  await expect(page.getByRole("button", { name: "Edit paragraph" })).toBeVisible();

  await page.route("**/__e2e-storage-eviction", (route) => route.fulfill({ contentType: "text/html", body: "<!doctype html><title>Storage eviction</title>" }));
  await page.goto("__e2e-storage-eviction");
  await page.unroute("**/__e2e-storage-eviction");
  await page.evaluate(async () => {
    await Promise.all(["narrarium-local-repositories", "narrarium-local-rewrite-operations"].map((name) => new Promise<void>((resolve, reject) => {
      const request = indexedDB.deleteDatabase(name);
      request.onsuccess = () => resolve();
      request.onerror = () => reject(request.error);
      request.onblocked = () => reject(new Error(`${name} eviction was blocked.`));
    })));
  });
  await page.goto(`app/books/${BOOK_ID}/chapters/001-the-arrival/paragraphs/001`);

  await expect(page.getByRole("status").filter({ hasText: "Local working copy downloaded and verified." })).toBeVisible({ timeout: 15000 });
  await expect(page.getByRole("button", { name: "Edit paragraph" })).toBeVisible();
  expect(network.blobDownloads).toHaveLength(seededFiles.length);
  expect(await readLocalFile(page)).toMatchObject({ text: expect.stringContaining(INITIAL_BODY), status: "clean", committed: false });
  expect(network.unexpected).toEqual([]);
});

// One test per route: a route that is slow or wrong is the one that fails, with its own budget, and the number of routes can grow without the whole loop running out of one timeout
// (53 contexts in a single test took 30-40 s on a runner and about 80 s on a machine three times slower, against the 90 s the test had).
const routeFamilies: Array<[string, string]> = [
  ["app", "BooksPage"],
  ["app/books", "BooksPage"],
  ["app/books/add", "AddBookPage"],
  ["app/chats", "AssistantChatsPage"],
  ["app/patch-notes", "PatchNotesPage"],
  ["app/autopilot", "AutopilotHubPage"],
  [`app/books/${BOOK_ID}`, "BookPage"],
  [`app/books/${BOOK_ID}/dashboard`, "BookDashboardPage"],
  [`app/books/${BOOK_ID}/autopilot`, "AutopilotPage"],
  [`app/books/${BOOK_ID}/director`, "DirectorPage"],
  [`app/books/${BOOK_ID}/assets`, "AssetGalleryPage"],
  [`app/books/${BOOK_ID}/reader`, "ReaderPreviewPage"],
  [`app/books/${BOOK_ID}/export`, "BookExportPage"],
  [`app/books/${BOOK_ID}/research`, "DeepResearchPage"],
  [`app/books/${BOOK_ID}/research/example-research`, "DeepResearchPage"],
  [`app/books/${BOOK_ID}/ghostwriters`, "GhostwritersPage"],
  [`app/books/${BOOK_ID}/evaluation-style`, "EvaluationStylePage"],
  [`app/books/${BOOK_ID}/simulated-readers`, "ReaderPersonasPage"],
  [`app/books/${BOOK_ID}/settings`, "BookSettingsPage"],
  [`app/books/${BOOK_ID}/audit`, "AuditPage"],
  [`app/books/${BOOK_ID}/canon/characters/example-character`, "CanonEntityPage"],
  [`app/books/${BOOK_ID}/chapters/001-the-arrival/workspace/draft`, "WorkspaceDocPage"],
  [`app/books/${BOOK_ID}/chapters/001-the-arrival/drafts`, "DraftStageRoute"],
  [`app/books/${BOOK_ID}/chapters/001-the-arrival/scripts`, "ScriptingChapterPage"],
  [`app/books/${BOOK_ID}/chapters/001-the-arrival/paragraphs/001/workspace/draft`, "WorkspaceDocPage"],
  [`app/books/${BOOK_ID}/chapters/001-the-arrival/reader-evaluations`, "ReaderEvaluationsPage"],
  [`app/books/${BOOK_ID}/chapters/001-the-arrival/paragraphs/001/reader-evaluations`, "ReaderEvaluationsPage"],
  [`app/books/${BOOK_ID}/chapters/001-the-arrival/audit`, "AuditPage"],
  [`app/books/${BOOK_ID}/chapters/001-the-arrival/paragraphs/001/audit`, "AuditPage"],
  [`app/books/${BOOK_ID}/chapters/001-the-arrival/paragraphs/001/split`, "ParagraphSplitPage"],
  [`app/books/${BOOK_ID}/chapters/001-the-arrival`, "ChapterPage"],
  [`app/books/${BOOK_ID}/chapters/001-the-arrival/paragraphs/001`, "ParagraphPage"],
  ["app/settings", "SettingsPage"],
  ["app/settings/ai-integrations", "SettingsPage"],
  ["app/settings/ai-router", "SettingsPage"],
  ["app/settings/deep-search", "SettingsPage"],
  ["app/settings/tools", "SettingsPage"],
  ["app/settings/github", "SettingsPage"],
  ["app/settings/speech", "SettingsPage"],
  ["app/settings/repository", "SettingsPage"],
  ["app/settings/server", "SettingsPage"],
  ["app/settings/costs", "SettingsPage"],
  ["app/reader-settings", "ReaderSettingsPage"],
  ["app/custom-actions", "CustomActionsPage"],
  ["app/migrate", "MigratePage"],
  ["app/costs", "CostsPage"],
  ["app/docs", "AppDocsIndexPage"],
  ["app/docs/dependency-security", "AppDocPage"],
  ["app/not-a-real-route", "AppNotFoundPage"],
];

for (const [route, componentName] of routeFamilies) {
  test(`authenticated route families survive direct navigation: ${route}`, async ({ page }) => {
    const network = installDeterministicNetworkMocks(page);
    await installSeed(page);
    await page.goto(route);
    await expect(page.locator(`[data-route-ready="${componentName}"]`), route).toBeAttached({ timeout: 15000 });
    if (route === "app/docs/dependency-security") await expect(page.getByRole("heading", { name: "Dependency security policy" }).first()).toBeVisible();
    await expect(page.getByRole("alert").filter({ hasText: "Load failed" })).toHaveCount(0);
    expect(network.unexpected, route).toEqual([]);
    // The working copy answers every read of a page: a file it does not hold is absent, and no page reads the contents of GitHub.
    expect(network.contentDownloads, route).toEqual([]);
  });
}

for (const route of ["app/books", `app/books/${BOOK_ID}`, `app/books/${BOOK_ID}/chapters/001-the-arrival`, `app/books/${BOOK_ID}/chapters/001-the-arrival/paragraphs/001`, "app/settings", "app/docs"]) {
  test(`authenticated route families survive refresh: ${route}`, async ({ page }) => {
    const network = installDeterministicNetworkMocks(page);
    await installSeed(page);
    await page.goto(route);
    await page.reload();
    await expect(page.locator("[data-route-ready]").last()).toBeAttached({ timeout: 15000 });
    await expect(page.getByRole("alert").filter({ hasText: "Load failed" })).toHaveCount(0);
    expect(network.unexpected, route).toEqual([]);
    expect(network.contentDownloads, route).toEqual([]);
  });
}

test("the automatic sync lists the branches of GitHub once when a linked book is opened, asks again with the ETag, and reads no content", async ({ page }) => {
  // The seeded settings are those of an older version ("Auto-fetch on open", no periodic check): the automatic sync runs on opening and on focus.
  const network = installDeterministicNetworkMocks(page);
  await installSeed(page);
  await page.goto(`app/books/${BOOK_ID}/chapters/001-the-arrival/paragraphs/001`);
  await expect(page.getByRole("button", { name: "Edit paragraph" })).toBeVisible({ timeout: 15_000 });
  await expect.poll(() => network.branchLists.length).toBe(1);
  await page.waitForTimeout(1500);
  expect(network.branchLists).toEqual([{ ifNoneMatch: undefined, status: 200 }]);
  // The branch did not move: nothing else is asked of it.
  expect(network.headRequests).toEqual([]);
  await page.reload();
  await expect(page.getByRole("button", { name: "Edit paragraph" })).toBeVisible({ timeout: 15_000 });
  await expect.poll(() => network.branchLists.length).toBe(2);
  expect(network.branchLists[1]).toEqual({ ifNoneMatch: 'W/"e2e-branches-head-test2"', status: 304 });
  expect(network.headRequests).toEqual([]);
  expect(network.blobDownloads).toEqual([]);
  expect(network.contentDownloads).toEqual([]);
  expect(network.unexpected).toEqual([]);
});

test("the branch switcher of the top bar makes a branch on this device in one action, the next sync publishes it, and the branches stay apart", async ({ page }) => {
  test.setTimeout(120_000);
  const network = installDeterministicNetworkMocks(page);
  await installSeed(page);
  await page.goto(`app/books/${BOOK_ID}/chapters/001-the-arrival/paragraphs/001`);
  await expect(page.getByRole("button", { name: "Edit paragraph" })).toBeVisible({ timeout: 15_000 });
  await expect.poll(() => network.branchLists.length).toBeGreaterThan(0);

  // The branch of the book is in the top bar, next to the sync pill; it opens the switcher, whose field has the focus.
  await page.getByRole("button", { name: /^Branch test2\./ }).click();
  const switcher = page.getByRole("dialog", { name: "Branches" });
  await expect(switcher).toBeVisible();
  await expect(switcher.getByRole("combobox", { name: "Find a branch" })).toBeFocused();
  await expect(switcher.getByRole("option", { name: /^test2/ })).toHaveAttribute("aria-current", "true");

  // A new branch is one action: a few words become its name; it is made on this device from what test2 has, and opens at once.
  await switcher.getByRole("textbox", { name: "Name of the new branch" }).fill("A darker ending");
  await expect(switcher.getByText("It will be called feature/a-darker-ending.")).toBeVisible();
  await switcher.getByRole("button", { name: "Create branch" }).click();
  await expect(switcher).toBeHidden();
  await expect(page.getByRole("status").filter({ hasText: "Created the branch feature/a-darker-ending" }).first()).toBeVisible();

  // The next sync (the branch was just opened) publishes it at the commit it started from: nothing is forced, and test2 is not touched.
  await expect.poll(() => network.otherRefs.get("feature/a-darker-ending"), { timeout: 15_000 }).toBe("head-test2");
  const branchButton = page.getByRole("button", { name: /^Branch feature\/a-darker-ending/ });
  await expect(branchButton).toBeVisible();
  await expect(branchButton).not.toHaveAccessibleName(/not published/, { timeout: 15_000 });
  const created = network.events.filter((event) => event.method === "POST" && /\/git\/refs$/.test(requestPath(event)));
  expect(created.map((event) => JSON.parse(event.body ?? "{}"))).toEqual([{ ref: "refs/heads/feature/a-darker-ending", sha: "head-test2" }]);
  expect(network.events.filter((event) => event.method === "PATCH" && /\/git\/refs\/heads\/test2$/.test(requestPath(event)))).toEqual([]);

  // The menu of the pill says what the automatic sync did, and when.
  await page.getByTestId("repository-pill").click();
  await expect(page.getByRole("menu").getByText(/^Last automatic sync (now|\d+ (second|minute)s? ago): (published the new branch|\d+ branch(?:es)? needs? attention)\.$/)).toBeVisible({ timeout: 15_000 });
  await page.keyboard.press("Escape");

  // Back to test2 from the keyboard; then the automatic sync of the book is switched off in the same place, and said plainly.
  await branchButton.click();
  await expect(switcher).toBeVisible();
  await switcher.getByRole("combobox", { name: "Find a branch" }).fill("test2");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: /^Branch test2\./ })).toBeVisible();
  await page.getByRole("button", { name: /^Branch test2\./ }).click();
  await switcher.getByRole("switch", { name: "Publish this book automatically every 5 minutes" }).click();
  await expect(switcher.getByRole("switch", { name: "Publish this book automatically every 5 minutes" })).toHaveAttribute("data-state", "unchecked");
  await page.keyboard.press("Escape");
  // Remote branch status still follows open/focus; only batched publishing was switched off.
  await expect(page.getByRole("button", { name: "Branch test2. Switch branch or create one" })).toBeVisible();
  expect(network.unexpected).toEqual([]);
});

test("a linked book offline works from its working copy, saves on this device and says what needs GitHub", async ({ page }) => {
  test.setTimeout(120_000);
  installDeterministicNetworkMocks(page);
  // The browser is offline: GitHub cannot be reached, and every request to it is recorded.
  const github: string[] = [];
  page.on("request", (request) => { if (request.url().startsWith("https://api.github.com/")) github.push(`${request.method()} ${request.url()}`); });
  await page.route("https://api.github.com/**", (route) => route.abort("internetdisconnected"));
  await page.addInitScript(() => { Object.defineProperty(Navigator.prototype, "onLine", { configurable: true, get: () => false }); });
  await installSeed(page);
  const rawError = /content read failed|REPOSITORY_[A-Z_]+|Failed to fetch|NetworkError|TypeError|Load failed|could not be reached|is not in the local working copy|HttpError|Push or discard|must be clean/i;
  const problems = async () => (await page.locator('[role="alert"], [role="status"]').allInnerTexts()).filter((text) => rawError.test(text));

  await page.goto(`app/books/${BOOK_ID}/chapters/001-the-arrival/paragraphs/001`);
  await page.getByRole("button", { name: "Edit paragraph" }).click();
  await page.getByRole("textbox", { name: "Start writing…" }).fill(EDITED_BODY);
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();

  const pill = page.getByRole("button", { name: /local changes?/ });
  await expect(pill).toBeVisible({ timeout: 15_000 });
  await pill.click();
  await expect(page.getByText("You are offline: fetch, pull and push resume when the connection is back.")).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Pull" })).toBeDisabled();
  await page.getByRole("button", { name: "Sync now" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Saved on this device. It will be synced with GitHub when you are back online." }).first()).toBeVisible();
  expect((await readLocalFile(page)).committed).toBe(true);

  for (const [route, component, text] of [
    [`app/books/${BOOK_ID}`, "BookPage"],
    [`app/books/${BOOK_ID}/audit`, "AuditPage", "No audit report yet"],
    [`app/books/${BOOK_ID}/chapters/001-the-arrival/audit`, "AuditPage", "No audit report yet"],
    [`app/books/${BOOK_ID}/reader`, "ReaderPreviewPage", "E2E edit: the gate remembered every name."],
    [`app/books/${BOOK_ID}/export`, "BookExportPage"],
    [`app/books/${BOOK_ID}/settings#github`, "BookSettingsPage", "You are offline: branches need GitHub."],
    [`app/books/${BOOK_ID}/chapters/001-the-arrival`, "ChapterPage"],
    [`app/books/${BOOK_ID}/chapters/001-the-arrival/paragraphs/001/workspace/draft`, "WorkspaceDocPage"],
  ] as Array<[string, string, string?]>) {
    await page.goto(route);
    await expect(page.locator(`[data-route-ready="${component}"]`), route).toBeAttached({ timeout: 15_000 });
    if (text) await expect(page.getByText(text).first(), route).toBeVisible({ timeout: 15_000 });
    await page.waitForTimeout(400);
    expect(await problems(), route).toEqual([]);
  }

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`app/books/${BOOK_ID}`);
  await page.locator("[data-tools-toggle]").click();
  await page.getByRole("button", { name: "Actions", exact: true }).click();
  await expect(page.getByText("You are offline: commit history and pull requests need GitHub.")).toBeVisible();
  expect(github).toEqual([]);
});

test("a GitHub book without a credential works from its working copy, saves as local commits and publishes them once GitHub is connected", async ({ page }) => {
  test.setTimeout(180_000);
  // No GitHub credential on this device (no token, no connection), and GitHub out of reach: every request to it is recorded and fails.
  const network = installDeterministicNetworkMocks(page, { credential: false });
  const github: string[] = [];
  page.on("request", (request) => { if (request.url().startsWith("https://api.github.com/")) github.push(`${request.method()} ${request.url()}`); });
  const blocked = (route: Route) => route.abort("internetdisconnected");
  await page.route("https://api.github.com/**", blocked);
  await installSeed(page, { credential: false });
  const rawError = /content read failed|REPOSITORY_[A-Z_]+|Failed to fetch|NetworkError|TypeError|Load failed|could not be reached|is not in the local working copy|HttpError|Bad credentials|No GitHub token configured|token is required|Push or discard|must be clean/i;
  const problems = async () => (await page.locator('[role="alert"], [role="status"]').allInnerTexts()).filter((text) => rawError.test(text));
  const book = `app/books/${BOOK_ID}`;
  const chapter = `${book}/chapters/001-the-arrival`;
  const paragraph = `${chapter}/paragraphs/001`;

  // Every page of the book opens from the working copy.
  for (const [route, component, text] of [
    [book, "BookPage"],
    [`${book}/dashboard`, "BookDashboardPage"],
    [`${book}/planning`, "OutlinePage"],
    [`${book}/autopilot`, "AutopilotPage"],
    [`${book}/autopilot/settings`, "AutopilotSettingsPage"],
    [`${book}/director`, "DirectorPage"],
    [`${book}/assets`, "AssetGalleryPage"],
    [`${book}/reader`, "ReaderPreviewPage", INITIAL_BODY],
    [`${book}/export`, "BookExportPage"],
    [`${book}/research`, "DeepResearchPage"],
    [`${book}/ghostwriters`, "GhostwritersPage"],
    [`${book}/evaluation-style`, "EvaluationStylePage"],
    [`${book}/simulated-readers`, "ReaderPersonasPage"],
    [`${book}/settings`, "BookSettingsPage"],
    [`${book}/audit`, "AuditPage", "No audit report yet"],
    [chapter, "ChapterPage"],
    [`${chapter}/workspace/draft`, "WorkspaceDocPage"],
    [`${chapter}/drafts`, "DraftStageRoute"],
    [`${chapter}/scripts`, "ScriptingChapterPage"],
    [`${chapter}/reader-evaluations`, "ReaderEvaluationsPage"],
    [`${chapter}/audit`, "AuditPage", "No audit report yet"],
    [paragraph, "ParagraphPage", INITIAL_BODY],
    [`${paragraph}/workspace/draft`, "WorkspaceDocPage"],
    [`${paragraph}/workspace/script`, "WorkspaceDocPage"],
    [`${paragraph}/reader-evaluations`, "ReaderEvaluationsPage"],
    [`${paragraph}/audit`, "AuditPage", "No audit report yet"],
    [`${paragraph}/split`, "ParagraphSplitPage"],
  ] as Array<[string, string, string?]>) {
    await page.goto(route);
    await expect(page.locator(`[data-route-ready="${component}"]`), route).toBeAttached({ timeout: 15_000 });
    if (text) await expect(page.getByText(text).first(), route).toBeVisible({ timeout: 15_000 });
    await page.waitForTimeout(400);
    expect(await problems(), route).toEqual([]);
  }
  // Export works without a credential: the button is there, not a warning about a token.
  await page.goto(`${book}/export`);
  await expect(page.locator('[data-route-ready="BookExportPage"]')).toBeAttached({ timeout: 15_000 });
  await expect(page.getByRole("main").getByRole("button", { name: "Export", exact: true })).toBeVisible({ timeout: 15_000 });

  // The GitHub tab offers the branch this device has and says that listing or making GitHub's needs GitHub; the Online reader tab cannot manage the reader.
  await page.goto(`${book}/settings#github`);
  const githubTab = page.getByRole("tabpanel", { name: "GitHub" });
  await expect(githubTab.getByText("This needs GitHub: connect GitHub to use it.").first()).toBeVisible({ timeout: 15_000 });
  await expect(githubTab.getByRole("button", { name: "Load remote branches" })).toBeDisabled();
  await expect(githubTab.getByRole("link", { name: "Connect GitHub" }).first()).toHaveAttribute("href", /\/app\/settings\/github$/);
  await page.getByRole("tab", { name: "Online reader" }).click();
  await expect(page.getByText("This book has no GitHub token, so its reader cannot be managed from here.")).toBeVisible({ timeout: 15_000 });

  // Saving works, and a sync saves the change as a local commit on this device.
  await page.goto(paragraph);
  await page.getByRole("button", { name: "Edit paragraph" }).click();
  await page.getByRole("textbox", { name: "Start writing…" }).fill(EDITED_BODY);
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: /local changes?/ }).click();
  await expect(page.getByText("This book has no GitHub credential on this device: it works here, and fetch, pull and push need GitHub. Connect GitHub to use them.")).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Fetch" })).toBeDisabled();
  await expect(page.getByRole("menuitem", { name: "Pull" })).toBeDisabled();
  await expect(page.getByRole("menuitem", { name: "Connect GitHub" })).toBeVisible();
  await page.getByRole("button", { name: "Sync now" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Saved on this device. Connect GitHub to sync it." }).first()).toBeVisible();
  expect(await readLocalFile(page)).toMatchObject({ committed: true, text: expect.stringContaining(EDITED_BODY) });

  // The repository status says what needs GitHub, and how to connect it.
  await page.reload();
  await page.getByRole("button", { name: /local commits?/ }).click();
  await page.getByRole("menuitem", { name: "View status" }).click();
  const status = page.getByRole("dialog");
  await expect(status.getByText(/This book has no GitHub credential on this device: you read, write and save it here, as local commits/)).toBeVisible();
  await expect(status.getByRole("link", { name: "Connect GitHub" })).toHaveAttribute("href", /\/app\/settings\/github$/);
  await page.keyboard.press("Escape");

  // The actions of the book: the commit history and the pull requests need GitHub, and the panel offers to connect it.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(book);
  await page.locator("[data-tools-toggle]").click();
  await page.getByRole("button", { name: "Actions", exact: true }).click();
  await expect(page.getByText("Commit history and pull requests need GitHub: connect GitHub to use them.")).toBeVisible();
  await expect(page.locator("#floating-tools").getByRole("link", { name: "Connect GitHub" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Commits", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "PRs", exact: true })).toHaveCount(0);
  expect(github).toEqual([]);

  // GitHub is connected: the author adds a token in the GitHub settings, and the next sync publishes what was saved without it.
  await page.unroute("https://api.github.com/**", blocked);
  network.setCredential(true);
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto("app/settings/github");
  await page.locator("#default-token").fill("e2e-github-token");
  // Within the app, as the author goes back to the book: the token typed above is in the settings of this session.
  await page.evaluate((path) => { window.history.pushState({}, "", path); window.dispatchEvent(new PopStateEvent("popstate")); }, new URL(paragraph, baseURL).pathname);
  await expect(page.getByRole("button", { name: "Edit paragraph" })).toBeVisible({ timeout: 15_000 });
  await page.getByRole("button", { name: /local commits?/ }).click();
  await page.getByRole("button", { name: "Sync now" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Sync complete:" }).first()).toBeVisible({ timeout: 15_000 });
  const pushed = network.events.find((event) => event.method === "POST" && /\/git\/blobs$/.test(requestPath(event)));
  expect(JSON.parse(pushed?.body ?? "{}").content).toContain(EDITED_BODY);
  expect(network.events.filter((event) => event.method === "PATCH" && /\/git\/refs\/heads\/test2$/.test(requestPath(event)))).toHaveLength(1);
  expect(await readLocalFile(page)).toMatchObject({ status: "clean", committed: false, text: expect.stringContaining(EDITED_BODY) });
  expect(network.unexpected.filter((request) => request.url.startsWith("https://api.github.com/"))).toEqual([]);
});

test("a GitHub book never downloaded on this device, without a credential, says so plainly and offers to connect GitHub", async ({ page }) => {
  installDeterministicNetworkMocks(page, { credential: false });
  const github: string[] = [];
  page.on("request", (request) => { if (request.url().startsWith("https://api.github.com/")) github.push(`${request.method()} ${request.url()}`); });
  await page.route("https://api.github.com/**", (route) => route.abort("internetdisconnected"));
  await installSeed(page, { credential: false, workingCopy: false });

  await page.goto(`app/books/${BOOK_ID}`);
  const alert = page.getByRole("alert").filter({ hasText: "This book is not on this device yet: connect GitHub to download it." });
  await expect(alert).toBeVisible({ timeout: 15_000 });
  await alert.getByRole("link", { name: "Connect GitHub" }).click();
  await expect(page).toHaveURL(/\/app\/settings\/github$/);
  expect(github).toEqual([]);
});

test("loads the Copilot panel only after its launcher is used", async ({ page }) => {
  const network = installDeterministicNetworkMocks(page);
  await installSeed(page);
  const scripts: string[] = [];
  page.on("response", (response) => { if (/AssistantPanel-[^/]+\.js$/.test(response.url())) scripts.push(response.url()); });
  await page.goto("app/books");
  await expect(page.getByRole("button", { name: "Copilot" })).toBeVisible();
  expect(scripts).toEqual([]);
  await page.getByRole("button", { name: "Copilot" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  expect(scripts).toHaveLength(1);
  expect(network.unexpected).toEqual([]);
});

test("refreshes from cached settings and IndexedDB while the cloud settings request is stalled", async ({ page }) => {
  const network = installDeterministicNetworkMocks(page);
  await installSeed(page);
  await page.goto("app/books");
  await expect(page.locator('[data-route-ready="BooksPage"]')).toBeAttached();
  network.setSettingsStalled(true);
  await page.evaluate(() => {
    for (let index = sessionStorage.length - 1; index >= 0; index -= 1) {
      const key = sessionStorage.key(index);
      if (key?.startsWith("narrarium-settings-credentials-v1:")) sessionStorage.removeItem(key);
    }
  });
  network.blobDownloads.length = 0;
  network.contentDownloads.length = 0;
  // Only the requests of the document that is opened now count: one of the page that is left would end with the navigation.
  const heldBefore = network.stalledSettingsRequests.length;
  await page.goto(`app/books/${BOOK_ID}/chapters/001-the-arrival/paragraphs/001`, { waitUntil: "domcontentloaded" });
  await expect(page.getByRole("button", { name: "Edit paragraph" })).toBeVisible({ timeout: 15_000 });
  await page.getByRole("button", { name: "Edit paragraph" }).click();
  await expect(page.getByRole("textbox", { name: "Start writing…" })).toHaveValue(`${INITIAL_BODY}\n`, { timeout: 15_000 });
  // The page did not wait for the settings of the account: nothing answers that request and the app has no deadline of its own for it, so one that was made is still unanswered now
  // (not given up, not failed). That is what «while the request is stalled» says, and it does not depend on how fast the machine is.
  for (const request of network.stalledSettingsRequests.slice(heldBefore)) expect(request.failure(), `${request.url()} was given up before the page was ready`).toBeNull();
  expect(network.blobDownloads).toEqual([]);
  expect(network.contentDownloads).toEqual([]);
  expect(network.unexpected).toEqual([]);
});
