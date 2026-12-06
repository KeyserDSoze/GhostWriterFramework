import { cleanup, fireEvent, render, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  BIBLE_VISION_FILE,
  OUTLINE_BOOK_FILE,
  emptyBibleVision,
  outlineChapterPath,
  parseMarkdown,
  readOutlineChapter,
  readSynopsisCandidate,
  serializeBibleVision,
  serializeOutlineBook,
  serializeOutlineChapter,
  synopsisCandidatePath,
  writeSynopsisCandidate,
} from "narrarium-engine";
import { MemoryBookStore } from "narrarium-engine/testing";

// «Use draft» keeps the version it replaced: the list shows the new active version and, as a draft to the side (second column), the one that was there before — labelled «Version replaced by a
// draft» —, which can be compared, merged and used again (using it swaps back, and the draft that was in use becomes the previous version). It is never counted among the drafts to choose.
// Every way of using a draft is covered: the card's «Use draft», a version the author combined from the two, and the choices for several drafts at once.

import i18n from "@/i18n";
import "@/i18n/compare";
import "@/i18n/versionActions";
import SynopsisDraftsCompare from "@/components/compare/SynopsisDraftsCompare";
import { storeOutlineSource } from "@/outline/outlineSource";
import type { BookEntry } from "@/types/settings";
import { accessibilityProblems } from "./helpers/a11y";

const t = (key: string, options?: Record<string, unknown>) => i18n.t(key, options) as string;
const BOOK: BookEntry = { id: "book-1", owner: "local", repo: "book-1", name: "The Glass Harbor", tokenIndex: null, storageMode: "local-only", addedAt: "2026-11-21T00:00:00.000Z" };
const NOW = new Date("2026-12-01T09:00:00.000Z");
const ACTIVE_BODY = "Mira arrives at the glass harbor.";
const DRAFT_BODY = "Mira arrives at the glass harbor at night, and the tide is already wrong.";
const COMBINED_BODY = "Mira arrives at dusk; the tide is wrong and only she sees it.";

function visionFile(): string {
  const value = emptyBibleVision();
  value.sections.experience.push({ id: "v-001", text: "The reader should feel the tide coming.", status: "author", kind: "intent", by: "author", date: "2026-11-20" });
  return serializeBibleVision(value, null);
}

function bookFiles(): Record<string, string> {
  return {
    [OUTLINE_BOOK_FILE]: serializeOutlineBook({ body: "A harbor town built on glass hides a lie.", origin: "author" }),
    [outlineChapterPath(1)]: serializeOutlineChapter({ number: 1, title: "Arrival", body: ACTIVE_BODY, origin: "author", frontmatter: { uid: "ch-arrival-01" }, design: { goal: "Bring Mira home.", pov: ["Mira Vale"] } }),
    [outlineChapterPath(2)]: serializeOutlineChapter({ number: 2, title: "The key", body: "Mira finds the key.", origin: "author", frontmatter: { uid: "ch-key-02" } }),
    [BIBLE_VISION_FILE]: visionFile(),
  };
}

async function addCandidate(store: MemoryBookStore, id: string, number: number, title: string, body: string, design?: Record<string, unknown>): Promise<void> {
  const path = outlineChapterPath(number);
  const file = (await store.read(path))!;
  const active = (await readOutlineChapter(path, number, file.content, file.hash)).entry;
  const change = writeSynopsisCandidate({ id, target: { kind: "entry", number }, op: "update", active: { hash: active.hash!, contentDigest: active.contentDigest }, origin: "editorial", run: "run-7", round: 2, now: NOW, title, body, ...(design ? { design } : {}), note: "Sharper stakes from the first page." });
  store.write(change.path, change.content!);
}

function open(store: MemoryBookStore) {
  const onChanged = vi.fn();
  render(<MemoryRouter><SynopsisDraftsCompare book={BOOK} branch="main" source={storeOutlineSource(store)} refreshKey="1" language="en" onChanged={onChanged} /></MemoryRouter>);
  return { onChanged };
}

