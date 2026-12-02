import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { expect, test, type Page, type Route } from "@playwright/test";
import { openApp, seed, settingsOf } from "./helpers/autopilot";
import { contrast, horizontalOverflow, setTheme } from "./helpers/review-view";

// The account data on GitHub across versions (#129): narrarium.settings (stubbed: commits, trees and blobs in memory, the branch moved by a fast-forward
// only) holds what another version of Narrarium wrote. What an earlier version wrote is read and taken without «does not match its checksum», and the next
// change is written with the hash of what is written (checked here on the stored files, apart from the app); what a newer version wrote is left as it is,
// and the card says which version wrote it and how to update; a damaged copy is read again and replaced from this device only once that is confirmed.

test.use({ serviceWorkers: "block" });

const FIXTURES = resolve(__dirname, "..", "src", "narrarium-site", "test-browser", "fixtures", "account-sync");
const OWNER = "writer";
const APP_VERSION = (JSON.parse(readFileSync(resolve(__dirname, "..", "src", "narrarium-site", "package.json"), "utf8")) as { version: string }).version;
const CORS = { "access-control-allow-origin": "*", "access-control-expose-headers": "link, x-ratelimit-remaining, x-ratelimit-reset" };

function filesUnder(directory: string, prefix = ""): Map<string, string> {
  const files = new Map<string, string>();
  for (const entry of readdirSync(join(directory, prefix), { withFileTypes: true }).sort((left, right) => (left.name < right.name ? -1 : 1))) {
    const path = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) for (const [inner, content] of filesUnder(directory, path)) files.set(inner, content);
    else files.set(path, readFileSync(join(directory, path), "utf8"));
  }
  return files;
}

/** The writer's canonical JSON, written again here: keys sorted, `undefined` left out. */
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).filter(([, entry]) => entry !== undefined).sort(([left], [right]) => left.localeCompare(right)).map(([key, entry]) => [key, canonical(entry)]));
}

/** The account data as the stored files hold it, put back together the way the writer split it, and its SHA-256. */
function storedContentHash(files: ReadonlyMap<string, string>): string {
  const json = (path: string) => JSON.parse(files.get(path)!);
  const chats = [...files].filter(([path]) => /^chats\/[^/]+\.json$/.test(path)).map(([path, content]) => {
    const id = path.slice("chats/".length, -".json".length);
    const segments = [...files].filter(([segment]) => segment.startsWith(`chat-segments/${id}/`)).sort(([left], [right]) => (left < right ? -1 : 1)).map(([, segment]) => JSON.parse(segment));
    return { ...JSON.parse(content), losslessSegments: segments };
  }).sort((left, right) => left.id.localeCompare(right.id));
  const data = { schemaVersion: 1, settings: { ...json("settings.json"), books: json("books.json") }, costs: json("costs.json"), clipboard: json("clipboard.json"), chats };
  return createHash("sha256").update(JSON.stringify(canonical(data))).digest("hex");
}

/** The files the 0.148.0 writer left, with the manifest changed by `change` (its hash is of the data only). */
function repositoryWith(change: (manifest: Record<string, unknown>) => Record<string, unknown>, files = filesUnder(join(FIXTURES, "0.148.0", "github"))): Map<string, string> {
  files.set("manifest.json", `${JSON.stringify(change(JSON.parse(files.get("manifest.json")!)), null, 2)}\n`);
  return files;
}

