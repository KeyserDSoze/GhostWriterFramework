import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { bookFiles, openApp, seed, settingsOf, type SeedBook } from "./helpers/autopilot";
import { startPersonalServer, type TestPersonalServer } from "./helpers/personal-server";
import { startLinkProxy, type LinkProxy } from "./helpers/link-proxy";
import { runStatus, slowAi, startRunOnServer, stopRunOnServer } from "./helpers/server-run";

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
  server = await startPersonalServer({ ai: await slowAi(700, 1) });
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

async function freeze(context: BrowserContext, page: Page, state: "frozen" | "active") {
  const session = await context.newCDPSession(page);
  await session.send("Page.enable");
  await session.send("Page.setWebLifecycleState", { state });
}

test("the phone sleeps while the book runs: the live view catches up by itself when the page wakes, without a refresh", async ({ page, context }) => {
  const text = await openRunning(page);
  // The launcher of the live panel is the page's other witness of the run: it says how many autopilots are running.
  const launcher = page.getByRole("button", { name: /^Show what the autopilot is doing/ });
  await expect(launcher).toHaveAccessibleName(/1 autopilot running \(The Glass Harbor\)/);
  const connected = proxy.connections;
  await show(page, false);
  proxy.cut();
  const cutAt = Date.now();
  await freeze(context, page, "frozen");
  // The server goes on with the book while the page is away: it finishes.
  await expect.poll(() => runStatus(server, BOOK.id), { timeout: 60_000 }).toBe("completed");
  await new Promise((resolve) => setTimeout(resolve, Math.max(0, 25_000 - (Date.now() - cutAt))));

  await freeze(context, page, "active");
  await show(page, true);

  // It does not wait for the heartbeat limit to notice, and it does not need a refresh: a new connection (the first request may be sent on one of the connections the
  // network dropped, and waits for the page's own limit of four seconds), and the run as the server has it.
  await expect.poll(() => proxy.connections, { timeout: 9_000 }).toBeGreaterThan(connected);
  await expect.poll(text, { timeout: 8_000 }).toContain("Completed");
  await expect(launcher).not.toHaveAccessibleName(/autopilot running/);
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
  await expect.poll(text, { timeout: 6_000 }).toMatch(NO_CONNECTION);

  // Let the failed attempts grow the pause between them, then the network is back.
  await new Promise((resolve) => setTimeout(resolve, 9_000));
  proxy.up();
  await context.setOffline(false);

  // The first request may be sent on one of the connections the network dropped, and waits for the page's own limit (four seconds) before it is made again on a new one.
  await expect.poll(() => proxy.connections, { timeout: 9_000 }).toBeGreaterThan(connected);
  await expect.poll(text, { timeout: 8_000 }).toMatch(/Completed|Running/);
  await expect.poll(text, { timeout: 20_000 }).not.toMatch(NO_CONNECTION);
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