const section = () => waitFor(() => {
  const found = document.querySelector<HTMLElement>("[data-synopsis-drafts]");
  if (!found?.querySelector("[data-draft-candidate]")) throw new Error("the drafts are not shown yet");
  return found;
});
const shownCard = (id: string) => document.querySelector<HTMLElement>(`li[data-draft-candidate='${id}']`);
const present = <T extends Element>(find: () => T | null | undefined) => waitFor(() => {
  const element = find();
  if (!element) throw new Error("the element is not there yet");
  return element;
});
const revealDraftCard = (id: string) => {
  const shown = shownCard(id);
  if (shown) return shown;
  const toggle = document.querySelector<HTMLInputElement>("[data-show-drafts]");
  if (!toggle) return null;
  const markerBefore = document.querySelector<HTMLElement>(`[data-drafts-group] [data-draft-candidate='${id}']`);
  if (markerBefore?.getAttribute("data-draft-origin") === "previous") {
    const previousToggle = document.querySelector<HTMLInputElement>("[data-show-previous]");
    if (previousToggle && !previousToggle.checked) fireEvent.click(previousToggle);
  }
  if (!toggle.checked) fireEvent.click(toggle);
  const marker = document.querySelector<HTMLElement>(`[data-drafts-group] [data-draft-candidate='${id}']`);
  const menu = marker?.closest<HTMLElement>("[data-drafts-group]")?.querySelector<HTMLSelectElement>("[data-draft-select]");
  if (menu && menu.value !== id) fireEvent.change(menu, { target: { value: id } });
  return shownCard(id);
};
const card = (id: string) => revealDraftCard(id)!;
const showDraftCard = async (id: string) => present(() => revealDraftCard(id));
const showPrevious = async () => {
  const toggle = document.querySelector<HTMLInputElement>("[data-show-previous]")!;
  expect(toggle.closest("label")).toHaveTextContent(t("compare.view.showPrevious"));
  if (!toggle.checked) fireEvent.click(toggle);
  await waitFor(() => expect(toggle).toBeChecked());
};
const action = (id: string, name: string) => card(id).querySelector<HTMLButtonElement>(`[data-draft-action='${name}']`)!;
const candidateIn = (store: MemoryBookStore, id: string) => readSynopsisCandidate(store.files.get(synopsisCandidatePath(id))).value!;
const column = (id: string, side: "active" | "draft") => card(id).querySelector<HTMLElement>(`[data-version='${side}']`)!;
const idOf = (element: Element) => element.getAttribute("data-draft-candidate")!;
const previousIdIn = (store: MemoryBookStore, chapter: number) => [...store.files.keys()]
  .filter((path) => path.startsWith("editorial/candidates/synopsis/"))
  .map((path) => /([^/]+)\.md$/.exec(path)![1])
  .find((id) => {
    const candidate = candidateIn(store, id);
    return candidate.origin === "previous" && candidate.target.kind === "entry" && candidate.target.number === chapter && candidate.status === "proposed";
  })!;

beforeEach(async () => {
  await i18n.changeLanguage("en");
});
afterEach(() => cleanup());

