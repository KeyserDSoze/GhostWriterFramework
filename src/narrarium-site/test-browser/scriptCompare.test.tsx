import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { renderMarkdown } from "narrarium-engine";
import { writeScriptCandidate } from "narrarium-engine/script";
import { MemoryBookStore, seedBookFiles } from "narrarium-engine/testing";
import { polyfillRadix } from "./helpers/radix";

// B18 (mandate 2 §6): a proposal of a chapter's Scripts beside the current ones. Each scene in its own section, paired by the scene's uid even when the
// proposal moves it — the new order said in words, the moved scenes marked —, the scenes the proposal adds and those it leaves out shown as such; inside a
// scene the blocks paired one per row: two columns on a wide screen (`md:grid-cols-2`), one under the other on a phone, each side named there. The actions
// are the universal comparison's; «Keep current» changes only the proposal.

const mocks = vi.hoisted(() => ({ store: null as unknown as InstanceType<typeof import("narrarium-engine/testing").MemoryBookStore> }));
vi.mock("@/autopilot/browserStore", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/autopilot/browserStore")>()),
  createBrowserBookStore: () => mocks.store,
}));

import i18n from "@/i18n";
import "@/i18n/scripting";
import { ScriptCompare } from "@/components/script/ScriptCompare";
import type { BookEntry } from "@/types/settings";

const t = (key: string, options?: Record<string, unknown>) => i18n.t(key, options) as string;
const BOOK: BookEntry = { id: "book-1", owner: "local", repo: "book-1", name: "The Glass Harbor", tokenIndex: null, storageMode: "local-only", addedAt: "2026-11-21T00:00:00.000Z" };
const SLUG = "001-arrival";
const script = (slot: string, number: number, title: string, uid: string, body: string) => renderMarkdown({ type: "script", id: `script:${SLUG}:${slot}`, chapter: `chapter:${SLUG}`, paragraph: `paragraph:${SLUG}:${slot}`, number, title, scene_uid: uid }, body);

async function book(): Promise<{ store: MemoryBookStore; id: string }> {
  const store = new MemoryBookStore({
    ...seedBookFiles(),
    [`scripts/${SLUG}/001-quay.md`]: script("001-quay", 1, "Quay", "sc-quay00000001", "[action id=b-quay] Mira walks to the end of the quay.\n"),
    [`scripts/${SLUG}/002-lantern.md`]: script("002-lantern", 2, "Lantern", "sc-lantern00001", "[action id=b-lamp] The lantern swings.\n[gesture id=b-hand] Orrin steadies it.\n"),
    [`scripts/${SLUG}/003-bell.md`]: script("003-bell", 3, "Bell", "sc-bell00000001", "[event id=b-bell] The bell rings once.\n"),
  });
  // The proposal opens with the lantern, keeps the quay second, leaves the bell out and adds the tide — at the bell's number: a new scene, not the bell.
  const written = await writeScriptCandidate({
    read: (path) => store.read(path),
    id: "scr-reorder",
    chapter: { slug: SLUG, number: 1, title: "Arrival" },
    scenes: [
      { slug: "002-lantern", number: 1, title: "Lantern", sceneUid: "sc-lantern00001", body: "[action id=b-lamp] The lantern swings over the black water.\n[gesture id=b-hand] Orrin steadies it.\n" },
      { slug: "001-quay", number: 2, title: "Quay", sceneUid: "sc-quay00000001", body: "[action id=b-quay] Mira walks to the end of the quay.\n" },
      { number: 3, title: "The tide", body: "[event id=b-tide] The tide rises over the moorings.\n" },
    ],
    origin: "ghostwriter",
    prompt: "Open with the lantern.",
    now: new Date("2026-12-02T10:00:00.000Z"),
  });
  await store.commit(written.changes, "a proposal");
  return { store, id: written.id };
}

beforeAll(async () => {
  polyfillRadix();
  await i18n.changeLanguage("en");
});

