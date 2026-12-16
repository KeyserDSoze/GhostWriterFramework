import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  BIBLE_DECISIONS_FILE,
  BIBLE_THEMES_FILE,
  BIBLE_VISION_FILE,
  BIBLE_WORLD_FILE,
  OUTLINE_BOOK_FILE,
  VISION_ITEMS_MAX,
  VISION_SECTIONS,
  VISION_SECTION_LABELS,
  captureDecision,
  emptyBibleVision,
  proposeVisionItems,
  readBibleVision,
  serializeBibleThemes,
  serializeBibleVision,
  serializeBibleWorld,
  serializeOutlineBook,
  setVisionItemStatus,
  type VisionItem,
  type VisionSection,
} from "narrarium-engine";
import { MemoryBookStore } from "narrarium-engine/testing";
import i18n from "@/i18n";
import "@/i18n/constitution";
import { ConstitutionSection } from "@/components/outline/bible/ConstitutionSection";
import { BibleSaveProvider, useBibleSaveRegistry } from "@/components/outline/bible/bibleParts";
import { applyConstitutionChange, applyConstitutionChanges, composeConstitution, constitutionCommitMessage, draftChanges, visibleParts } from "@/outline/constitutionModel";
import { browserOutlineSource, storeOutlineSource, type OutlineSource } from "@/outline/outlineSource";
import { listUnpushedLocalCommits, putLocalRepository, removeLocalRepository } from "@/repository/localRepository";
import { captureRepositoryOperationScope } from "@/repository/repositoryOperationScope";
import { useAuthStore } from "@/store/authStore";
import type { BookEntry } from "@/types/settings";
import { BOOK_ENTRY_FIELDS, projectFilesOf } from "./helpers/projectTree";
import { putCleanLocalFile } from "./helpers/localRepositorySeed";
import { polyfillRadix } from "./helpers/radix";
import { accessibilityProblems } from "./helpers/a11y";

// The Constitution («Costituzione narrativa») in the Bible: the items of `bible/vision.md` with whose each one is, what the other files already say (read, never
// copied), and what the author does with them: every action is one commit that expects the file as it was read, and a status changes only by the engine's rules.

const t = (key: string, options?: Record<string, unknown>) => i18n.t(key, options) as string;
const IDEA = "A harbor town built on glass hides a lie that the tide will tell.";
const NOW = new Date("2026-11-28T08:00:00.000Z");

function visionFile(): string {
  const value = emptyBibleVision();
  value.sections.experience.push({ id: "v-001", text: "The reader should feel the tide coming.", status: "author", kind: "intent", by: "author", date: "2026-11-20" });
  value.sections.principles.push({ id: "v-002", text: "No one is saved by chance.", status: "locked", kind: "constraint", by: "author", date: "2026-11-20", history: [{ at: "2026-11-21T10:00:00.000Z", by: "author", from: "author", to: "locked" }] });
  value.sections.identity.push({ id: "v-003", text: "A mystery that is really a family novel.", status: "adopted", kind: "recommendation", by: "brainstormer", date: "2026-11-22", history: [{ at: "2026-11-23T09:00:00.000Z", by: "director", from: "proposed", to: "adopted" }] });
  value.sections.messages_primary.push({ id: "v-004", text: "Guilt can be inherited.", status: "proposed", kind: "recommendation", by: "brainstormer", date: "2026-11-25", source: "bible/themes.md", reason: "The keeper hides his son." });
  value.sections.avoid.push({ id: "v-005", text: "No dream sequences.", status: "proposed", kind: "recommendation", by: "director", date: "2026-11-26" });
  value.sections.purpose.push({ id: "v-006", text: "To teach a moral.", status: "rejected", kind: "recommendation", by: "copilot", date: "2026-11-24", history: [{ at: "2026-11-24T12:00:00.000Z", by: "author", from: "proposed", to: "rejected", reason: "Too preachy." }] });
  return serializeBibleVision(value, null);
}

function decisionsFile(): string {
  const locked = captureDecision(null, { decision: "Elio is the keeper's son.", by: "author", status: "locked" }, NOW) as { content: string };
  return (captureDecision(locked.content, { decision: "Mara leaves in the end.", by: "brainstorming" }, NOW) as { content: string }).content;
}

function bookFiles(overrides: Record<string, string> = {}): Record<string, string> {
  return {
    [BIBLE_VISION_FILE]: visionFile(),
    [BIBLE_THEMES_FILE]: serializeBibleThemes({ themes: ["Memory and guilt", "The sea as a judge"], tone: "Melancholic and dry", audience: "Adult readers of literary mysteries" }, null),
    [BIBLE_WORLD_FILE]: serializeBibleWorld({ rules: ["Glass remembers what it reflects."] }, null),
    [BIBLE_DECISIONS_FILE]: decisionsFile(),
    [OUTLINE_BOOK_FILE]: serializeOutlineBook({ body: IDEA, origin: "author" }),
    "chapters/001-wake/chapter.md": "---\ntype: chapter\n---\n",
    ...overrides,
  };
}

const visionOf = (store: MemoryBookStore) => readBibleVision(store.files.get(BIBLE_VISION_FILE)).value;
function itemIn(store: MemoryBookStore, id: string): (VisionItem & { section: VisionSection }) | undefined {
  const vision = visionOf(store);
  for (const section of VISION_SECTIONS) {
    const item = vision.sections[section].find((entry) => entry.id === id);
    if (item) return { ...item, section };
  }
  return undefined;
}

const root = () => document.querySelector<HTMLElement>("[data-constitution]")!;
const row = (id: string) => document.querySelector<HTMLElement>(`[data-vision-item="${id}"]`);
const rowOf = (id: string) => {
  const found = row(id);
  if (!found) throw new Error(`${id} is not shown`);
  return found;
};
const part = (section: VisionSection) => document.querySelector<HTMLElement>(`[data-vision-section="${section}"]`);
const badge = (id: string) => rowOf(id).querySelector<HTMLElement>("[data-vision-badge]")!;
const shownIds = () => [...document.querySelectorAll<HTMLElement>("[data-vision-item]")].map((element) => element.dataset.visionItem);
const actionNames = (id: string) => within(within(rowOf(id)).getByRole("group", { name: t("constitution.actions.label", { id }) })).queryAllByRole("button").map((button) => button.getAttribute("aria-label") ?? button.textContent);
const feedback = () => document.querySelector<HTMLElement>("[data-constitution-feedback]");

