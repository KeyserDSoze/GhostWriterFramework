import { expect, test, type Page } from "@playwright/test";
import { ACCOUNT_IDENTITY, BOOK_ID, mockNetwork, seed, type FakeGitHubControl } from "./helpers/repository-copy";

// «Use GitHub's version» on a big book, with GitHub stubbed: the window tells every step with its numbers while 400 files are downloaded, can be stopped before the copy is replaced,
// says when it seems stuck, when GitHub asks to slow down, and why it failed (with this device untouched); a retry keeps what was downloaded.

test.use({ serviceWorkers: "block" });

const book = { id: BOOK_ID, owner: "KeyserDSoze", repo: "Jesus", name: "Jesus", tokenIndex: null, activeBranch: "test2", addedAt: "2024-01-01T00:00:00.000Z" };
const repositoryId = `${ACCOUNT_IDENTITY}::keyserdsoze/jesus#test2`;
const BIG = { files: 400, bigBlobs: 3 };

async function open(page: Page): Promise<FakeGitHubControl> {
  const network = await mockNetwork(page, { owner: "KeyserDSoze", repo: "Jesus", branch: "test2", conflicts: true, big: BIG });
  await seed(page, { repositoryId, owner: "KeyserDSoze", repo: "Jesus", branch: "test2", conflicts: true, book });
  await page.goto(`app/books/${BOOK_ID}/chapters/001-the-arrival/paragraphs/001`);
  await expect(page.getByRole("button", { name: "Edit paragraph" })).toBeVisible({ timeout: 30_000 });
  return network;
}

const banner = (page: Page) => page.locator('[data-repository-sync-banner="diverged"]');
const syncing = (page: Page) => page.locator('[data-repository-sync-banner="syncing"]');
const pill = (page: Page) => page.getByTestId("repository-pill");

/** Opens the window from the banner and goes as far as the confirmation of «use GitHub's version». */
async function toConfirmation(page: Page) {
  await expect(banner(page)).toBeVisible({ timeout: 45_000 });
  await banner(page).getByRole("button", { name: "Check and fix" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: /^Use GitHub's version/ }).click({ timeout: 40_000 });
  return dialog;
}

const start = async (page: Page) => {
  const dialog = await toConfirmation(page);
  await dialog.getByRole("button", { name: "Download and use GitHub's version", exact: true }).click();
  return dialog;
};

/** What the browser's copy of the repository holds: the head it believes in and the text of a file this device edited. */
async function localCopy(page: Page): Promise<{ head: string; book: string | null }> {
  return page.evaluate(async (id) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => { const request = indexedDB.open("narrarium-local-repositories"); request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
    const read = <T,>(store: string, key: string) => new Promise<T | undefined>((resolve, reject) => { const request = db.transaction(store).objectStore(store).get(key); request.onsuccess = () => resolve(request.result as T | undefined); request.onerror = () => reject(request.error); });
    const meta = await read<{ remoteHeadSha: string }>("repositories", id);
    const file = await read<{ text?: string }>("files", `${id}::autopilot/state.json`);
    db.close();
    return { head: meta?.remoteHeadSha ?? "", book: file?.text ?? null };
  }, repositoryId);
}

test("re-clones a big book with its steps and numbers visible, and the banner says the same", async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1280, height: 900 });
  const network = await open(page);
  network.blobDelayMs = 60;
  const dialog = await toConfirmation(page);
  // Before confirming it says it downloads the book, how big, that it can take minutes, and what the safety copy is.
  const facts = dialog.locator("[data-recovery-confirm-facts]");
  await expect(facts).toContainText("files (", { timeout: 20_000 });
  await expect(facts).toContainText("may take a few minutes on a mobile connection");
  await expect(facts).toContainText("Recovery snapshots");

  await dialog.getByRole("button", { name: "Download and use GitHub's version", exact: true }).click();
  const steps = dialog.locator("[data-sync-steps]");
  await expect(steps.locator("li")).toHaveCount(5);
  await expect(steps.locator('[data-sync-step="transfer"]')).toContainText(/\d+ of 4\d\d files/, { timeout: 30_000 });
  await expect(steps.locator('[data-sync-step="transfer"]')).toHaveAttribute("data-state", "current");
  await expect(dialog.locator("[data-recovery-elapsed]")).toContainText("This step");
  // The banner behind says the same step, from the same state.
  await expect(syncing(page)).toContainText(/step 3 of 5: Downloading files/);
  await expect(dialog.locator("[data-recovery-announce]")).toHaveText("Step 3 of 5: Downloading files");

  const outcome = dialog.locator("[data-recovery-success]");
  await expect(outcome).toBeVisible({ timeout: 90_000 });
  await expect(outcome).toContainText(/Downloaded 40\d files/);
  await expect(outcome).toContainText("safety copy until you delete it");
  expect(network.blobRequests.filter((sha) => sha === "extra-3")).toHaveLength(1);
  await expect(banner(page)).toHaveCount(0);
  await dialog.getByRole("button", { name: "Reload now", exact: true }).click();
  await expect(page.getByRole("button", { name: "Edit paragraph" })).toBeVisible({ timeout: 30_000 });
  await expect(pill(page)).toHaveText("Clean", { timeout: 30_000 });
});

