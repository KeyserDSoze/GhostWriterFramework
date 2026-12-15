import { expect, test, type Page } from "@playwright/test";
import { defaultLayout, repositoryPath } from "./helpers/layout-seed";
import { ACCOUNT_IDENTITY, BOOK_ID, mockNetwork, seed } from "./helpers/repository-copy";

// The resolver of the conflicts of a full sync, in a real browser with GitHub stubbed: the autopilot's files changed on this device and on GitHub, with lines
// longer than any screen. Everything stays inside the window (its buttons always in view), the steps show while the choices apply, and the pill of the
// repository says what is true afterwards. A book made on this device and then put on GitHub shows the status of its copy, not «no copy».

test.use({ serviceWorkers: "block" });

/** The element is wholly on the screen, and nothing (a notice, another layer) covers it: what is at its centre is the element itself. */
async function wholly(page: Page, selector: ReturnType<Page["locator"]>): Promise<boolean> {
  return selector.evaluate((element) => {
    const box = element.getBoundingClientRect();
    const onScreen = box.width > 0 && box.left >= 0 && box.top >= 0 && box.right <= window.innerWidth && box.bottom <= window.innerHeight;
    // A disabled button takes no pointer events: for the look at what covers it, it takes them.
    const target = element as HTMLElement;
    const pointerEvents = target.style.pointerEvents;
    target.style.pointerEvents = "auto";
    const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
    target.style.pointerEvents = pointerEvents;
    return onScreen && Boolean(hit) && (hit === element || element.contains(hit));
  });
}

/** Nothing in the window is wider than the window: no part of it scrolls sideways, and no part runs out of it. */
async function overflow(page: Page): Promise<string[]> {
  return page.locator("[data-repository-conflicts]").evaluate((dialog) => {
    const limit = dialog.getBoundingClientRect();
    const problems: string[] = [];
    if (dialog.scrollWidth > dialog.clientWidth + 1) problems.push(`dialog scrolls sideways: ${dialog.scrollWidth} > ${dialog.clientWidth}`);
    for (const element of dialog.querySelectorAll<HTMLElement>("*")) {
      const box = element.getBoundingClientRect();
      if (!box.width || element.closest(".sr-only") || element.classList.contains("sr-only")) continue;
      if (box.right > limit.right + 1 || box.left < limit.left - 1) problems.push(`${element.tagName}.${element.className.toString().slice(0, 40)} runs out: ${Math.round(box.left)}–${Math.round(box.right)} of ${Math.round(limit.left)}–${Math.round(limit.right)}`);
      if (element.scrollWidth > element.clientWidth + 1 && getComputedStyle(element).overflowX !== "visible" && !element.closest("[data-conflict-diff]")) problems.push(`${element.tagName} scrolls sideways`);
    }
    if (window.innerWidth < limit.right + 0.5 || limit.left < -0.5) problems.push("dialog wider than the screen");
    return problems.slice(0, 8);
  });
}