async function ready(state = "ready"): Promise<HTMLElement> {
  return waitFor(() => {
    const found = root();
    if (!found || found.dataset.constitution !== state) throw new Error(`the Constitution is not ${state} yet`);
    return found;
  });
}

async function show(store: MemoryBookStore, language: string, state = "ready") {
  const source = storeOutlineSource(store);
  const commit = vi.spyOn(source, "commit");
  const onSaved = vi.fn();
  const view = render(<ConstitutionSection source={source} refreshKey="0" language={language} onSaved={onSaved} />);
  const element = await ready(state);
  return { source, commit, onSaved, view, element };
}

beforeAll(() => {
  polyfillRadix();
});

afterEach(async () => {
  cleanup();
  await act(async () => {
    await i18n.changeLanguage("en");
  });
});

describe.each(["en", "it"] as const)("the Constitution in the Bible (%s)", (language) => {
  const label = (section: VisionSection) => VISION_SECTION_LABELS[section][language];

  beforeEach(async () => {
    await act(async () => {
      await i18n.changeLanguage(language);
    });
  });

  it("shows every part with its items: the status in words, who wrote it and when, its source and why", async () => {
    expect(i18n.resolvedLanguage).toBe(language);
    expect(t("constitution.status.author")).toBe(language === "it" ? "Tua" : "Yours");
    const store = new MemoryBookStore(bookFiles());
    const { element } = await show(store, language);
    for (const section of VISION_SECTIONS) {
      expect(within(element).getByRole("heading", { name: label(section) })).toBeInTheDocument();
      expect(part(section)).toHaveTextContent(t(`constitution.hint.${section}`));
    }
    expect(rowOf("v-001").closest("[data-vision-section]")).toHaveAttribute("data-vision-section", "experience");
    expect(badge("v-001")).toHaveTextContent(t("constitution.status.author"));
    expect(badge("v-002")).toHaveTextContent(t("constitution.status.locked"));
    expect(badge("v-003")).toHaveTextContent(t("constitution.status.adopted"));
    expect(badge("v-004")).toHaveTextContent(t("constitution.status.proposed.brainstormer"));
    expect(badge("v-005")).toHaveTextContent(t("constitution.status.proposed.director"));
    expect(badge("v-006")).toHaveTextContent(t("constitution.status.rejected"));
    expect(rowOf("v-004")).toHaveAttribute("data-vision-status", "proposed");
    expect(rowOf("v-004")).toHaveTextContent("Guilt can be inherited.");
    expect(rowOf("v-004")).toHaveTextContent(t("constitution.written.brainstormer"));
    expect(rowOf("v-004")).toHaveTextContent("2026-11-25");
    expect(rowOf("v-004")).toHaveTextContent(t("constitution.source", { source: "bible/themes.md" }));
    expect(rowOf("v-004")).toHaveTextContent(t("constitution.why", { reason: "The keeper hides his son." }));
    expect(rowOf("v-001")).toHaveTextContent(t("constitution.written.author"));
    expect(rowOf("v-003")).toHaveTextContent(t("constitution.written.brainstormer"));
    expect(rowOf("v-006")).toHaveTextContent(t("constitution.rejectedWhy", { reason: "Too preachy." }));
    // The history of a status says who changed it, from what to what.
    expect(rowOf("v-003")).toHaveTextContent(t("constitution.history.entry", { date: "2026-11-23", from: t("constitution.history.word.proposed"), to: t("constitution.history.word.adopted"), who: t("constitution.history.who.director") }));
    // What the author may do with each item depends on whose it is.
    expect(actionNames("v-001")).toEqual([t("constitution.actions.editFor", { id: "v-001" }), t("constitution.actions.lockFor", { id: "v-001" }), t("constitution.actions.removeFor", { id: "v-001" })]);
    expect(actionNames("v-002")).toEqual([t("constitution.actions.unlockFor", { id: "v-002" })]);
    expect(rowOf("v-002")).toHaveTextContent(t("constitution.actions.lockedHint"));
    expect(actionNames("v-003")).toEqual([t("constitution.actions.adoptFor", { id: "v-003" }), t("constitution.actions.rejectFor", { id: "v-003" })]);
    expect(actionNames("v-004")).toEqual([t("constitution.actions.adoptFor", { id: "v-004" }), t("constitution.actions.rejectFor", { id: "v-004" })]);
    expect(actionNames("v-006")).toEqual([t("constitution.actions.adoptFor", { id: "v-006" })]);
    expect(part("boundaries")).toHaveTextContent(t("constitution.empty.section"));
    // What a screen reader and a keyboard need of this screen: every action and field named, no dangling reference, no skipped heading (A75).
    expect(accessibilityProblems()).toEqual([]);
  });

  it("shows what the other files already say, read-only and from their file, and never copies it into vision.md", async () => {
    const store = new MemoryBookStore(bookFiles());
    const { element } = await show(store, language);
    const references = element.querySelector<HTMLElement>("[data-constitution-references]")!;
    const reference = (key: string) => references.querySelector<HTMLElement>(`[data-constitution-reference="${key}"]`)!;
    const from = (file: string) => references.querySelector<HTMLElement>(`[data-constitution-from="${file}"]`)!;
    expect(reference("description")).toHaveTextContent(IDEA);
    expect(from(OUTLINE_BOOK_FILE)).toHaveTextContent(t("constitution.references.from", { file: OUTLINE_BOOK_FILE }));
    expect(from(OUTLINE_BOOK_FILE)).toContainElement(reference("description"));
    expect(reference("audience")).toHaveTextContent("Adult readers of literary mysteries");
    expect(reference("tone")).toHaveTextContent("Melancholic and dry");
    expect(reference("themes")).toHaveTextContent("Memory and guilt");
    expect(reference("themes")).toHaveTextContent("The sea as a judge");
    expect(from(BIBLE_THEMES_FILE)).toHaveTextContent(t("constitution.references.from", { file: BIBLE_THEMES_FILE }));
    expect(from(BIBLE_THEMES_FILE)).toContainElement(reference("tone"));
    expect(reference("worldRules")).toHaveTextContent("Glass remembers what it reflects.");
    expect(from(BIBLE_WORLD_FILE)).toContainElement(reference("worldRules"));
    expect(reference("lockedDecisions")).toHaveTextContent("Elio is the keeper's son.");
    expect(reference("lockedDecisions")).not.toHaveTextContent("Mara leaves in the end.");
    expect(from(BIBLE_DECISIONS_FILE)).toContainElement(reference("lockedDecisions"));
    // Read-only: nothing there can be changed from here.
    expect(within(references).queryAllByRole("button")).toEqual([]);
    expect(within(references).queryAllByRole("textbox")).toEqual([]);

    // An action of the author writes vision.md only, and nothing the other files say.
    fireEvent.click(screen.getByRole("button", { name: t("constitution.actions.lockFor", { id: "v-001" }) }));
    await waitFor(() => expect(itemIn(store, "v-001")?.status).toBe("locked"));
    expect(store.commits.map((commit) => commit.paths)).toEqual([[BIBLE_VISION_FILE]]);
    const written = store.files.get(BIBLE_VISION_FILE)!;
    for (const copied of [IDEA, "Adult readers", "Melancholic", "Memory and guilt", "Glass remembers", "Elio is the keeper"]) expect(written).not.toContain(copied);
  });

  it("says how many proposals wait for the author, and the filter shows everything, what binds, or only the proposals", async () => {
    const store = new MemoryBookStore(bookFiles());
    const { element } = await show(store, language);
    const summary = element.querySelector<HTMLElement>("[data-constitution-summary]")!;
    expect(summary).toHaveTextContent(t("constitution.summary.proposals", { count: 2 }));
    expect(summary).toHaveTextContent(t("constitution.summary.binding", { count: 3 }));
    expect(shownIds()).toEqual(["v-001", "v-003", "v-004", "v-006", "v-002", "v-005"]);

    const filter = screen.getByLabelText(t("constitution.filter.label")) as HTMLSelectElement;
    expect([...filter.options].map((option) => [option.value, option.textContent])).toEqual([["all", t("constitution.filter.all")], ["binding", t("constitution.filter.binding")], ["proposals", t("constitution.filter.proposals")]]);
    fireEvent.change(filter, { target: { value: "binding" } });
    expect(shownIds()).toEqual(["v-001", "v-003", "v-002"]);
    expect(element.querySelector("[data-constitution-references]")).toBeInTheDocument();

    fireEvent.change(filter, { target: { value: "proposals" } });
    expect(shownIds()).toEqual(["v-004", "v-005"]);
    expect([...document.querySelectorAll<HTMLElement>("[data-vision-section]")].map((element) => element.dataset.visionSection)).toEqual(["messages_primary", "avoid"]);
    expect(element.querySelector("[data-constitution-references]")).not.toBeInTheDocument();

    fireEvent.change(filter, { target: { value: "all" } });
    expect(shownIds()).toHaveLength(6);
    // The summary leads to the proposals in one step.
    fireEvent.click(within(summary).getByRole("button", { name: t("constitution.summary.review") }));
    expect(filter.value).toBe("proposals");
    expect(shownIds()).toEqual(["v-004", "v-005"]);
  });

  it("adopts a proposal as the author's in one commit that expects the file as read, keeping who proposed it and the history", async () => {
    const store = new MemoryBookStore(bookFiles());
    const read = (await store.read(BIBLE_VISION_FILE))!;
    const { commit, onSaved } = await show(store, language);
    fireEvent.click(screen.getByRole("button", { name: t("constitution.actions.adoptFor", { id: "v-004" }) }));
    await waitFor(() => expect(itemIn(store, "v-004")?.status).toBe("author"));
    expect(commit).toHaveBeenCalledTimes(1);
    expect(commit.mock.calls[0][0]).toEqual([{ path: BIBLE_VISION_FILE, content: store.files.get(BIBLE_VISION_FILE), expectedHash: read.hash }]);
    const adopted = itemIn(store, "v-004")!;
    expect(adopted).toMatchObject({ section: "messages_primary", by: "brainstormer", text: "Guilt can be inherited." });
    expect(adopted.history).toEqual([{ at: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/), by: "author", from: "proposed", to: "author" }]);
    await waitFor(() => expect(feedback()).toHaveTextContent(t("constitution.saved.adopt", { id: "v-004" })));
    expect(feedback()).toHaveAttribute("role", "status");
    await waitFor(() => expect(badge("v-004")).toHaveTextContent(t("constitution.status.author")));
    expect(onSaved).toHaveBeenCalledTimes(1);
    // The other items are as they were.
    expect(itemIn(store, "v-005")?.status).toBe("proposed");
    expect(itemIn(store, "v-002")?.status).toBe("locked");
  });

  it("locks an item of the author's and unlocks it: each a change of status by the author, in the history", async () => {
    const store = new MemoryBookStore(bookFiles());
    await show(store, language);
    fireEvent.click(screen.getByRole("button", { name: t("constitution.actions.lockFor", { id: "v-001" }) }));
    await waitFor(() => expect(itemIn(store, "v-001")?.status).toBe("locked"));
    expect(itemIn(store, "v-001")?.history).toEqual([{ at: expect.any(String), by: "author", from: "author", to: "locked" }]);
    await waitFor(() => expect(feedback()).toHaveTextContent(t("constitution.saved.lock", { id: "v-001" })));
    expect(badge("v-001")).toHaveTextContent(t("constitution.status.locked"));
    expect(actionNames("v-001")).toEqual([t("constitution.actions.unlockFor", { id: "v-001" })]);
    // The focus stays with the item: on what the author can do with it now.
    expect(screen.getByRole("button", { name: t("constitution.actions.unlockFor", { id: "v-001" }) })).toHaveFocus();

    fireEvent.click(screen.getByRole("button", { name: t("constitution.actions.unlockFor", { id: "v-001" }) }));
    await waitFor(() => expect(itemIn(store, "v-001")?.status).toBe("author"));
    expect(itemIn(store, "v-001")?.history?.map((entry) => [entry.by, entry.from, entry.to])).toEqual([["author", "author", "locked"], ["author", "locked", "author"]]);
    expect(store.commits).toHaveLength(2);
  });

  it("rejects a proposal with the reason the author gives", async () => {
    const store = new MemoryBookStore(bookFiles());
    await show(store, language);
    fireEvent.click(screen.getByRole("button", { name: t("constitution.actions.rejectFor", { id: "v-005" }) }));
    const reason = within(rowOf("v-005")).getByLabelText(t("constitution.reject.reason", { id: "v-005" }));
    expect(reason).toHaveFocus();
    fireEvent.change(reason, { target: { value: "The book needs one dream." } });
    fireEvent.click(within(rowOf("v-005")).getByRole("button", { name: t("constitution.reject.confirm") }));
    await waitFor(() => expect(itemIn(store, "v-005")?.status).toBe("rejected"));
    expect(itemIn(store, "v-005")?.history).toEqual([{ at: expect.any(String), by: "author", from: "proposed", to: "rejected", reason: "The book needs one dream." }]);
    await waitFor(() => expect(rowOf("v-005")).toHaveTextContent(t("constitution.rejectedWhy", { reason: "The book needs one dream." })));
    expect(store.commits).toHaveLength(1);
  });

  it("adds an item of the author's to a part, and edits the text of one of the author's", async () => {
    const store = new MemoryBookStore(bookFiles());
    await show(store, language);
    // Only the author's own items can be edited: a locked one, a proposal, an adopted one cannot.
    for (const id of ["v-002", "v-003", "v-004"]) expect(within(rowOf(id)).queryByRole("button", { name: t("constitution.actions.editFor", { id }) })).not.toBeInTheDocument();

    const opener = screen.getByRole("button", { name: t("constitution.add.openFor", { section: label("purpose") }) });
    fireEvent.click(opener);
    const text = within(part("purpose")!).getByLabelText(t("constitution.add.label", { section: label("purpose") }));
    expect(text).toHaveFocus();
    fireEvent.change(text, { target: { value: "  To make the reader forgive.  " } });
    fireEvent.click(within(part("purpose")!).getByRole("button", { name: t("constitution.add.save") }));
    await waitFor(() => expect(itemIn(store, "v-007")).toBeDefined());
    expect(itemIn(store, "v-007")).toMatchObject({ section: "purpose", text: "To make the reader forgive.", status: "author", kind: "intent", by: "author", date: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) });
    await waitFor(() => expect(feedback()).toHaveTextContent(t("constitution.saved.add", { section: label("purpose") })));
    expect(row("v-007")).toBeInTheDocument();
    expect(within(part("purpose")!).queryByLabelText(t("constitution.add.label", { section: label("purpose") }))).not.toBeInTheDocument();
    expect(opener).toHaveFocus();

    fireEvent.click(screen.getByRole("button", { name: t("constitution.actions.editFor", { id: "v-001" }) }));
    const edit = within(rowOf("v-001")).getByLabelText(t("constitution.edit.label", { id: "v-001" })) as HTMLTextAreaElement;
    expect(edit.value).toBe("The reader should feel the tide coming.");
    fireEvent.change(edit, { target: { value: "The reader should hear the tide before seeing it." } });
    fireEvent.click(within(rowOf("v-001")).getByRole("button", { name: t("constitution.edit.save") }));
    await waitFor(() => expect(itemIn(store, "v-001")?.text).toBe("The reader should hear the tide before seeing it."));
    expect(itemIn(store, "v-001")).toMatchObject({ status: "author", by: "author", date: "2026-11-20" });
    await waitFor(() => expect(feedback()).toHaveTextContent(t("constitution.saved.edit", { id: "v-001" })));
    expect(store.commits).toHaveLength(2);
  });

  it("says why a save is off: nothing written yet for a new item, nothing changed for an edit, and the references to the other files stay closed until asked", async () => {
    const store = new MemoryBookStore(bookFiles());
    await show(store, language);
    fireEvent.click(screen.getByRole("button", { name: t("constitution.add.openFor", { section: label("purpose") }) }));
    const add = within(part("purpose")!).getByRole("button", { name: t("constitution.add.save") });
    expect(add).toBeDisabled();
    expect(add).toHaveAccessibleDescription(t("constitution.disabled.empty"));
    fireEvent.change(within(part("purpose")!).getByLabelText(t("constitution.add.label", { section: label("purpose") })), { target: { value: "To make the reader forgive." } });
    expect(add).toBeEnabled();
    expect(add).not.toHaveAccessibleDescription(t("constitution.disabled.empty"));

    fireEvent.click(screen.getByRole("button", { name: t("constitution.actions.editFor", { id: "v-001" }) }));
    const save = within(rowOf("v-001")).getByRole("button", { name: t("constitution.edit.save") });
    expect(save).toBeDisabled();
    expect(save).toHaveAccessibleDescription(t("constitution.disabled.same"));
    const edit = within(rowOf("v-001")).getByLabelText(t("constitution.edit.label", { id: "v-001" }));
    fireEvent.change(edit, { target: { value: "  " } });
    expect(save).toHaveAccessibleDescription(t("constitution.disabled.empty"));
    fireEvent.change(edit, { target: { value: "Another text." } });
    expect(save).toBeEnabled();

    const references = document.querySelector<HTMLDetailsElement>("[data-constitution-references]")!;
    expect(references.tagName).toBe("DETAILS");
    expect(references.open).toBe(false);
    expect(references.querySelector("summary")).toHaveTextContent(t("constitution.references.title"));
  });

  it("asks before removing an item of the author's, and writes nothing when the author keeps it", async () => {
    const store = new MemoryBookStore(bookFiles());
    await show(store, language);
    fireEvent.click(screen.getByRole("button", { name: t("constitution.actions.removeFor", { id: "v-001" }) }));
    let dialog = await screen.findByRole("dialog", { name: t("constitution.remove.title") });
    expect(dialog).toHaveTextContent("The reader should feel the tide coming.");
    fireEvent.click(within(dialog).getByRole("button", { name: t("constitution.remove.cancel") }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(store.commits).toHaveLength(0);
    expect(itemIn(store, "v-001")).toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: t("constitution.actions.removeFor", { id: "v-001" }) }));
    dialog = await screen.findByRole("dialog", { name: t("constitution.remove.title") });
    fireEvent.click(within(dialog).getByRole("button", { name: t("constitution.remove.confirm") }));
    await waitFor(() => expect(itemIn(store, "v-001")).toBeUndefined());
    await waitFor(() => expect(row("v-001")).not.toBeInTheDocument());
    expect(store.commits).toHaveLength(1);
    expect(feedback()).toHaveTextContent(t("constitution.saved.remove", { id: "v-001" }));
  });

  it("a save that finds the file changed elsewhere says so, offers Reload, and writes nothing over it", async () => {
    const store = new MemoryBookStore(bookFiles());
    const { commit } = await show(store, language);
    // Meanwhile the director proposes an item: the file is no longer the one the page read.
    const elsewhere = proposeVisionItems(store.files.get(BIBLE_VISION_FILE), [{ section: "purpose", text: "To make the reader forgive." }], "director", NOW).content;
    store.write(BIBLE_VISION_FILE, elsewhere);
    fireEvent.click(screen.getByRole("button", { name: t("constitution.actions.adoptFor", { id: "v-004" }) }));
    const conflict = await waitFor(() => {
      const found = document.querySelector<HTMLElement>("[data-constitution-conflict]");
      if (!found) throw new Error("no conflict yet");
      return found;
    });
    expect(conflict).toHaveAttribute("role", "alert");
    expect(conflict).toHaveTextContent(t("constitution.conflict", { file: BIBLE_VISION_FILE }));
    expect(commit).toHaveBeenCalledTimes(1);
    expect(store.commits).toHaveLength(0);
    expect(store.files.get(BIBLE_VISION_FILE)).toBe(elsewhere);
    expect(row("v-007")).not.toBeInTheDocument();

    fireEvent.click(within(conflict).getByRole("button", { name: t("constitution.reload") }));
    await waitFor(() => expect(row("v-007")).toBeInTheDocument());
    expect(document.querySelector("[data-constitution-conflict]")).not.toBeInTheDocument();
    expect(badge("v-007")).toHaveTextContent(t("constitution.status.proposed.director"));

    // On the file as it is now, the same action goes through and keeps what was added elsewhere.
    fireEvent.click(screen.getByRole("button", { name: t("constitution.actions.adoptFor", { id: "v-004" }) }));
    await waitFor(() => expect(itemIn(store, "v-004")?.status).toBe("author"));
    expect(itemIn(store, "v-007")?.status).toBe("proposed");
  });

  it("an unreadable vision.md is shown as an error with the file to fix, offers no edit, and is never rewritten", async () => {
    const broken = "---\nexperience: [unclosed\n---\n\nNotes.\n";
    const store = new MemoryBookStore(bookFiles({ [BIBLE_VISION_FILE]: broken }));
    const { element } = await show(store, language, "unreadable");
    const alert = element.querySelector<HTMLElement>("[data-constitution-unreadable]")!;
    expect(alert).toHaveAttribute("role", "alert");
    expect(alert).toHaveTextContent(t("constitution.unreadable.title", { file: BIBLE_VISION_FILE }));
    expect(alert).toHaveTextContent("the frontmatter cannot be read");
    expect(element.querySelectorAll("[data-vision-item]")).toHaveLength(0);
    expect(element.querySelectorAll("[data-vision-section]")).toHaveLength(0);
    expect(within(element).queryAllByRole("textbox")).toEqual([]);
    expect(within(element).queryAllByRole("button").map((button) => button.textContent)).toEqual([t("constitution.reload")]);
    // What the other files say is still there.
    expect(element.querySelector("[data-constitution-reference=\"themes\"]")).toHaveTextContent("Memory and guilt");
    expect(store.files.get(BIBLE_VISION_FILE)).toBe(broken);
    expect(store.commits).toHaveLength(0);
    cleanup();

    // A file whose YAML reads but whose items do not is refused the same way: an unknown status is never taken as the author's word.
    const unknown = "---\ntype: bible\nexperience:\n  - id: v-001\n    text: The tide decides.\n    status: maybe\n---\n";
    const second = new MemoryBookStore(bookFiles({ [BIBLE_VISION_FILE]: unknown }));
    const shown = await show(second, language, "unreadable");
    expect(shown.element.querySelector("[data-constitution-unreadable]")).toHaveTextContent("unknown status");
    expect(within(shown.element).queryByRole("button", { name: t("constitution.add.openFor", { section: label("experience") }) })).not.toBeInTheDocument();
    expect(second.files.get(BIBLE_VISION_FILE)).toBe(unknown);
  });

  it("a book without a Constitution shows every part empty, and the first item of the author's creates bible/vision.md", async () => {
    const files = bookFiles();
    delete files[BIBLE_VISION_FILE];
    const store = new MemoryBookStore(files);
    const { commit, element } = await show(store, language);
    expect(element.querySelectorAll("[data-vision-item]")).toHaveLength(0);
    expect(element.querySelectorAll("[data-vision-section]")).toHaveLength(VISION_SECTIONS.length);
    expect(element.querySelector("[data-constitution-summary]")).toHaveTextContent(t("constitution.summary.noProposals"));
    expect(part("experience")).toHaveTextContent(t("constitution.empty.section"));
    fireEvent.click(screen.getByRole("button", { name: t("constitution.add.openFor", { section: label("experience") }) }));
    fireEvent.change(within(part("experience")!).getByLabelText(t("constitution.add.label", { section: label("experience") })), { target: { value: "Wonder, then dread." } });
    fireEvent.click(within(part("experience")!).getByRole("button", { name: t("constitution.add.save") }));
    await waitFor(() => expect(itemIn(store, "v-001")).toMatchObject({ section: "experience", text: "Wonder, then dread.", status: "author", by: "author" }));
    expect(commit.mock.calls[0][0]).toEqual([{ path: BIBLE_VISION_FILE, content: expect.any(String), expectedHash: null }]);
    await waitFor(() => expect(badge("v-001")).toHaveTextContent(t("constitution.status.author")));
  });

  it("keeps an edit draft over a change elsewhere: an unrelated change saves on the file as it is now, a change to the same item is said and never overwritten", async () => {
    const store = new MemoryBookStore(bookFiles());
    const source = storeOutlineSource(store);
    const view = render(<ConstitutionSection source={source} refreshKey="0" language={language} />);
    await ready();
    fireEvent.click(screen.getByRole("button", { name: t("constitution.actions.editFor", { id: "v-001" }) }));
    fireEvent.change(within(rowOf("v-001")).getByLabelText(t("constitution.edit.label", { id: "v-001" })), { target: { value: "The tide is a character." } });

    // An agent proposes something else: the page reads the file again, the draft stays and saves over the new file.
    store.write(BIBLE_VISION_FILE, proposeVisionItems(store.files.get(BIBLE_VISION_FILE), [{ section: "avoid", text: "No talking animals." }], "brainstormer", NOW).content);
    view.rerender(<ConstitutionSection source={source} refreshKey="1" language={language} />);
    await waitFor(() => expect(row("v-007")).toBeInTheDocument());
    expect((within(rowOf("v-001")).getByLabelText(t("constitution.edit.label", { id: "v-001" })) as HTMLTextAreaElement).value).toBe("The tide is a character.");
    expect(screen.queryByText(t("design.bible.changedElsewhere"))).not.toBeInTheDocument();
    fireEvent.click(within(rowOf("v-001")).getByRole("button", { name: t("constitution.edit.save") }));
    await waitFor(() => expect(itemIn(store, "v-001")?.text).toBe("The tide is a character."));
    expect(itemIn(store, "v-007")?.text).toBe("No talking animals.");
    await waitFor(() => expect(feedback()).toHaveTextContent(t("constitution.saved.edit", { id: "v-001" })));

    // The same item changed elsewhere: the draft is kept, said, and not saved over it.
    fireEvent.click(screen.getByRole("button", { name: t("constitution.actions.editFor", { id: "v-001" }) }));
    fireEvent.change(within(rowOf("v-001")).getByLabelText(t("constitution.edit.label", { id: "v-001" })), { target: { value: "My draft." } });
    const changed = readBibleVision(store.files.get(BIBLE_VISION_FILE)).value;
    changed.sections.experience[0].text = "Changed in another tab.";
    store.write(BIBLE_VISION_FILE, serializeBibleVision(changed, store.files.get(BIBLE_VISION_FILE)));
    const commits = store.commits.length;
    view.rerender(<ConstitutionSection source={source} refreshKey="2" language={language} />);
    await waitFor(() => expect(rowOf("v-001")).toHaveTextContent("Changed in another tab."));
    expect(within(rowOf("v-001")).getByText(t("design.bible.changedElsewhere"))).toBeInTheDocument();
    fireEvent.click(within(rowOf("v-001")).getByRole("button", { name: t("constitution.edit.save") }));
    await waitFor(() => expect(feedback()).toHaveTextContent(t("constitution.refused.changed", { id: "v-001" })));
    expect(store.commits).toHaveLength(commits);
    expect(itemIn(store, "v-001")?.text).toBe("Changed in another tab.");
    fireEvent.click(within(rowOf("v-001")).getByRole("button", { name: t("design.bible.reloadDraft") }));
    expect((within(rowOf("v-001")).getByLabelText(t("constitution.edit.label", { id: "v-001" })) as HTMLTextAreaElement).value).toBe("Changed in another tab.");
  });
});

