import { expect, test, type Page } from "@playwright/test";
import { bookFiles, filesUnder, openApp, seed, settingsOf, type SeedBook } from "./helpers/autopilot";
import { startPersonalServer, type TestPersonalServer } from "./helpers/personal-server";
import { startLinkProxy, type LinkProxy } from "./helpers/link-proxy";
import { runStatus, serverPaths, slowAi, startRunOnServer, stopRunOnServer } from "./helpers/server-run";

// The owner's phone sleeps while a book runs on the personal server: the network drops the live connection without a word, and the page wakes up later. The page used to go
// on showing the run as it was left, for a minute or more; it must notice by itself when it is shown again, say it is reconnecting, and
// bring the run up to date. The server is a real one (in this process); between it and the page there is a proxy that cuts the connection the way a sleeping network does
// (nothing is closed, nothing arrives). A headless page is never hidden or frozen by itself, so the specs say it with the events a phone's browser sends.

test.use({ serviceWorkers: "block" });
test.setTimeout(150_000);

/** What the page says while it has no live connection: that it is reconnecting, or that the server cannot be reached. */
const NO_CONNECTION = /Reconnecting to your personal server|not reachable right now/;
const BOOK = { id: "book-glass", repo: "e2e-glass", name: "The Glass Harbor" };
let server: TestPersonalServer;
let proxy: LinkProxy;

test.beforeEach(async () => {
  // The spec of the short pause counts connections over a few seconds: the run must still be going at its end (a run that finishes meanwhile makes the page connect again, rightly), so its calls are slower.
  const delay = test.info().title.startsWith("a short pause") ? 2_500 : 700;
  server = await startPersonalServer({ ai: await slowAi(delay, 1) });
  proxy = await startLinkProxy(server.url);
});

test.afterEach(async () => {
  await stopRunOnServer(server, BOOK.id);
  await proxy.close();
  await server.close();
});

/** The app open on the autopilot of a book that runs on the server, reached through the proxy. */
async function openRunning(page: Page): Promise<() => Promise<string>> {
  await startRunOnServer(server, BOOK.id, BOOK.name, 1);
  const books: SeedBook[] = [{ ...BOOK, files: await bookFiles("A harbor town built on glass hides a lie that the tide will tell.", 1) }];
  const settings = settingsOf("http://127.0.0.1:1", books);
  settings.personalServer = { ...server.pairing, url: proxy.url };
  settings.books = settings.books.map((book: Record<string, unknown>) => ({ ...book, autopilotHost: "server" }));
  await seed(page, settings, books);
  await openApp(page);
  await page.goto(`app/books/${BOOK.id}/autopilot`, { waitUntil: "domcontentloaded" });
  const text = async () => (await page.locator("main").innerText()).replace(/\n+/g, " | ");
  await expect.poll(text, { timeout: 30_000 }).toContain("Running");
  return text;
}

/** What a page does when the phone's screen locks and unlocks: the browser says it is hidden, then visible again (a headless page never does it by itself). */
const show = (page: Page, visible: boolean) => page.evaluate((value) => {
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => (value ? "visible" : "hidden") });
  Object.defineProperty(document, "hidden", { configurable: true, get: () => !value });
  document.dispatchEvent(new Event("visibilitychange"));
}, visible);

test("the phone sleeps while the book runs: the live view catches up by itself when the page wakes, without a refresh", async ({ page }) => {
  const text = await openRunning(page);
  // The launcher of the live panel is the page's other witness of the run: it says how many autopilots are running.
  const launcher = page.getByRole("button", { name: /^Show what the autopilot is doing/ });
  await expect(launcher).toHaveAccessibleName(/1 autopilot running \(The Glass Harbor\)/);

  // A download of the run's state is in flight when the connection dies: the request goes out and nothing comes back, as when the network drops it. (The runtime keeps the downloads of a
  // book one at a time, and a request that nobody answers gives up only after a minute: the one that the reconnection asks for must not wait behind it.)
  proxy.swallowNext(/^GET \/api\/v1\/books\/book-glass\/autopilot /);
  await expect.poll(() => proxy.swallowed, { timeout: 30_000, message: "a download of the run's state is in flight" }).toBe(1);
  const connected = proxy.connections;
  await show(page, false);
  proxy.cut();
  const cutAt = Date.now();
  // The server goes on with the book while the page is away: it finishes.
  await expect.poll(() => runStatus(server, BOOK.id), { timeout: 60_000 }).toBe("completed");
  // The page sleeps for as long as it takes to be sure that nothing came: more than the longest silence of a live connection (a heartbeat comes every 15 seconds).
  await new Promise((resolve) => setTimeout(resolve, Math.max(0, 25_000 - (Date.now() - cutAt))));

  await show(page, true);

  // What the page must reach is observable: the run as the server has it, on a new connection. How long it takes is up to the machine; the deadline is far from what is expected (a few
  // seconds) and well under the minute that the request nobody answers takes to give up, which is the time it took when the download that replaces it waited behind it.
  await expect.poll(text, { timeout: 25_000, message: "the page shows the run as the server has it" }).toContain("Completed");
  // The state of the book, downloaded after the connection came back: the step that was shown is gone, and the chapters the run approved are counted.
  await expect.poll(text, { timeout: 25_000, message: "the page shows the state of the book as the server has it" }).toContain("Chapters approved | 1/1");
  expect(proxy.connections, "the page connected again").toBeGreaterThan(connected);
  await expect(launcher).not.toHaveAccessibleName(/autopilot running/);
});