for (const viewport of [{ width: 390, height: 844 }, { width: 1280, height: 800 }]) {
  test(`the conflict resolver fits ${viewport.width}x${viewport.height}, shows its steps while it applies, and the pill tells the truth after`, async ({ page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize(viewport);
    const network = await mockNetwork(page, { owner: "KeyserDSoze", repo: "Jesus", branch: "test2", conflicts: true });
    await seed(page, { repositoryId: `${ACCOUNT_IDENTITY}::keyserdsoze/jesus#test2`, owner: "KeyserDSoze", repo: "Jesus", branch: "test2", conflicts: true, book: { id: BOOK_ID, owner: "KeyserDSoze", repo: "Jesus", name: "Jesus", tokenIndex: null, activeBranch: "test2", addedAt: "2024-01-01T00:00:00.000Z" } });
    await page.goto(`app/books/${BOOK_ID}/chapters/001-the-arrival/paragraphs/001`);
    await expect(page.getByRole("button", { name: "Edit paragraph" })).toBeVisible({ timeout: 30_000 });
    // On a phone the pill is in the sheet that «More» opens (the bar holds the essentials only).
    if (viewport.width < 640) await page.getByRole("button", { name: /^More:/ }).click();
    const pill = page.getByTestId("repository-pill");
    // Before the check the pill counts the changes; once the automatic branch check has seen that both sides changed, it says so (it never says «Clean» with a divergence).
    await expect(pill).toHaveText(/^(3 local changes|Needs attention)$/, { timeout: 20_000 });

    await pill.click();
    await page.getByRole("menu").getByRole("button", { name: "Sync now", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Resolve conflicts with GitHub" });
    await expect(dialog).toBeVisible({ timeout: 30_000 });
    const apply = dialog.getByRole("button", { name: "Apply choices and sync", exact: true });
    const cancel = dialog.getByRole("button", { name: "Cancel", exact: true });
    // The window, its title and its buttons are on the screen, and nothing in it is wider than it, the long lines included.
    expect(await wholly(page, dialog)).toBe(true);
    expect(await wholly(page, dialog.getByRole("heading", { name: "Resolve conflicts with GitHub" }))).toBe(true);
    expect(await wholly(page, apply)).toBe(true);
    expect(await wholly(page, cancel)).toBe(true);
    expect(await overflow(page)).toEqual([]);
    await expect(apply).toBeDisabled();

    const activityPath = repositoryPath(defaultLayout(), "autopilot/activity.json");
    const activityFile = dialog.locator(`[data-conflict-file="${activityPath}"]`);
    await expect(activityFile.getByText(/Lines only on this device: \d+ · only on GitHub: \d+/)).toBeVisible();
    await activityFile.getByRole("button", { name: "Show the differences" }).click();
    const differences = activityFile.getByRole("table", { name: `Differences of ${activityPath}` });
    await expect(differences).toBeVisible();
    await expect(differences.getByText(/unchanged lines/).first()).toBeVisible();
    const block = activityFile.locator("[data-conflict-diff]");
    expect(await block.evaluate((element) => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
    await activityFile.scrollIntoViewIfNeeded();
    expect(await overflow(page)).toEqual([]);
    expect(await wholly(page, apply)).toBe(true);

    await dialog.getByRole("button", { name: "Keep this device's versions", exact: true }).click();
    await expect(apply).toBeEnabled();
    expect(await wholly(page, apply)).toBe(true);
    await apply.click();

    // While it applies: the steps in words, the current one announced, the buttons held, and no way to stop it halfway through the publication.
    await expect(dialog.getByRole("heading", { name: "Applying your choices" })).toBeVisible();
    const publishing = dialog.locator('[data-sync-step="publishing"][data-state="current"]');
    await expect(publishing).toBeVisible({ timeout: 30_000 });
    await expect(dialog.getByRole("status").filter({ hasText: "Publishing to GitHub…" })).toBeAttached();
    await expect(dialog.locator('[data-sync-step="checking"][data-state="done"]')).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Applying…" })).toBeDisabled();
    await expect(dialog.getByRole("button", { name: "Stop", exact: true })).toBeDisabled();
    await expect(dialog.getByText("It cannot be stopped now", { exact: false })).toBeVisible();
    expect(await wholly(page, dialog.getByRole("button", { name: "Applying…" }))).toBe(true);
    expect(await overflow(page)).toEqual([]);
    await page.keyboard.press("Escape");
    await expect(dialog).toBeVisible();

    // What came of it, then the pill: the three choices published, nothing left only here.
    await expect(dialog.getByText("Your choices are applied")).toBeVisible({ timeout: 30_000 });
    await expect(dialog.getByText("Kept this device's version of 3 files.")).toBeVisible();
    await expect(dialog.getByText("Published 3 files to GitHub.")).toBeVisible();
    expect(await wholly(page, dialog.getByRole("button", { name: "Close", exact: true }))).toBe(true);
    expect(network.pushes.filter((path) => path.endsWith("/git/blobs"))).toHaveLength(3);
    await dialog.getByRole("button", { name: "Close", exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(pill).toHaveText("Clean", { timeout: 10_000 });
  });
}

test("a phone shows a persistent GitHub-disconnected warning and reconnect action before local editing", async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 390, height: 844 });
  await mockNetwork(page, { owner: "ada", repo: "glass-harbor", branch: "main", conflicts: false });
  await seed(page, {
    repositoryId: `${ACCOUNT_IDENTITY}::ada/glass-harbor#main`,
    owner: "ada",
    repo: "glass-harbor",
    branch: "main",
    conflicts: false,
    book: { id: BOOK_ID, owner: "ada", repo: "glass-harbor", name: "The Glass Harbor", tokenIndex: null, activeBranch: "main", addedAt: "2024-01-01T00:00:00.000Z" },
  });
  await page.goto(`app/books/${BOOK_ID}/chapters/001-the-arrival/paragraphs/001`);
  await expect(page.getByRole("button", { name: "Edit paragraph" })).toBeVisible({ timeout: 30_000 });
  await page.evaluate(() => {
    for (const key of Object.keys(sessionStorage)) if (key.includes("narrarium-settings-credentials")) sessionStorage.removeItem(key);
  });
  await page.route("https://api.github.com/**", (route) => route.fulfill({ status: 401, json: { message: "Bad credentials" } }));
  await page.reload();
  const update = page.getByRole("dialog", { name: "New version available" });
  if (await update.isVisible()) await update.getByRole("button", { name: "Close" }).click();
  await expect(page.getByRole("button", { name: "Edit paragraph" })).toBeVisible({ timeout: 30_000 });

  const banner = page.locator('[data-repository-sync-banner="no-credential"]');
  await expect(banner).toBeVisible();
  await expect(banner).toContainText("GitHub is disconnected on this device");
  const reconnect = banner.getByRole("link", { name: "Connect GitHub" }).first();
  await expect(reconnect).toBeVisible();
  const box = await reconnect.boundingBox();
  expect(box?.height).toBeGreaterThanOrEqual(44);
  expect(await banner.evaluate((element) => element.getBoundingClientRect().width <= window.innerWidth)).toBe(true);
});

test("a book made on this device and then put on GitHub shows the status of its copy, never that there is no copy", async ({ page }) => {
  test.setTimeout(90_000);
  const localRepositoryId = "0f6f1a52-3c5e-4a43-9f53-2f0a7e2b9c11";
  await mockNetwork(page, { owner: "ada", repo: "glass-harbor", branch: "main", conflicts: false });
  // The working copy keeps the id it had on this device (`…::local:<id>`), under the name of its repository on GitHub.
  await seed(page, {
    repositoryId: `${ACCOUNT_IDENTITY}::local:${localRepositoryId}`,
    owner: "ada",
    repo: "glass-harbor",
    branch: "main",
    conflicts: false,
    book: { id: BOOK_ID, owner: "ada", repo: "glass-harbor", name: "The Glass Harbor", tokenIndex: null, storageMode: "github", localRepositoryId, activeBranch: "main", addedAt: "2024-01-01T00:00:00.000Z" },
  });
  await page.goto(`app/books/${BOOK_ID}/chapters/001-the-arrival/paragraphs/001`);
  await expect(page.getByRole("button", { name: "Edit paragraph" })).toBeVisible({ timeout: 30_000 });
  const pill = page.getByTestId("repository-pill");
  await expect(pill).toHaveText("Clean", { timeout: 20_000 });
  await page.waitForTimeout(3000);
  await expect(pill).toHaveText("Clean");
});