let id = "";
beforeEach(async () => {
  const made = await book();
  mocks.store = made.store;
  id = made.id;
});
afterEach(() => cleanup());

async function open(onChanged = vi.fn()) {
  render(<MemoryRouter><ScriptCompare host={{ book: BOOK, branch: "main", language: "en" }} candidateId={id} onChanged={onChanged} /></MemoryRouter>);
  return waitFor(() => {
    const found = document.querySelector<HTMLElement>("[data-script-compare]");
    expect(found?.querySelectorAll("[data-compare-scene]").length).toBe(4);
    return found!;
  });
}

describe("the comparison of a proposal of Scripts", () => {
  it("pairs the scenes the proposal moves, says the new order, and shows the scenes it adds and those it leaves out", async () => {
    const compare = await open();
    expect([...compare.querySelectorAll<HTMLElement>("[data-compare-scene]")].map((section) => [section.dataset.compareScene, section.dataset.compareStatus])).toEqual([
      ["002-lantern", "moved"],
      ["001-quay", "moved"],
      ["003-the-tide", "added"],
      ["003-bell", "removed"],
    ]);
    expect(within(compare).getByText(t("scripting.compare.reordered"))).toBeInTheDocument();
    const lantern = compare.querySelector<HTMLElement>("[data-compare-scene='002-lantern']")!;
    expect(within(lantern).getByRole("heading", { level: 4 })).toHaveTextContent(t("scripting.compare.moved"));
    expect([...lantern.querySelectorAll<HTMLElement>("[data-compare-block]")].map((row) => row.dataset.compareBlock)).toEqual(["changed", "same"]);
    expect(within(compare.querySelector<HTMLElement>("[data-compare-scene='003-bell']")!).getByText("[event id=b-bell] The bell rings once.")).toBeInTheDocument();
    expect(within(compare).getByText(t("scripting.proposals.prompt", { prompt: "Open with the lantern." }))).toBeInTheDocument();
  });

  it("puts the two versions of a block side by side on a wide screen and one under the other on a phone, each side named", async () => {
    const compare = await open();
    const row = compare.querySelector<HTMLElement>("[data-compare-scene='002-lantern'] [data-compare-block='changed']")!;
    expect(row.className).toMatch(/(^|\s)grid(\s|$)/);
    expect(row.className).toMatch(/(^|\s)md:grid-cols-2(\s|$)/);
    expect(row.className).not.toMatch(/(^|\s)grid-cols-2(\s|$)/);
    const [current, proposed] = [...row.children] as HTMLElement[];
    expect(current).toHaveTextContent(t("scripting.compare.current"));
    expect(current).toHaveTextContent("The lantern swings.");
    expect(proposed).toHaveTextContent(t("scripting.compare.proposal"));
    expect(proposed).toHaveTextContent("The lantern swings over the black water.");
    // Long lines wrap inside their column: the page never scrolls sideways.
    for (const pre of row.querySelectorAll("pre")) expect(pre.className).toMatch(/whitespace-pre-wrap/);
    for (const column of [current, proposed]) expect(column.className).toMatch(/min-w-0/);
  });

  it("«Keep current» changes only the proposal: the Scripts stay as they are", async () => {
    const onChanged = vi.fn();
    const compare = await open(onChanged);
    const scripts = new Map([...mocks.store.files].filter(([path]) => path.startsWith("scripts/")));
    await act(async () => { fireEvent.click(compare.querySelector<HTMLElement>("[data-version-action='keep']")!); });
    await waitFor(() => expect(screen.getByText(t("scripting.compare.kept"))).toBeInTheDocument());
    expect(onChanged).toHaveBeenCalled();
    for (const [path, content] of scripts) expect(mocks.store.files.get(path), path).toBe(content);
    expect(mocks.store.files.get(`editorial/candidates/script/${id}/candidate.md`)).toMatch(/status: kept_current/);
  });
});