/** narrarium.settings as GitHub's Git database API serves it, starting from the files an earlier version wrote. */
function accountRepository(initial: ReadonlyMap<string, string>) {
  let sequence = 0;
  const blobs = new Map<string, string>();
  const trees = new Map<string, Map<string, string>>();
  const commits = new Map<string, { tree: string; parents: string[] }>();
  const writes: string[] = [];
  const others: string[] = [];
  const next = () => (++sequence).toString(16).padStart(40, "0");
  const tree = new Map<string, string>();
  for (const [path, content] of initial) { const sha = next(); blobs.set(sha, Buffer.from(content, "utf8").toString("base64")); tree.set(path, sha); }
  const firstTree = next();
  trees.set(firstTree, tree);
  let head = next();
  commits.set(head, { tree: firstTree, parents: [] });
  const treeOf = (sha: string) => trees.get(commits.get(sha)?.tree ?? sha);

  async function handle(route: Route): Promise<void> {
    const request = route.request();
    const method = request.method();
    const pathname = decodeURIComponent(new URL(request.url()).pathname);
    const json = (data: unknown, status = 200) => route.fulfill({ status, json: data, headers: CORS });
    if (method === "OPTIONS") return route.fulfill({ status: 204, headers: { ...CORS, "access-control-allow-headers": "*", "access-control-allow-methods": "*" } });
    const body = method === "GET" ? undefined : request.postDataJSON() as Record<string, unknown>;
    const match = new RegExp(`^/repos/${OWNER}/narrarium\\.settings(/.*)?$`).exec(pathname);
    if (!match) { others.push(`${method} ${pathname}`); return json({ message: "Not Found" }, 404); }
    const rest = match[1] ?? "";
    if (rest === "" && method === "GET") return json({ name: "narrarium.settings", full_name: `${OWNER}/narrarium.settings`, private: true, default_branch: "main", owner: { login: OWNER } });
    if (/^\/git\/refs?\/heads\/main$/.test(rest) && method === "GET") return json({ ref: "refs/heads/main", object: { type: "commit", sha: head } });
    if (/^\/git\/refs\/heads\/main$/.test(rest) && method === "PATCH") {
      const sha = String(body?.sha);
      if (!commits.get(sha)?.parents.includes(head)) return json({ message: "Update is not a fast forward" }, 422);
      head = sha;
      writes.push(sha);
      return json({ ref: "refs/heads/main", object: { type: "commit", sha } });
    }
    const object = /^\/git\/(trees|blobs|commits)\/([0-9a-f]+)$/.exec(rest);
    if (object && method === "GET") {
      const [, kind, sha] = object;
      if (kind === "trees") return json({ sha, truncated: false, tree: [...(treeOf(sha) ?? [])].map(([path, blob]) => ({ path, mode: "100644", type: "blob", sha: blob })) });
      if (kind === "blobs") return json({ sha, content: blobs.get(sha), encoding: "base64" });
      return json({ sha, tree: { sha: commits.get(sha)?.tree }, parents: (commits.get(sha)?.parents ?? []).map((parent) => ({ sha: parent })) });
    }
    if (rest === "/git/blobs" && method === "POST") { const sha = next(); blobs.set(sha, String(body?.content)); return json({ sha }, 201); }
    if (rest === "/git/trees" && method === "POST") {
      const created = new Map(typeof body?.base_tree === "string" ? trees.get(body.base_tree) : []);
      for (const entry of body?.tree as Array<{ path: string; sha: string | null }>) { if (entry.sha === null) created.delete(entry.path); else created.set(entry.path, entry.sha); }
      const sha = next();
      trees.set(sha, created);
      return json({ sha }, 201);
    }
    if (rest === "/git/commits" && method === "POST") { const sha = next(); commits.set(sha, { tree: String(body?.tree), parents: body?.parents as string[] }); return json({ sha }, 201); }
    others.push(`${method} ${pathname}`);
    return json({ message: "Not Found" }, 404);
  }

  return {
    handle,
    writes: () => writes.length,
    others,
    files: () => new Map([...(treeOf(head) ?? [])].map(([path, sha]) => [path, Buffer.from(blobs.get(sha)!, "base64").toString("utf8")])),
  };
}

/** What this device keeps of the account: the snapshot it holds, its books and clipboard, and how the sync of GitHub stands. */
const localAccount = (page: Page) => page.evaluate(() => new Promise<{ snapshotId: string; books: string[]; clipboard: string[]; github: { status: string; errorKind?: string; writerVersion?: string; lastSuccessfulSyncAtUtc?: string } }>((done, fail) => {
  const request = indexedDB.open("narrarium-local-account");
  request.onerror = () => fail(request.error);
  request.onsuccess = () => {
    const db = request.result;
    const transaction = db.transaction(["meta", "core", "deviceConfiguration"], "readonly");
    const meta = transaction.objectStore("meta").get("current");
    const core = transaction.objectStore("core").get("current");
    const device = transaction.objectStore("deviceConfiguration").get("current");
    transaction.oncomplete = () => {
      db.close();
      done({ snapshotId: meta.result?.manifest.snapshotId, books: (core.result?.settings.books ?? []).map((book: { name: string }) => book.name), clipboard: (core.result?.clipboard ?? []).map((entry: { text: string }) => entry.text), github: device.result?.value.github.replica });
    };
  };
}));

/** «Sync now» for GitHub from the sync menu of the header, and the end of that sync (a new successful one, or a failure). */
async function syncGitHubNow(page: Page): Promise<void> {
  const before = (await localAccount(page)).github.lastSuccessfulSyncAtUtc;
  await page.locator("[data-sync-state]").click();
  // «Sync now: GitHub», in the language of the account's settings (the copy taken is in Italian).
  await page.getByRole("menuitem", { name: /: GitHub$/ }).click();
  await expect.poll(async () => { const { github } = await localAccount(page); return github.status === "error" || (github.status === "idle" && github.lastSuccessfulSyncAtUtc !== before); }, { timeout: 30_000 }).toBe(true);
  await expect(page.getByRole("menu").getByText(/does not match|non corrispond/i)).toHaveCount(0);
  await page.keyboard.press("Escape");
}