function PageSave({ source }: { source: OutlineSource }) {
  const saves = useBibleSaveRegistry();
  const [saved, setSaved] = useState("");
  return (
    <BibleSaveProvider value={saves.value}>
      <p data-page-dirty={String(saves.dirty)} />
      <button type="button" onClick={() => void saves.saveAll().then((result) => setSaved(String(result)))}>Save the page</button>
      <p data-page-saved={saved} />
      <ConstitutionSection source={source} refreshKey="0" language="en" />
    </BibleSaveProvider>
  );
}

describe("the Constitution and the page's single Save", () => {
  it("joins the drafts to the Save of the page: an addition and an edit are written in one commit", async () => {
    const store = new MemoryBookStore(bookFiles());
    render(<PageSave source={storeOutlineSource(store)} />);
    await ready();
    const dirty = () => document.querySelector<HTMLElement>("[data-page-dirty]")!.dataset.pageDirty;
    expect(dirty()).toBe("false");
    fireEvent.click(screen.getByRole("button", { name: t("constitution.add.openFor", { section: VISION_SECTION_LABELS.boundaries.en }) }));
    expect(dirty()).toBe("false");
    fireEvent.change(within(part("boundaries")!).getByLabelText(t("constitution.add.label", { section: VISION_SECTION_LABELS.boundaries.en })), { target: { value: "Nothing supernatural is ever explained." } });
    fireEvent.click(screen.getByRole("button", { name: t("constitution.actions.editFor", { id: "v-001" }) }));
    fireEvent.change(within(rowOf("v-001")).getByLabelText(t("constitution.edit.label", { id: "v-001" })), { target: { value: "The tide is the clock of the book." } });
    await waitFor(() => expect(dirty()).toBe("true"));

    fireEvent.click(screen.getByRole("button", { name: "Save the page" }));
    await waitFor(() => expect(document.querySelector<HTMLElement>("[data-page-saved]")!.dataset.pageSaved).toBe("true"));
    expect(store.commits).toHaveLength(1);
    expect(itemIn(store, "v-001")?.text).toBe("The tide is the clock of the book.");
    expect(itemIn(store, "v-007")).toMatchObject({ section: "boundaries", text: "Nothing supernatural is ever explained.", status: "author" });
    await waitFor(() => expect(dirty()).toBe("false"));
    await waitFor(() => expect(row("v-007")).toBeInTheDocument());
  });
});

