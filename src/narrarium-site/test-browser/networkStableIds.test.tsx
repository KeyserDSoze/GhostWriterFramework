import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { parseMarkdown } from "narrarium-engine";
import i18n from "@/i18n";
import "@/i18n/network";
import { StableIdsAction } from "@/components/network/StableIdsAction";
import { createBrowserBookStore } from "@/autopilot/browserStore";
import { createLocalOnlyBook, resetLocalWorkspace } from "./helpers/localFirst";

// Stable ids for the chapters and scenes (A44): offered when some have none, given in one commit that adds the key and changes nothing else.

const t = (key: string, options?: Record<string, unknown>) => i18n.t(key, options) as string;
const chapter = "---\ntype: chapter\nid: chapter:001-one\nnumber: 1\ntitle: One\n---\n\n# One\n";
const scene = "---\ntype: paragraph\nid: paragraph:001-one:001-a\nchapter: chapter:001-one\nnumber: 1\ntitle: A\n---\n\nThe tide came in.\n";

beforeEach(async () => { await resetLocalWorkspace(); });
afterEach(async () => {
  cleanup();
  await act(async () => { await i18n.changeLanguage("en"); });
});

describe.each(["en", "it"] as const)("stable ids for the network (%s)", (language) => {
  it("gives the chapters and scenes without one a stable id, keeping their text, and then offers nothing", async () => {
    await act(async () => { await i18n.changeLanguage(language); });
    const local = await createLocalOnlyBook("The Harbor", [{ path: "chapters/001-one/chapter.md", content: chapter }, { path: "chapters/001-one/001-a.md", content: scene }]);
    const store = createBrowserBookStore(local.book, local.branch);
    let done = 0;
    const view = render(<StableIdsAction store={store} refreshKey="1" onDone={() => { done += 1; }} />);
    // It writes into every file without a stable id: asked first, with how many, and «Not now» writes nothing.
    fireEvent.click(await screen.findByRole("button", { name: t("network.stableIds.action") }));
    const ask = screen.getByRole("group", { name: t("network.stableIds.confirm", { chapters: 1, scenes: 1 }) });
    expect(document.activeElement).toBe(within(ask).getByRole("button", { name: t("network.stableIds.confirmNo") }));
    fireEvent.click(within(ask).getByRole("button", { name: t("network.stableIds.confirmNo") }));
    expect(String(parseMarkdown((await store.read("chapters/001-one/001-a.md"))!.content).frontmatter.uid ?? ""), "nothing is written before the author confirms").toBe("");
    fireEvent.click(screen.getByRole("button", { name: t("network.stableIds.action") }));
    fireEvent.click(within(screen.getByRole("group", { name: t("network.stableIds.confirm", { chapters: 1, scenes: 1 }) })).getByRole("button", { name: t("network.stableIds.confirmYes") }));
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent(t("network.stableIds.done")));
    expect(done).toBe(1);
    const written = parseMarkdown((await store.read("chapters/001-one/001-a.md"))!.content);
    expect(String(written.frontmatter.uid)).toMatch(/^sc-/);
    expect(written.body.trim()).toBe("The tide came in.");
    expect(String(parseMarkdown((await store.read("chapters/001-one/chapter.md"))!.content).frontmatter.uid)).toMatch(/^ch-/);
    view.unmount();
    const again = render(<StableIdsAction store={store} refreshKey="2" onDone={() => undefined} />);
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 80)); });
    expect(again.container.textContent).toBe("");
  });
});