test("account data an earlier version wrote on GitHub is read and taken, and the next change is written with the hash of what is written", async ({ page }) => {
  test.setTimeout(120_000);
  const earlier = filesUnder(join(FIXTURES, "0.136.0", "github"));
  const repository = accountRepository(earlier);
  await page.route("https://api.github.com/**", (route) => repository.handle(route));
  await page.addInitScript(() => localStorage.setItem("narrarium-onboarding-completed", "1"));
  await seed(page, settingsOf("http://127.0.0.1:9/v1", []), [], { githubApp: { token: "ghu_e2e_account_sync", login: OWNER, accountSync: true } });
  await openApp(page);
  await page.goto("app/account-sync", { waitUntil: "domcontentloaded" });

  // The sync that runs when the app opens reads the copy on GitHub and takes it as it is.
  await expect.poll(async () => (await localAccount(page)).snapshotId, { timeout: 30_000 }).toBe(JSON.parse(earlier.get("manifest.json")!).snapshotId);
  await expect.poll(async () => (await localAccount(page)).github.status, { timeout: 30_000 }).toBe("idle");
  const taken = await localAccount(page);
  expect(taken.books).toEqual(["Il romanzo", "Quaderno"]);
  expect(taken.github.errorKind).toBeUndefined();
  expect(repository.writes(), "nothing to write: this device had nothing newer").toBe(0);
  await expect(page.getByText(/does not match|non corrispond/i)).toHaveCount(0);
  await expect(page.getByRole("dialog"), "no question about which copy to keep").toHaveCount(0);

  // Checking again finds the same copy: nothing to ask, nothing to write.
  await syncGitHubNow(page);
  expect((await localAccount(page)).github).toMatchObject({ status: "idle" });
  expect((await localAccount(page)).github.errorKind).toBeUndefined();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(repository.writes()).toBe(0);

  // This device changes something (a text it copies goes to the account's clipboard): the automatic sync writes it.
  const heading = page.getByRole("heading", { level: 1 }).first();
  const copied = (await heading.innerText()).trim();
  await heading.evaluate((element) => { const range = document.createRange(); range.selectNodeContents(element); const selection = getSelection()!; selection.removeAllRanges(); selection.addRange(range); });
  await heading.click({ button: "right" });
  // The context menu is a real menu: its entries are menu items (keyboard and touch reach them too).
  await page.getByRole("menuitem", { name: /^(Copy|Copia)$/ }).click();
  await expect.poll(() => repository.writes(), { timeout: 30_000 }).toBe(1);
  await expect.poll(async () => (await localAccount(page)).github.status, { timeout: 30_000 }).toBe("idle");

  const stored = repository.files();
  const manifest = JSON.parse(stored.get("manifest.json")!);
  expect(manifest.contentHash, "the published hash is the hash of the published files").toBe(storedContentHash(stored));
  expect(manifest.snapshotId).toBe((await localAccount(page)).snapshotId);
  expect(JSON.parse(stored.get("clipboard.json")!).map((entry: { text: string }) => entry.text), "the new text first, then the one the earlier version kept").toEqual([copied, "Una frase da ricordare"]);
  expect(JSON.parse(stored.get("books.json")!).map((book: { name: string }) => book.name)).toEqual(["Il romanzo", "Quaderno"]);

  // What it wrote is read back as it is: one more check writes nothing and asks nothing.
  await syncGitHubNow(page);
  expect((await localAccount(page)).github).toMatchObject({ status: "idle" });
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(repository.writes()).toBe(1);
  expect(repository.others.filter((request) => !request.startsWith("GET ")), "nothing written to GitHub but the account repository").toEqual([]);
});

async function openWith(page: Page, repository: ReturnType<typeof accountRepository>): Promise<void> {
  await page.route("https://api.github.com/**", (route) => repository.handle(route));
  await page.addInitScript(() => localStorage.setItem("narrarium-onboarding-completed", "1"));
  await seed(page, settingsOf("http://127.0.0.1:9/v1", []), [], { githubApp: { token: "ghu_e2e_account_sync", login: OWNER, accountSync: true } });
  await openApp(page);
  await page.goto("app/account-sync", { waitUntil: "domcontentloaded" });
}