describe("the Constitution on the book's local working copy", () => {
  const book: BookEntry = { id: "book-constitution", owner: "owner", repo: "constitution", ...BOOK_ENTRY_FIELDS, name: "The Glass Harbor", tokenIndex: null, addedAt: "2026-11-21T00:00:00.000Z" };
  let repoId = "";

  afterEach(async () => {
    if (repoId) await removeLocalRepository(repoId, captureRepositoryOperationScope());
    repoId = "";
    useAuthStore.setState({ user: null });
  });

  it("adopts a proposal as one local commit of the working copy, expecting the file as it read it", async () => {
    useAuthStore.setState({ user: { provider: "google", providerAccountId: "sub-writer", name: "Writer", email: "writer@example.com", picture: "" } });
    const scope = captureRepositoryOperationScope();
    const repo = await putLocalRepository({ bookId: book.id, owner: book.owner, repo: book.repo, branch: "main", defaultBranch: "main", remoteHeadSha: "head", clonedAt: "2026-11-21T00:00:00.000Z", cloneComplete: true }, scope);
    repoId = repo.id;
    for (const [path, text] of Object.entries(projectFilesOf(bookFiles()))) await putCleanLocalFile({ repoId: repo.id, path, kind: "text", text, size: new TextEncoder().encode(text).length });
    const source = browserOutlineSource(book, "main");
    render(<ConstitutionSection source={source} refreshKey="0" language="en" />);
    await ready();
    fireEvent.click(screen.getByRole("button", { name: t("constitution.actions.adoptFor", { id: "v-004" }) }));
    await waitFor(() => expect(feedback()).toHaveTextContent(t("constitution.saved.adopt", { id: "v-004" })));
    const [file] = await source.readFiles([BIBLE_VISION_FILE]);
    const adopted = readBibleVision(file.content).value.sections.messages_primary[0];
    expect(adopted).toMatchObject({ id: "v-004", status: "author", history: [{ by: "author", from: "proposed", to: "author" }] });
    const commits = await listUnpushedLocalCommits(repo.id);
    expect(commits.map((commit) => commit.message)).toEqual([constitutionCommitMessage([{ kind: "adopt", id: "v-004" }])]);
  });
});