test("a slow download can be cancelled and this device stays exactly as it was", async ({ page }) => {
  test.setTimeout(150_000);
  await page.setViewportSize({ width: 1280, height: 900 });
  const network = await open(page);
  network.blobDelayMs = 500;
  const before = await localCopy(page);
  const dialog = await start(page);
  await expect(dialog.locator('[data-sync-step="transfer"]')).toHaveAttribute("data-state", "current", { timeout: 30_000 });
  await expect(dialog).toContainText("You can stop until the replacement starts");
  await dialog.getByRole("button", { name: "Cancel and keep this device as it is" }).click();
  await expect(dialog.getByText("Cancelled: nothing was changed")).toBeVisible({ timeout: 20_000 });
  expect(await localCopy(page)).toEqual(before);
  await expect(pill(page)).not.toHaveText("Clean");
  await expect(dialog.getByRole("button", { name: /^Use GitHub's version/ })).toBeEnabled();
});

test("a request that never answers shows that it seems stuck, and retrying the step finishes", async ({ page }) => {
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 1280, height: 900 });
  const network = await open(page);
  network.blob = (sha, attempt) => (sha === "extra-10" && attempt <= 3 ? "hang" : "ok");
  const dialog = await start(page);
  const stall = dialog.locator("[data-recovery-stall]");
  await expect(stall).toBeVisible({ timeout: 90_000 });
  await expect(stall).toContainText("It seems stuck at step 3: Downloading files");
  await expect(stall).toContainText("Nothing on this device or on GitHub has changed");
  await expect(dialog.locator("[data-recovery-announce]")).toContainText("seems stuck");
  await stall.getByRole("button", { name: "Retry this step" }).click();
  await expect(dialog.locator("[data-recovery-success]")).toBeVisible({ timeout: 90_000 });
});

test("GitHub failing on a file midway fails the step with words, leaves this device untouched, and a retry keeps the files already downloaded", async ({ page }) => {
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 1280, height: 900 });
  const network = await open(page);
  network.blob = (sha) => (sha === "extra-59" ? 500 : "ok");
  network.blobDelayMs = 10;
  const before = await localCopy(page);
  const dialog = await start(page);
  const failure = dialog.locator("[data-recovery-failure]");
  await expect(failure).toBeVisible({ timeout: 120_000 });
  await expect(failure).toContainText("It stopped at step 3 of 5: Downloading files.");
  await expect(failure).toContainText("GitHub had a problem on its side (error 500)");
  await expect(failure).toContainText("This device was not changed");
  expect(await localCopy(page)).toEqual(before);
  const details = dialog.locator("[data-recovery-details]");
  await expect(details).toBeVisible();
  expect(await details.evaluate((node) => (node as HTMLDetailsElement).open)).toBe(false);
  await details.locator("summary").click();
  await expect(details).toContainText("/git/blobs/extra-59");
  await expect(pill(page)).not.toHaveText("Clean");

  const downloaded = network.blobRequests.filter((sha) => sha === "extra-2").length;
  network.blob = () => "ok";
  await dialog.getByRole("button", { name: "Retry", exact: true }).click();
  await expect(dialog.locator("[data-recovery-success]")).toBeVisible({ timeout: 120_000 });
  // The file brought before the failure was not asked for again.
  expect(network.blobRequests.filter((sha) => sha === "extra-2")).toHaveLength(downloaded);
});

test("when GitHub asks to slow down the window says when it resumes and then goes on", async ({ page }) => {
  test.setTimeout(150_000);
  await page.setViewportSize({ width: 1280, height: 900 });
  const network = await open(page);
  network.blob = (sha, attempt) => (sha === "extra-5" && attempt === 1 ? { limitSeconds: 6 } : "ok");
  const dialog = await start(page);
  const live = dialog.locator("[data-recovery-live]");
  await expect(live).toContainText(/GitHub asks to slow down \(rate limit\)\. Resuming in [1-6] s/, { timeout: 30_000 });
  await expect(dialog.locator("[data-recovery-stall]")).toHaveCount(0);
  await expect(dialog.locator("[data-recovery-success]")).toBeVisible({ timeout: 90_000 });
});

test("on a phone the steps, the numbers and the cancel button fit the window without moving the page", async ({ page }) => {
  test.setTimeout(150_000);
  await page.setViewportSize({ width: 390, height: 844 });
  const network = await open(page);
  network.blobDelayMs = 400;
  const dialog = await start(page);
  await expect(dialog.locator('[data-sync-step="transfer"]')).toHaveAttribute("data-state", "current", { timeout: 30_000 });
  const cancel = dialog.getByRole("button", { name: "Cancel and keep this device as it is" });
  await expect(cancel).toBeVisible();
  const box = (await cancel.boundingBox())!;
  expect(box.height).toBeGreaterThanOrEqual(44);
  expect(box.y + box.height).toBeLessThanOrEqual(844);
  const frame = (await dialog.boundingBox())!;
  expect(frame.x).toBeGreaterThanOrEqual(0);
  expect(frame.x + frame.width).toBeLessThanOrEqual(390);
  expect(frame.y + frame.height).toBeLessThanOrEqual(844);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await cancel.click();
  await expect(dialog.getByText("Cancelled: nothing was changed")).toBeVisible({ timeout: 20_000 });
});