test("account data a newer version wrote on GitHub are left as they are, and the card says which version wrote them and how to update", async ({ page }) => {
  test.setTimeout(120_000);
  const repository = accountRepository(repositoryWith((manifest) => ({ ...manifest, writerVersion: "9.0.0" })));
  await openWith(page, repository);

  // The sync that runs when the app opens finds a copy written by Narrarium 9.0.0: neither taken nor written over.
  await expect.poll(async () => (await localAccount(page)).github.errorKind, { timeout: 30_000 }).toBe("newer-version");
  const local = await localAccount(page);
  expect(local.github).toMatchObject({ status: "error", writerVersion: "9.0.0" });
  expect(local.books, "nothing taken").toEqual([]);
  expect(repository.writes(), "nothing written over").toBe(0);
  await expect(page.getByRole("dialog")).toHaveCount(0);

  const panel = page.getByTestId("newer-version");
  await expect(panel.getByRole("heading", { name: "GitHub has data from a newer version of Narrarium" })).toBeVisible();
  await expect(panel).toContainText(`The copy on GitHub was saved by Narrarium 9.0.0; this device runs Narrarium ${APP_VERSION}.`);
  await expect(panel).toContainText("close every Narrarium tab and open Narrarium again");
  await expect(page.getByText(/newer than this app/), "the English message of the error stays out of sight").toHaveCount(0);
  for (const theme of ["light", "dark"] as const) {
    await setTheme(page, theme);
    for (const text of await panel.locator("h4, p").all()) expect(await contrast(text), `${theme}: ${await text.innerText()}`).toBeGreaterThanOrEqual(4.5);
  }
  await setTheme(page, "light");

  // On a phone the card fits the screen.
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(panel).toBeVisible();
  expect(await horizontalOverflow(page.locator("main").first())).toBeLessThanOrEqual(0);

  // The sync menu of the header says it in words.
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.locator("[data-sync-state]").click();
  const github = page.getByRole("group", { name: "GitHub" });
  await expect(github).toContainText("A newer version of Narrarium saved the data on GitHub: update the app to sync them.");
  await expect(github.getByText(/newer than this app/)).toHaveCount(0);
  await page.keyboard.press("Escape");

  // Checking again by hand asks GitHub again, and still writes nothing.
  const card = page.getByTestId("newer-version").locator("xpath=ancestor::div[contains(@class,'bg-card')][1]");
  await card.getByRole("button", { name: "Check now" }).click();
  await expect.poll(async () => (await localAccount(page)).github.errorKind, { timeout: 30_000 }).toBe("newer-version");
  expect(repository.writes()).toBe(0);
});

test("a damaged copy on GitHub is read again, and replaced with the data of this device only once that is confirmed", async ({ page }) => {
  test.setTimeout(120_000);
  const files = filesUnder(join(FIXTURES, "0.148.0", "github"));
  files.set("books.json", files.get("books.json")!.replace("Il romanzo", "Un altro romanzo"));
  const repository = accountRepository(files);
  await openWith(page, repository);

  await expect.poll(async () => (await localAccount(page)).github.errorKind, { timeout: 30_000 }).toBe("hash-mismatch");
  const panel = page.getByTestId("damaged-copy");
  await expect(panel.getByRole("heading", { name: "The copy on GitHub is damaged" })).toBeVisible();
  await expect(panel.getByRole("button", { name: "Sync again" })).toHaveAccessibleDescription(/Reads the copy on GitHub again/);
  for (const theme of ["light", "dark"] as const) {
    await setTheme(page, theme);
    for (const text of await panel.locator("h4, p:visible, summary").all()) expect(await contrast(text), `${theme}: ${await text.innerText()}`).toBeGreaterThanOrEqual(4.5);
  }
  await setTheme(page, "light");

  // «Sync again» reads it again: still damaged, nothing taken, nothing written.
  await panel.getByRole("button", { name: "Sync again" }).click();
  await expect.poll(async () => (await localAccount(page)).github.status, { timeout: 30_000 }).toBe("error");
  expect((await localAccount(page)).books).toEqual([]);
  expect(repository.writes()).toBe(0);

  // «Repair from this device…» asks first: closing the question writes nothing.
  await page.getByTestId("damaged-copy").getByRole("button", { name: "Repair from this device…" }).click();
  const question = page.getByRole("dialog", { name: "Replace the copy on GitHub?" });
  await expect(question).toContainText("The damaged copy stays in the history of the narrarium.settings repository on GitHub.");
  await question.getByRole("button", { name: "Cancel" }).click();
  await expect(question).toHaveCount(0);
  expect(repository.writes()).toBe(0);

  await page.getByTestId("damaged-copy").getByRole("button", { name: "Repair from this device…" }).click();
  await page.getByRole("dialog", { name: "Replace the copy on GitHub?" }).getByRole("button", { name: "Replace with this device's data" }).click();
  await expect(page.getByRole("status").filter({ hasText: "The copy on GitHub now holds the data of this device." })).toBeVisible({ timeout: 30_000 });
  expect(repository.writes()).toBe(1);
  const stored = repository.files();
  const manifest = JSON.parse(stored.get("manifest.json")!);
  expect(manifest.contentHash, "the new copy matches its checksum").toBe(storedContentHash(stored));
  expect(manifest.writerVersion).toBe(APP_VERSION);
  await expect.poll(async () => (await localAccount(page)).github.status, { timeout: 30_000 }).toBe("idle");
  await expect(page.getByTestId("damaged-copy")).toHaveCount(0);
});