describe("the model of the Constitution", () => {
  const filesOf = (overrides: Record<string, string> = {}) => Object.entries(bookFiles(overrides)).map(([path, content]) => ({ path, content, hash: `hash-of-${path}` }));
  const itemsOf = (model: ReturnType<typeof composeConstitution>) => model.parts.flatMap((entry) => entry.items);

  it("says what is shown: the items part by part, whose each one is, what the author may do, and the counts", () => {
    const model = composeConstitution(filesOf());
    expect(model.vision).toMatchObject({ readable: true, problems: [], hash: `hash-of-${BIBLE_VISION_FILE}` });
    expect(model.parts.map((entry) => entry.section)).toEqual([...VISION_SECTIONS]);
    expect(model.counts).toEqual({ total: 6, binding: 3, proposals: 2, locked: 1, rejected: 1 });
    const item = (id: string) => itemsOf(model).find((entry) => entry.id === id)!;
    expect(item("v-001")).toMatchObject({ section: "experience", binding: true, actions: ["edit", "lock", "remove"] });
    expect(item("v-002")).toMatchObject({ binding: true, actions: ["unlock"] });
    expect(item("v-003")).toMatchObject({ binding: true, actions: ["adopt", "reject"] });
    expect(item("v-004")).toMatchObject({ binding: false, actions: ["adopt", "reject"] });
    expect(item("v-006")).toMatchObject({ binding: false, actions: ["adopt"], rejection: { by: "author", reason: "Too preachy." } });
    expect(visibleParts(model, "all").map((entry) => entry.section)).toEqual([...VISION_SECTIONS]);
    expect(visibleParts(model, "binding").flatMap((entry) => entry.items.map((value) => value.id))).toEqual(["v-001", "v-003", "v-002"]);
    expect(visibleParts(model, "proposals").map((entry) => [entry.section, entry.items.map((value) => value.id)])).toEqual([["messages_primary", ["v-004"]], ["avoid", ["v-005"]]]);
  });

  it("takes what the other files say as references grouped by file, with the problem of a file that cannot be read", () => {
    const model = composeConstitution(filesOf({ [BIBLE_WORLD_FILE]: "---\nrules: [broken\n---\n" }));
    expect(model.references.map((group) => [group.file, group.parts.map((entry) => entry.key)])).toEqual([
      [OUTLINE_BOOK_FILE, ["description"]],
      [BIBLE_THEMES_FILE, ["audience", "tone", "themes"]],
      [BIBLE_WORLD_FILE, ["worldRules"]],
      [BIBLE_DECISIONS_FILE, ["lockedDecisions"]],
    ]);
    const group = (file: string) => model.references.find((entry) => entry.file === file)!;
    expect(group(OUTLINE_BOOK_FILE).parts[0].values).toEqual([{ text: IDEA }]);
    expect(group(BIBLE_THEMES_FILE).parts.map((entry) => entry.values.map((value) => value.text))).toEqual([["Adult readers of literary mysteries"], ["Melancholic and dry"], ["Memory and guilt", "The sea as a judge"]]);
    expect(group(BIBLE_DECISIONS_FILE).parts[0].values).toEqual([{ id: "d-001", text: "Elio is the keeper's son." }]);
    expect(group(BIBLE_WORLD_FILE).problem).toMatch(/frontmatter cannot be read/);
    expect(group(BIBLE_THEMES_FILE).problem).toBeUndefined();
    // A vision that cannot be read shows no item, and says why.
    const unreadable = composeConstitution(filesOf({ [BIBLE_VISION_FILE]: "---\nexperience: [x\n---\n" }));
    expect(unreadable.vision.readable).toBe(false);
    expect(unreadable.vision.problems[0]).toMatch(/frontmatter cannot be read/);
    expect(itemsOf(unreadable)).toEqual([]);
    // No vision yet: every part is empty and ready to be written, the file to create expected absent.
    const none = composeConstitution(filesOf().filter((file) => file.path !== BIBLE_VISION_FILE));
    expect(none.vision).toMatchObject({ readable: true, content: null, hash: null });
    expect(none.counts.total).toBe(0);
  });

  it("writes each action of the author through the engine's rules, and refuses what changed or cannot be written", () => {
    const content = visionFile();
    const read = (result: ReturnType<typeof applyConstitutionChange>) => {
      if ("refusal" in result) throw new Error(`refused: ${result.refusal}`);
      return readBibleVision(result.content).value;
    };
    const find = (vision: ReturnType<typeof read>, id: string) => VISION_SECTIONS.flatMap((section) => vision.sections[section]).find((item) => item.id === id);
    expect(find(read(applyConstitutionChange(content, { kind: "adopt", id: "v-004" }, NOW)), "v-004")).toMatchObject({ status: "author", history: [{ at: NOW.toISOString(), by: "author", from: "proposed", to: "author" }] });
    // The same change of status as the engine makes it for the author.
    const engine = setVisionItemStatus(content, "v-005", "rejected", { by: "author", reason: "Not this book." }, NOW);
    expect(applyConstitutionChange(content, { kind: "reject", id: "v-005", reason: " Not this book. " }, NOW)).toEqual({ ok: true, content: engine });
    expect(find(read(applyConstitutionChange(content, { kind: "lock", id: "v-001" }, NOW)), "v-001")?.status).toBe("locked");
    expect(find(read(applyConstitutionChange(content, { kind: "unlock", id: "v-002" }, NOW)), "v-002")?.status).toBe("author");
    expect(find(read(applyConstitutionChange(content, { kind: "adopt", id: "v-006" }, NOW)), "v-006")?.status).toBe("author");
    expect(find(read(applyConstitutionChange(content, { kind: "remove", id: "v-001" }, NOW)), "v-001")).toBeUndefined();
    expect(find(read(applyConstitutionChange(content, { kind: "add", section: "protected", text: "The ending." }, NOW)), "v-007")).toMatchObject({ text: "The ending.", status: "author", by: "author", kind: "intent", date: "2026-11-28" });
    expect(find(read(applyConstitutionChange(content, { kind: "edit", id: "v-001", base: "The reader should feel the tide coming.", text: "New." }, NOW)), "v-001")?.text).toBe("New.");

    // What the button assumed is no longer so: nothing is written.
    expect(applyConstitutionChange(content, { kind: "lock", id: "v-004" }, NOW)).toEqual({ ok: false, refusal: "changed", id: "v-004" });
    expect(applyConstitutionChange(content, { kind: "unlock", id: "v-001" }, NOW)).toEqual({ ok: false, refusal: "changed", id: "v-001" });
    expect(applyConstitutionChange(content, { kind: "reject", id: "v-001" }, NOW)).toEqual({ ok: false, refusal: "changed", id: "v-001" });
    expect(applyConstitutionChange(content, { kind: "remove", id: "v-002" }, NOW)).toEqual({ ok: false, refusal: "changed", id: "v-002" });
    expect(applyConstitutionChange(content, { kind: "edit", id: "v-002", base: "No one is saved by chance.", text: "x" }, NOW)).toEqual({ ok: false, refusal: "changed", id: "v-002" });
    expect(applyConstitutionChange(content, { kind: "edit", id: "v-001", base: "An older text.", text: "x" }, NOW)).toEqual({ ok: false, refusal: "changed", id: "v-001" });
    expect(applyConstitutionChange(content, { kind: "adopt", id: "v-099" }, NOW)).toEqual({ ok: false, refusal: "missing", id: "v-099" });
    expect(applyConstitutionChange(content, { kind: "add", section: "purpose", text: "   " }, NOW)).toEqual({ ok: false, refusal: "empty", section: "purpose" });
    expect(applyConstitutionChange(content, { kind: "add", section: "purpose", text: "x".repeat(1201) }, NOW)).toEqual({ ok: false, refusal: "tooLong", section: "purpose" });
    expect(applyConstitutionChange("---\nexperience: [x\n---\n", { kind: "add", section: "purpose", text: "x" }, NOW)).toEqual({ ok: false, refusal: "unreadable" });
    const full = emptyBibleVision();
    for (let index = 1; index <= VISION_ITEMS_MAX; index += 1) full.sections.avoid.push({ id: `v-${String(index).padStart(3, "0")}`, text: `Item ${index}`, status: "author", kind: "intent", by: "author", date: "2026-11-20" });
    expect(applyConstitutionChange(serializeBibleVision(full, null), { kind: "add", section: "avoid", text: "One more." }, NOW)).toEqual({ ok: false, refusal: "full", section: "avoid" });
    // The first vision of a book is a new file.
    expect(read(applyConstitutionChange(null, { kind: "add", section: "experience", text: "Wonder." }, NOW)).sections.experience).toEqual([{ id: "v-001", text: "Wonder.", status: "author", kind: "intent", by: "author", date: "2026-11-28" }]);
    // A write keeps the notes of the file, the keys the format does not manage and the unknown keys of an item.
    const annotated = visionFile().replace("schema_version: 1\n", "schema_version: 1\nmood: grey\n").replace("    reason: The keeper hides his son.\n", "    reason: The keeper hides his son.\n    weight: heavy\n").replace(/\n$/, "\nThe author's notes stay.\n");
    const adopted = applyConstitutionChange(annotated, { kind: "adopt", id: "v-004" }, NOW);
    expect(adopted.ok).toBe(true);
    if (adopted.ok) {
      expect(adopted.content).toContain("mood: grey");
      expect(adopted.content).toContain("weight: heavy");
      expect(adopted.content.trimEnd().endsWith("The author's notes stay.")).toBe(true);
    }
  });

  it("turns the drafts into the changes of one write, with a commit message that says them", () => {
    const changes = draftChanges({ purpose: "To forgive.", boundaries: "   ", identity: "" }, { "v-001": { base: "The reader should feel the tide coming.", value: "Tide." }, "v-002": { base: "Same.", value: "Same." } });
    expect(changes).toEqual([{ kind: "add", section: "purpose", text: "To forgive." }, { kind: "edit", id: "v-001", base: "The reader should feel the tide coming.", text: "Tide." }]);
    const result = applyConstitutionChanges(visionFile(), changes, NOW);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const vision = readBibleVision(result.content).value;
    expect(vision.sections.purpose.map((item) => item.text)).toEqual(["To teach a moral.", "To forgive."]);
    expect(vision.sections.experience[0].text).toBe("Tide.");
    expect(applyConstitutionChanges(visionFile(), [...changes, { kind: "lock", id: "v-004" }], NOW)).toEqual({ ok: false, refusal: "changed", id: "v-004" });
    expect(constitutionCommitMessage([{ kind: "adopt", id: "v-004" }])).toBe("Bible: Constitution, adopt v-004");
    expect(constitutionCommitMessage(changes)).toBe("Bible: Constitution, add an item to purpose; edit v-001");
  });
});