describe.each(["en", "it"])("the version a draft replaced stays as a draft (%s)", (language) => {
  beforeEach(async () => {
    await i18n.changeLanguage(language);
  });

  it("after «Use draft» the list shows the new version and, in the second column, the one that was there before — labelled, usable at once, and not a thing to choose", async () => {
    const store = new MemoryBookStore(bookFiles());
    await addCandidate(store, "cand-one", 1, "Arrival by night", DRAFT_BODY, { goal: "Bring Mira home, too late.", pov: ["Mira Vale"] });
    open(store);
    await section();
    fireEvent.click(action("cand-one", "use"));
    await waitFor(() => expect(candidateIn(store, "cand-one").status).toBe("applied"));
    await waitFor(() => expect(document.querySelector("[data-active-only]")).toHaveTextContent(DRAFT_BODY));
    const id = previousIdIn(store, 1);
    await showPrevious();
    const versions = document.querySelector<HTMLElement>("[data-drafts-group='1'] [data-draft-columns]")!;
    expect(versions.querySelector("[data-version='previous']")).toHaveTextContent(ACTIVE_BODY);
    expect(versions.querySelector("[data-version='active']")).toHaveTextContent(DRAFT_BODY);
    const applied = await showDraftCard("cand-one");
    expect(applied).toHaveAttribute("data-draft-state", "applied");
    expect(applied.querySelector("[data-draft-outcome='used']")).toHaveTextContent(t("compare.outcome.used"));
    const previous = await showDraftCard(id);
    // Labelled: the state in words with an icon, where it comes from in its own words (no «proposed by»), and why it is there.
    expect(previous).toHaveAttribute("data-draft-state", "pending");
    expect(previous).toHaveAttribute("data-draft-shown", "previous_version");
    expect(previous.querySelector("[data-draft-badge]")).toHaveTextContent(t("compare.state.previous_version"));
    expect(previous.querySelector("[data-draft-badge] svg")).not.toBeNull();
    const meta = previous.querySelector<HTMLElement>("[data-draft-meta]")!;
    expect(meta).toHaveTextContent(t("compare.origin.previous"));
    expect(meta).not.toHaveTextContent(t("compare.meta.origin", { origin: t("compare.origin.previous") }));
    expect(previous.querySelector("[data-draft-note]")).toHaveTextContent(t("compare.meta.previousNote"));
    expect(previous.querySelector("[data-draft-note]")).toHaveTextContent("cand-one");
    // The new active version on the left, the previous one on the right (the second column), whole: its title, its text and its design.
    expect(column(id, "active")).toHaveTextContent(DRAFT_BODY);
    expect(column(id, "active")).toHaveTextContent("Arrival by night");
    expect(column(id, "draft")).toHaveTextContent(ACTIVE_BODY);
    expect(column(id, "draft").querySelector("[data-design-field='goal'] dd")).toHaveTextContent("Bring Mira home.");
    expect(column(id, "active").querySelector("[data-design-field='goal'] dd")).toHaveTextContent("Bring Mira home, too late.");
    // It can be compared, merged and used again: every choice is on.
    for (const name of ["keep", "use", "director", "combine", "diff", "history"]) expect(action(id, name)).toBeEnabled();
    expect(within(previous).getByRole("button", { name: t("versionActions.actions.merge") })).toBeEnabled();
    // Not a proposal to decide: the counts say so, and the list has a group of its own for it.
    const filters = document.querySelector<HTMLElement>("[data-drafts-filters]")!;
    const count = (filter: string) => filters.querySelector(`[data-drafts-filter='${filter}']`)!.textContent;
    expect(count("toChoose")).toContain("0");
    expect(count("previous")).toContain("1");
    expect(count("stale")).toContain("0");
    expect(filters.querySelector("[data-drafts-filter='previous']")).toHaveTextContent(t("compare.filter.previous"));
    fireEvent.click(filters.querySelector("[data-drafts-filter='previous']")!);
    await waitFor(() => expect(card("cand-one")).toBeNull());
    expect(card(id)).not.toBeNull();
    expect(accessibilityProblems()).toEqual([]);
  });

  it("using the previous version swaps back: the entry is as it was, and the draft that was in use is now the previous version (a new draft each time)", async () => {
    const store = new MemoryBookStore(bookFiles());
    await addCandidate(store, "cand-one", 1, "Arrival by night", DRAFT_BODY, { goal: "Bring Mira home, too late.", pov: ["Mira Vale"] });
    open(store);
    await section();
    fireEvent.click(action("cand-one", "use"));
    await waitFor(() => expect(candidateIn(store, "cand-one").status).toBe("applied"));
    const first = previousIdIn(store, 1);
    await showDraftCard(first);
    fireEvent.click(action(first, "use"));
    await waitFor(() => expect(candidateIn(store, first).status).toBe("applied"));
    expect(store.commits).toHaveLength(2);
    const entry = parseMarkdown(store.files.get(outlineChapterPath(1))!);
    expect(entry.body).toBe(ACTIVE_BODY);
    expect(entry.frontmatter).toMatchObject({ title: "Arrival", uid: "ch-arrival-01", design: { goal: "Bring Mira home.", pov: ["Mira Vale"] } });
    // The one that waits now is the draft that had replaced it, whole.
    const id = previousIdIn(store, 1);
    expect(id).not.toBe(first);
    await showDraftCard(id);
    expect(column(id, "draft")).toHaveTextContent(DRAFT_BODY);
    expect(column(id, "draft")).toHaveTextContent("Arrival by night");
    expect(column(id, "draft").querySelector("[data-design-field='goal'] dd")).toHaveTextContent("Bring Mira home, too late.");
    expect(candidateIn(store, id)).toMatchObject({ origin: "previous", status: "proposed", body: DRAFT_BODY });
    // And the first previous version, used, is in use now.
    await showDraftCard(first);
    expect(card(first).querySelector("[data-draft-badge]")).toHaveTextContent(t("compare.state.draft_adopted"));
  });

  it("a version the author combined from the two, once used, leaves the entry as it was before the merge as the previous version", async () => {
    const store = new MemoryBookStore(bookFiles());
    await addCandidate(store, "cand-one", 1, "Arrival by night", DRAFT_BODY);
    open(store);
    await section();
    fireEvent.click(action("cand-one", "combine"));
    const form = await present(() => card("cand-one").querySelector<HTMLFormElement>("[data-draft-combine]"));
    fireEvent.change(within(form).getByLabelText(t("compare.combine.textLabel")), { target: { value: COMBINED_BODY } });
    fireEvent.change(within(form).getByLabelText(t("compare.combine.noteLabel")), { target: { value: "The dusk of mine, the tide of the draft." } });
    fireEvent.click(within(form).getByRole("button", { name: t("compare.combine.save") }));
    const third = await waitFor(() => {
      const ids = [...document.querySelectorAll<HTMLElement>("[data-drafts-group='1'] [data-draft-candidate]")]
        .filter((element) => element.getAttribute("data-draft-origin") === "merge")
        .map(idOf);
      if (ids.length !== 1) throw new Error("the combined draft is not listed yet");
      return ids[0];
    });
    expect(card(third)).toHaveAttribute("data-draft-origin", "merge");
    await showDraftCard(third);
    fireEvent.click(action(third, "use"));
    await waitFor(() => expect(candidateIn(store, third).status).toBe("applied"));
    expect(parseMarkdown(store.files.get(outlineChapterPath(1))!).body).toBe(COMBINED_BODY);
    const id = previousIdIn(store, 1);
    await showPrevious();
    const previous = await showDraftCard(id);
    expect(column(id, "draft")).toHaveTextContent(ACTIVE_BODY);
    expect(column(id, "active")).toHaveTextContent(COMBINED_BODY);
    expect(candidateIn(store, id)).toMatchObject({ origin: "previous", title: "Arrival", body: ACTIVE_BODY, design: { goal: "Bring Mira home.", pov: ["Mira Vale"] } });
  });

  it("«Use the valid drafts» keeps the version each chapter had, in the one commit; the previous versions can be selected like any draft, and are never part of «to choose»", async () => {
    const store = new MemoryBookStore(bookFiles());
    await addCandidate(store, "cand-one", 1, "Arrival by night", DRAFT_BODY);
    await addCandidate(store, "cand-two", 2, "The key, stolen", "Mira steals the key.");
    open(store);
    const found = await section();
    fireEvent.click(within(card("cand-one")).getByRole("checkbox"));
    fireEvent.click(within(card("cand-two")).getByRole("checkbox"));
    fireEvent.click(found.querySelector<HTMLButtonElement>("[data-bulk-action='use']")!);
    const summary = await present(() => found.querySelector<HTMLElement>("[data-bulk-summary='use']"));
    fireEvent.click(within(summary).getByRole("button", { name: t("compare.bulk.confirm") }));
    await waitFor(() => expect(found.querySelector("[data-bulk-result='cand-one']")).toHaveAttribute("data-bulk-outcome", "used"));
    expect(store.commits).toHaveLength(1);
    await waitFor(() => expect(candidateIn(store, "cand-one").status).toBe("applied"));
    await waitFor(() => expect(candidateIn(store, "cand-two").status).toBe("applied"));
    const previousOne = previousIdIn(store, 1);
    const previousTwo = previousIdIn(store, 2);
    expect(candidateIn(store, previousTwo)).toMatchObject({ origin: "previous", title: "The key", body: "Mira finds the key.", target: { kind: "entry", number: 2 } });
    expect(store.commits[0].paths.filter((path) => path.startsWith("editorial/candidates/synopsis/"))).toHaveLength(4);
    // Previous versions are hidden by default, but opening draft mode and choosing each one lets them take part in a bulk choice.
    for (const id of [previousOne, previousTwo]) {
      const previous = await showDraftCard(id);
      fireEvent.click(within(previous).getByRole("checkbox"));
    }
    await waitFor(() => expect(found.querySelector("[data-drafts-bulk]")).toHaveTextContent(t("compare.bulk.selected", { count: 2 })));
    fireEvent.click(found.querySelector<HTMLButtonElement>("[data-bulk-action='use']")!);
    const again = await present(() => found.querySelector<HTMLElement>("[data-bulk-summary='use']"));
    expect(again).toHaveTextContent(t("compare.bulk.summary.use", { count: 2 }));
    expect(again.querySelector("[data-bulk-skip]")).toBeNull();
  });
});