test("a sync whose request the network dropped does not hold the book: when the phone wakes, the files the server wrote arrive without anybody asking", async ({ page }) => {
  await openRunning(page);
  // The sync that follows a step of the server is in flight when the connection dies: its request for the list of the files goes out and nothing comes back, as when the network drops it.
  // (A sync holds the book while it waits, and the one that the reconnection asks for finds the book busy and gives way: until the client's minute is over, nothing syncs.)
  proxy.swallowNext(/^GET \/api\/v1\/books\/book-glass\/manifest /);
  await expect.poll(() => proxy.swallowed, { timeout: 30_000, message: "a sync is in flight" }).toBe(1);
  await show(page, false);
  proxy.cut();
  const cutAt = Date.now();
  // The server goes on with the book while the page is away: it finishes, and writes its chapters.
  await expect.poll(() => runStatus(server, BOOK.id), { timeout: 60_000 }).toBe("completed");
  await new Promise((resolve) => setTimeout(resolve, Math.max(0, 25_000 - (Date.now() - cutAt))));

  await show(page, true);

  // What the page must reach is observable: the chapters of the server in this browser, brought by a sync that nobody asked for. The deadline is far from what is expected (a few seconds)
  // and well under the minute that the request nobody answers takes to give up.
  const written = await serverPaths(server, BOOK.id, "chapters/");
  expect(written.length, "the server wrote its chapters").toBeGreaterThan(0);
  await expect.poll(async () => (await filesUnder(page, BOOK.repo, "chapters/")).map((file) => file.path).sort(), { timeout: 25_000, message: "the chapters of the server arrive in this browser" }).toEqual(written);
});

test("the network comes back after the page woke up: it connects again at once, without waiting for the end of its pause", async ({ page, context }) => {
  const text = await openRunning(page);
  const connected = proxy.connections;
  await show(page, false);
  proxy.cut();
  proxy.down();
  await context.setOffline(true);
  await new Promise((resolve) => setTimeout(resolve, 11_000));
  await show(page, true);
  // While the server cannot be reached the page says so, and says it is trying again.
  await expect.poll(text, { timeout: 30_000, message: "the page says it has no connection" }).toMatch(NO_CONNECTION);

  // Let the failed attempts grow the pause between them, then the network is back.
  await new Promise((resolve) => setTimeout(resolve, 9_000));
  proxy.up();
  await context.setOffline(false);

  // What the page must reach is observable: a new connection, the run on the screen, and no word of a connection that is away. How long it takes is up to the machine: the first request may be
  // sent on one of the connections the network dropped, and waits for the page's own limit (four seconds) before it is made again on a new one.
  await expect.poll(() => proxy.connections, { timeout: 30_000, message: "the page connects again" }).toBeGreaterThan(connected);
  await expect.poll(text, { timeout: 30_000 }).toMatch(/Completed|Running/);
  await expect.poll(text, { timeout: 30_000 }).not.toMatch(NO_CONNECTION);
});

test("a short pause of the page does not cost a new connection", async ({ page }) => {
  await openRunning(page);
  const connected = proxy.connections;
  await show(page, false);
  await page.waitForTimeout(2_000);
  await show(page, true);
  await page.waitForTimeout(3_000);
  expect(proxy.connections).toBe(connected);
});
