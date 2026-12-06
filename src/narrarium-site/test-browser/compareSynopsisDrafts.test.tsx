import { cleanup, fireEvent, render, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  BIBLE_DECISIONS_FILE,
  BIBLE_VISION_FILE,
  OUTLINE_BOOK_FILE,
  OUTLINE_CHANGES_FILE,
  captureDecision,
  emptyBibleVision,
  outlineChapterPath,
  parseMarkdown,
  readDesignSnapshot,
  readOutlineChapter,
  readSynopsisCandidate,
  serializeBibleVision,
  serializeOutlineBook,
  serializeOutlineChapter,
  synopsisCandidatePath,
  writeSynopsisCandidate,
  type SynopsisCandidateInput,
} from "narrarium-engine";
import { MemoryBookStore } from "narrarium-engine/testing";

// The drafts of the Synopsis next to the entries they would replace: what an editorial run (or the autopilot, Brainstorming, the author) proposed never
// replaced an entry; the author keeps the current one, uses the draft, lets the Director choose (a real call, applied only with one more click), or writes a
// third version. Every action is one commit that expects what it read, and the panel shows what the store says after it. The AI is faked only at `fetch`
// (`useRoutedProvider`): the Director's call goes through the app's router to the integration and the model the route of the Director names (B51, A25).

import i18n from "@/i18n";
import "@/i18n/compare";
import SynopsisDraftsCompare from "@/components/compare/SynopsisDraftsCompare";
import { storeOutlineSource } from "@/outline/outlineSource";
import { DEFAULT_SETTINGS, type BookEntry } from "@/types/settings";
import { assertProvidersClean, failReply, hang } from "./helpers/fakeProvider";
import { accessibilityProblems } from "./helpers/a11y";
import { ROUTED, noCallExpected, useRoutedProvider, type RoutedCall, type RoutedProvider } from "./helpers/routedProvider";

const t = (key: string, options?: Record<string, unknown>) => i18n.t(key, options) as string;
const BOOK: BookEntry = { id: "book-1", owner: "local", repo: "book-1", name: "The Glass Harbor", tokenIndex: null, storageMode: "local-only", addedAt: "2026-11-21T00:00:00.000Z" };
const NOW = new Date("2026-12-01T09:00:00.000Z");
const IDEA = "A harbor town built on glass hides a lie that the tide will tell.";
const ACTIVE_BODY = "Mira arrives at the glass harbor.";
const DRAFT_BODY = "Mira arrives at the glass harbor at night, and the tide is already wrong.";
const VISION_LINE = "The reader should feel the tide coming.";

function visionFile(): string {
  const value = emptyBibleVision();
  value.sections.experience.push({ id: "v-001", text: VISION_LINE, status: "author", kind: "intent", by: "author", date: "2026-11-20" });
  return serializeBibleVision(value, null);
}

function bookFiles(extra: Record<string, string> = {}): Record<string, string> {
  return {
    [OUTLINE_BOOK_FILE]: serializeOutlineBook({ body: IDEA, origin: "author" }),
    [outlineChapterPath(1)]: serializeOutlineChapter({ number: 1, title: "Arrival", body: ACTIVE_BODY, origin: "author", frontmatter: { uid: "ch-arrival-01", summary: "The arrival, as the author wrote it." }, design: { goal: "Bring Mira home.", pov: ["Mira Vale"] } }),
    [outlineChapterPath(2)]: serializeOutlineChapter({ number: 2, title: "The key", body: "Mira finds the key.", origin: "author", frontmatter: { uid: "ch-key-02" } }),
    [outlineChapterPath(3)]: serializeOutlineChapter({ number: 3, title: "The vault", body: "Mira opens the vault.", origin: "author" }),
    [BIBLE_VISION_FILE]: visionFile(),
    ...extra,
  };
}

type CandidateSpec = Partial<Omit<SynopsisCandidateInput, "now">> & { id: string; number: number; title: string; body: string };

/** A candidate written as an editorial run writes it, on the entry as the store has it now. */
async function addCandidate(store: MemoryBookStore, spec: CandidateSpec): Promise<string> {
  const path = outlineChapterPath(spec.number);
  const file = await store.read(path);
  const active = file ? (await readOutlineChapter(path, spec.number, file.content, file.hash)).entry : null;
  const change = writeSynopsisCandidate({
    id: spec.id,
    target: active ? { kind: "entry", number: spec.number } : { kind: "new-entry", number: spec.number },
    op: spec.op ?? (active ? "update" : "create"),
    active: active ? { hash: active.hash, contentDigest: active.contentDigest } : null,
    origin: spec.origin ?? "editorial",
    run: spec.run ?? "run-7",
    round: spec.round ?? 2,
    now: NOW,
    title: spec.title,
    body: spec.body,
    ...(spec.design ? { design: spec.design } : {}),
    note: spec.note ?? "Sharper stakes from the first page.",
  });
  store.write(change.path, change.content!);
  return change.path;
}

function open(store: MemoryBookStore) {
  const onChanged = vi.fn();
  render(<MemoryRouter><SynopsisDraftsCompare book={BOOK} branch="main" source={storeOutlineSource(store)} refreshKey="1" language="en" onChanged={onChanged} /></MemoryRouter>);
  return { onChanged };
}

const section = () => waitFor(() => {
  const found = document.querySelector<HTMLElement>("[data-synopsis-drafts]");
  if (!found) throw new Error("the drafts are not ready yet");
  const pending = found.querySelector("[data-drafts-to-decide]");
  const toggle = found.querySelector<HTMLInputElement>("[data-show-drafts]");
  if (pending && (!toggle?.checked || !found.querySelector("li[data-draft-candidate]"))) throw new Error("the pending drafts have not opened yet");
  if (!pending && !found.querySelector("li[data-draft-candidate], [data-active-only]")) throw new Error("the drafts are not shown yet");
  return found;
});
const shownCard = (id: string) => document.querySelector<HTMLElement>(`li[data-draft-candidate='${id}']`);
const revealDraftCard = (id: string) => {
  const shown = shownCard(id);
  if (shown) return shown;
  const toggle = document.querySelector<HTMLInputElement>("[data-show-drafts]");
  if (!toggle) return null;
  if (!toggle.checked) fireEvent.click(toggle);
  const marker = document.querySelector<HTMLElement>(`[data-drafts-group] [data-draft-candidate='${id}']`);
  const menu = marker?.closest<HTMLElement>("[data-drafts-group]")?.querySelector<HTMLSelectElement>("[data-draft-select]");
  if (menu && menu.value !== id) fireEvent.change(menu, { target: { value: id } });
  return shownCard(id);
};
const card = (id: string) => revealDraftCard(id)!;
/** Waits until an element is there, and gives it. */
const present = <T extends Element>(find: () => T | null | undefined) => waitFor(() => {
  const element = find();
  if (!element) throw new Error("the element is not there yet");
  return element;
});
const action = (id: string, name: string) => card(id).querySelector<HTMLButtonElement>(`[data-draft-action='${name}']`)!;
const candidateIn = (store: MemoryBookStore, id: string) => readSynopsisCandidate(store.files.get(synopsisCandidatePath(id))).value!;
const changedPaths = (before: Record<string, string>, after: Record<string, string>) => [...new Set([...Object.keys(before), ...Object.keys(after)])].filter((path) => before[path] !== after[path]).sort();

/** The Director's reply, by labels: it finds which label holds the draft in the prompt its provider received. */
function directorReply(choose: "current" | "draft", reply: Record<string, unknown> = {}) {
  return ({ user }: RoutedCall) => {
    const a = /VERSION A:\n([\s\S]*?)\n\nVERSION B:/.exec(user)?.[1] ?? "";
    const draft = a.includes(DRAFT_BODY) ? "A" : "B";
    const current = draft === "A" ? "B" : "A";
    return {
      choice: choose === "draft" ? draft : current,
      rationale: "The draft sets the stakes on the first page.",
      strengths: { [draft]: ["Sharper stakes"], [current]: ["A calm opening"] },
      weaknesses: { [draft]: [], [current]: ["Nothing happens yet"] },
      risks: ["The night may feel rushed."],
      evidence: [{ version: draft, quote: "the tide is already wrong" }],
      decision_applicable: true,
      ...reply,
    };
  };
}

/** The requests of the Director: each through the route of the Director, to its integration and its model, forcing its function. */
function directorCalls(): RoutedCall[] {
  for (const call of ai.calls) expect([call.integration, call.model, call.tool]).toEqual([ROUTED.integration, ROUTED.model, "director_version_choice"]);
  return ai.calls;
}

let ai: RoutedProvider;

beforeAll(async () => {
  await i18n.changeLanguage("en");
});

beforeEach(async () => {
  await i18n.changeLanguage("en");
  ai = useRoutedProvider("director", noCallExpected);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  assertProvidersClean();
});

it("switches between all chapters and one chapter with jump, previous and next controls above and below", async () => {
  const store = new MemoryBookStore(bookFiles());
  await addCandidate(store, { id: "cand-one", number: 1, title: "Arrival by night", body: DRAFT_BODY });
  open(store);
  const found = await section();
  expect(found.querySelectorAll("[data-drafts-group]")).toHaveLength(3);
  fireEvent.click(found.querySelector<HTMLButtonElement>("[data-studio-chapters-one]")!);
  await waitFor(() => expect(found.querySelectorAll("[data-drafts-group]")).toHaveLength(1));
  expect(found.querySelectorAll("[data-studio-chapter-controls]")).toHaveLength(2);
  expect(found.querySelector("[data-studio-chapter-position]")).toHaveTextContent(t("compare.view.chapterPosition", { current: 1, total: 3 }));
  fireEvent.change(found.querySelector<HTMLSelectElement>("[data-studio-chapter-jump]")!, { target: { value: "3" } });
  await waitFor(() => expect(found.querySelector("[data-drafts-group='3']")).toBeInTheDocument());
  expect(new URL(window.location.href).searchParams.get("studioChapter")).toBe("3");
  fireEvent.click(found.querySelector<HTMLButtonElement>("[data-studio-chapter-previous]")!);
  await waitFor(() => expect(found.querySelector("[data-drafts-group='2']")).toBeInTheDocument());
  fireEvent.click(found.querySelector<HTMLButtonElement>("[data-studio-chapters-all]")!);
  await waitFor(() => expect(found.querySelectorAll("[data-drafts-group]")).toHaveLength(3));
  expect(new URL(window.location.href).searchParams.has("studioChapter")).toBe(false);
});

it("offers explicit maintenance to keep the newest pending proposal per chapter", async () => {
  const store = new MemoryBookStore(bookFiles());
  await addCandidate(store, { id: "cand-legacy-a", number: 1, title: "Earlier", body: "Earlier proposal." });
  await addCandidate(store, { id: "cand-legacy-z", number: 1, title: "Newest", body: "Newest proposal." });
  open(store);
  const found = await section();
  const banner = within(found).getByText(t("compare.consolidate.title", { count: 1 })).closest("[data-drafts-consolidate]") as HTMLElement;
  fireEvent.click(within(banner).getByRole("button", { name: t("compare.consolidate.action") }));
  expect(candidateIn(store, "cand-legacy-a").status).toBe("proposed");
  fireEvent.click(within(banner).getByRole("button", { name: t("compare.consolidate.confirm") }));
  await waitFor(() => expect(candidateIn(store, "cand-legacy-a").status).toBe("superseded"));
  expect(candidateIn(store, "cand-legacy-a").superseded_by).toBe("cand-legacy-z");
  expect(candidateIn(store, "cand-legacy-z").status).toBe("proposed");
});

describe.each(["en", "it"])("the drafts of the Synopsis, side by side (%s)", (language) => {
  beforeEach(async () => {
    await i18n.changeLanguage(language);
  });

  it("puts the active entry on the left and the draft on the right in one group per chapter, stacked on a phone, readable without a horizontal scroll (A21, A22)", async () => {
    const store = new MemoryBookStore(bookFiles());
    await addCandidate(store, { id: "cand-one", number: 1, title: "Arrival by night", body: DRAFT_BODY, design: { goal: "Bring Mira home, too late.", pov: ["Mira Vale"] } });
    open(store);
    const found = await section();
    const group = found.querySelector<HTMLElement>("[data-drafts-group='1']")!;
    expect(group).toHaveTextContent(t("compare.synopsis.chapter", { number: 1 }));
    expect(group).toHaveTextContent("Arrival");
    const item = card("cand-one");
    expect(group.contains(item)).toBe(true);
    // The header: the state in words, where the draft comes from, and what changed and why.
    expect(item.querySelector("[data-draft-badge]")).toHaveTextContent(t("compare.state.draft_ready"));
    expect(item.querySelector("[data-draft-badge] svg")).not.toBeNull();
    const meta = item.querySelector<HTMLElement>("[data-draft-meta]")!;
    expect(meta).toHaveTextContent("run-7");
    expect(meta).toHaveTextContent(t("compare.meta.round", { round: 2 }));
    expect(meta).toHaveTextContent(t("compare.origin.editorial"));
    expect(item.querySelector("[data-draft-note]")).toHaveTextContent("Sharper stakes from the first page.");

    const columns = item.querySelector<HTMLElement>("[data-draft-columns]")!;
    const classes = columns.className.split(/\s+/);
    expect(classes).toContain("grid");
    expect(classes).toContain("md:grid-cols-2");
    expect(classes).not.toContain("grid-cols-2");
    const [left, right] = [...columns.children] as HTMLElement[];
    expect(columns.children).toHaveLength(2);
    expect(left).toHaveAttribute("data-version", "active");
    expect(right).toHaveAttribute("data-version", "draft");
    expect(left).toHaveTextContent(t("compare.version.active"));
    expect(left).toHaveTextContent(ACTIVE_BODY);
    expect(right).toHaveTextContent(t("compare.version.draft"));
    expect(right).toHaveTextContent(DRAFT_BODY);
    for (const column of [left, right]) expect(column.className.split(/\s+/)).toContain("min-w-0");
    // The design as definition lists.
    const goal = left.querySelector<HTMLElement>("[data-design-field='goal']")!;
    expect(goal.tagName).toBe("DIV");
    expect(goal.closest("dl")).not.toBeNull();
    expect(goal.querySelector("dt")).toHaveTextContent(t("compare.design.goal"));
    expect(goal.querySelector("dd")).toHaveTextContent("Bring Mira home.");
    expect(right.querySelector("[data-design-field='goal'] dd")).toHaveTextContent("Bring Mira home, too late.");
    // Long words wrap; nothing keeps a line from wrapping or sets a width wider than a phone.
    expect(right.querySelector("[data-version-text]")!.className).toMatch(/break-words/);
    const wide = [...found.querySelectorAll<HTMLElement>("*")].filter((element) => /(^|\s)(whitespace-nowrap|whitespace-pre|overflow-x-scroll|overflow-x-auto)(\s|$)|(^|\s)(min-)?w-\[\d{3,}px\]/.test(element.getAttribute("class") ?? ""));
    expect(wide.map((element) => element.outerHTML.slice(0, 120))).toEqual([]);
    // The actions are named in the language of the interface.
    for (const name of ["keep", "use", "director", "combine", "diff", "history"]) expect(action("cand-one", name)).toBeInTheDocument();
    expect(within(item).getByRole("button", { name: t("compare.actions.keep") })).toBeEnabled();
    expect(within(item).getByRole("button", { name: t("compare.actions.use") })).toBeEnabled();
    expect(within(item).getByRole("button", { name: t("compare.actions.director") })).toBeEnabled();
    // What a screen reader and a keyboard need: every action and field named, no dangling reference, no skipped heading (A75).
    expect(accessibilityProblems()).toEqual([]);
  });

  it("«Keep current» writes only the candidate, keeps the proposal in its history and asks no AI (A23)", async () => {
    const store = new MemoryBookStore(bookFiles());
    const path = await addCandidate(store, { id: "cand-one", number: 1, title: "Arrival by night", body: DRAFT_BODY });
    const { onChanged } = open(store);
    await section();
    const before = store.toObject();
    fireEvent.click(action("cand-one", "keep"));
    await waitFor(() => expect(candidateIn(store, "cand-one").status).toBe("kept_current"));
    await waitFor(() => expect(document.querySelector<HTMLInputElement>("[data-show-drafts]")).not.toBeChecked());
    expect(changedPaths(before, store.toObject())).toEqual([path]);
    expect(store.commits).toHaveLength(1);
    const kept = candidateIn(store, "cand-one");
    expect(kept).toMatchObject({ status: "kept_current", body: DRAFT_BODY, choice: { action: "keep_current", by: "author" } });
    expect(kept.history[kept.history.length - 1]).toMatchObject({ from: "proposed", to: "kept_current", by: "author" });
    expect(ai.calls).toEqual([]);
    await waitFor(() => expect(document.querySelector("[data-active-only]")).not.toBeNull());
    expect(onChanged).toHaveBeenCalled();
  });
});

describe("the choices of the author", () => {
  it("queues the next pending draft after the author decides the first", async () => {
    const store = new MemoryBookStore(bookFiles());
    await addCandidate(store, { id: "cand-one", number: 1, title: "Arrival by night", body: DRAFT_BODY });
    await addCandidate(store, { id: "cand-two", number: 2, title: "The key in the lamp", body: "Mira finds the key in the lamp." });
    const scroll = vi.fn();
    Object.defineProperty(HTMLElement.prototype, "scrollIntoView", { configurable: true, value: scroll });
    open(store);
    await section();
    fireEvent.click(action("cand-one", "keep"));
    await waitFor(() => expect(candidateIn(store, "cand-one").status).toBe("kept_current"));
    await waitFor(() => expect(card("cand-two")).toBeInTheDocument());
    await waitFor(() => expect(scroll).toHaveBeenCalledTimes(1));
    expect(document.querySelector<HTMLInputElement>("[data-show-drafts]")).toBeChecked();
  });

  it("«Use draft» writes the entry with its uid and keys kept, keeps the Synopsis and the Bible as a version to restore, and asks no AI (A24)", async () => {
    const store = new MemoryBookStore(bookFiles());
    const path = await addCandidate(store, { id: "cand-one", number: 1, title: "Arrival by night", body: DRAFT_BODY });
    const old = store.files.get(outlineChapterPath(1))!;
    open(store);
    await section();
    const before = store.toObject();
    fireEvent.click(action("cand-one", "use"));
    await waitFor(() => expect(candidateIn(store, "cand-one").status).toBe("applied"));
    await waitFor(() => expect(document.querySelector<HTMLInputElement>("[data-show-drafts]")).not.toBeChecked());
    const changed = changedPaths(before, store.toObject());
    const version = changed.find((entry) => /^history\/design\/.*-restore\.json$/.test(entry))!;
    // The choice is a ChangeSet of the book: its record and the archive of what it replaced go with it, in the same commit.
    const record = changed.find((entry) => entry.startsWith("editorial/changes/"))!;
    const archive = changed.find((entry) => entry.startsWith("history/changesets/"))!;
    // The entry it replaced is kept as a draft of its own, in the same commit (origin «previous»): see synopsisPreviousVersion.test.tsx.
    const previous = changed.find((entry) => entry.startsWith("editorial/candidates/synopsis/") && entry !== path)!;
    expect(previous).toBeDefined();
    expect(changed).toEqual([OUTLINE_CHANGES_FILE, outlineChapterPath(1), path, previous, version, record, archive].sort());
    expect(store.commits).toHaveLength(1);
    expect(readSynopsisCandidate(store.files.get(previous)).value).toMatchObject({ origin: "previous", status: "proposed", title: "Arrival", body: ACTIVE_BODY });
    const entry = parseMarkdown(store.files.get(outlineChapterPath(1))!);
    expect(entry.body).toBe(DRAFT_BODY);
    expect(entry.frontmatter).toMatchObject({ title: "Arrival by night", uid: "ch-arrival-01", summary: "The arrival, as the author wrote it.", origin: "author" });
    expect(readDesignSnapshot(store.files.get(version))!.files[outlineChapterPath(1)]).toBe(old);
    expect(candidateIn(store, "cand-one")).toMatchObject({ status: "applied", choice: { action: "use_draft", by: "author" } });
    expect(ai.calls).toEqual([]);
    await waitFor(() => expect(document.querySelector("[data-active-only]")).toHaveTextContent(DRAFT_BODY));
    const resolved = card("cand-one");
    expect(resolved.querySelector("[data-draft-outcome='used']")).toHaveTextContent(t("compare.outcome.used"));
  });

  it("asks an explicit confirmation before a draft deletes an entry, and deletes it only then", async () => {
    const store = new MemoryBookStore(bookFiles());
    await addCandidate(store, { id: "cand-delete", number: 3, op: "delete", title: "", body: "", note: "The vault is told in chapter 2." });
    open(store);
    await section();
    expect(card("cand-delete").querySelector("[data-version='draft']")).toHaveTextContent(t("compare.version.deletes"));
    fireEvent.click(action("cand-delete", "use"));
    const confirm = await present(() => card("cand-delete").querySelector<HTMLElement>("[data-draft-confirm='delete']"));
    expect(confirm).toHaveTextContent(t("compare.confirm.delete", { number: 3 }));
    expect(store.files.has(outlineChapterPath(3))).toBe(true);
    expect(store.commits).toHaveLength(0);
    fireEvent.click(within(confirm).getByRole("button", { name: t("compare.confirm.deleteButton") }));
    await waitFor(() => expect(store.files.has(outlineChapterPath(3))).toBe(false));
    expect(candidateIn(store, "cand-delete").status).toBe("applied");
  });

  it("never uses a draft of a chapter a locked decision covers: the action says why, and nothing is written", async () => {
    const locked = captureDecision(null, { decision: "Chapter 2 stays as the author wrote it.", by: "author", status: "locked", chapters: [2] }, NOW) as { content: string };
    const store = new MemoryBookStore(bookFiles({ [BIBLE_DECISIONS_FILE]: locked.content }));
    await addCandidate(store, { id: "cand-two", number: 2, title: "The key", body: "Mira steals the key." });
    open(store);
    await section();
    await waitFor(() => expect(action("cand-two", "use")).toBeDisabled());
    expect(card("cand-two").querySelector("[data-draft-reason='locked']")).toHaveTextContent("Chapter 2 stays as the author wrote it.");
    expect(action("cand-two", "keep")).toBeEnabled();
  });

  it("makes a third version from the draft, edited by the author: a new candidate, never applied before it is chosen (A27)", async () => {
    const store = new MemoryBookStore(bookFiles());
    await addCandidate(store, { id: "cand-one", number: 1, title: "Arrival by night", body: DRAFT_BODY });
    const entryBefore = store.files.get(outlineChapterPath(1));
    open(store);
    await section();
    fireEvent.click(action("cand-one", "combine"));
    const form = await present(() => card("cand-one").querySelector<HTMLFormElement>("[data-draft-combine]"));
    const title = within(form).getByLabelText(t("compare.combine.titleLabel")) as HTMLInputElement;
    const text = within(form).getByLabelText(t("compare.combine.textLabel")) as HTMLTextAreaElement;
    expect(title.value).toBe("Arrival by night");
    expect(text.value).toBe(DRAFT_BODY);
    fireEvent.change(text, { target: { value: "Mira arrives at dusk; the tide is wrong and only she sees it." } });
    fireEvent.change(within(form).getByLabelText(t("compare.combine.noteLabel")), { target: { value: "The dusk of the draft, the calm of mine." } });
    fireEvent.click(within(form).getByRole("button", { name: t("compare.combine.save") }));
    const third = await waitFor(() => {
      const candidates = [...document.querySelectorAll<HTMLElement>("[data-drafts-group='1'] [data-draft-candidate]")];
      const made = candidates.find((element) => element.getAttribute("data-draft-origin") === "merge");
      const selected = document.querySelector<HTMLSelectElement>("[data-draft-select='1']")?.value;
      if (!made || selected !== made.getAttribute("data-draft-candidate")) throw new Error("the combined draft is not selected yet");
      return made.getAttribute("data-draft-candidate")!;
    });
    expect(third).not.toBe("cand-one");
    const made = candidateIn(store, third);
    expect(made).toMatchObject({ status: "proposed", origin: "merge", body: "Mira arrives at dusk; the tide is wrong and only she sees it.", note: "The dusk of the draft, the calm of mine." });
    expect(store.files.get(outlineChapterPath(1))).toBe(entryBefore);
    expect(candidateIn(store, "cand-one").status).toBe("proposed");
    expect(card(third)).toHaveAttribute("data-draft-state", "pending");
    expect(card(third).querySelector("[data-draft-badge]")).toHaveTextContent(t("compare.state.merge_proposed"));
    expect(ai.calls).toEqual([]);
  });

  it("turns off the actions of a draft whose entry changed since, and compares it again on the entry as it is now (A30)", async () => {
    const store = new MemoryBookStore(bookFiles());
    await addCandidate(store, { id: "cand-one", number: 1, title: "Arrival by night", body: DRAFT_BODY });
    store.write(outlineChapterPath(1), serializeOutlineChapter({ number: 1, title: "Arrival", body: "Mira arrives at the glass harbor, alone.", origin: "author", frontmatter: { uid: "ch-arrival-01" } }));
    open(store);
    await section();
    expect(card("cand-one")).toHaveAttribute("data-draft-state", "stale");
    for (const name of ["keep", "use", "director", "combine"]) expect(action("cand-one", name)).toBeDisabled();
    expect(card("cand-one").querySelector("[data-draft-reason='stale']")).toHaveTextContent(t("compare.disabled.stale"));
    fireEvent.click(action("cand-one", "again"));
    await waitFor(() => expect(document.querySelectorAll("[data-drafts-group='1'] [data-draft-candidate]")).toHaveLength(2));
    const fresh = [...document.querySelectorAll<HTMLElement>("[data-drafts-group='1'] [data-draft-candidate]")].map((element) => element.getAttribute("data-draft-candidate")).find((id) => id !== "cand-one")!;
    expect(card(fresh)).toHaveAttribute("data-draft-state", "pending");
    expect(candidateIn(store, fresh)).toMatchObject({ status: "proposed", body: DRAFT_BODY, run: "run-7" });
    expect(candidateIn(store, "cand-one").status).toBe("superseded");
    expect(parseMarkdown(store.files.get(outlineChapterPath(1))!).body).toBe("Mira arrives at the glass harbor, alone.");
  });

  it("says that the book changed when a commit finds another version, writes nothing and reloads on request", async () => {
    const store = new MemoryBookStore(bookFiles());
    const path = await addCandidate(store, { id: "cand-one", number: 1, title: "Arrival by night", body: DRAFT_BODY });
    open(store);
    await section();
    const changedElsewhere = store.files.get(path)!.replace("Sharper stakes from the first page.", "Changed in another tab.");
    store.beforeCommit = () => {
      store.write(path, changedElsewhere);
      store.beforeCommit = undefined;
    };
    fireEvent.click(action("cand-one", "keep"));
    const outcome = await present(() => card("cand-one").querySelector<HTMLElement>("[data-draft-outcome='conflict']"));
    expect(outcome).toHaveTextContent(t("compare.outcome.conflict"));
    expect(store.files.get(path)).toBe(changedElsewhere);
    fireEvent.click(within(card("cand-one")).getByRole("button", { name: t("compare.reload") }));
    await waitFor(() => expect(card("cand-one").querySelector("[data-draft-note]")).toHaveTextContent("Changed in another tab."));
  });
});

describe("«Let the Director choose»", () => {
  it("makes exactly one AI call with both versions and the Constitution, shows the recommendation, and applies it only after one more click (A25)", async () => {
    const store = new MemoryBookStore(bookFiles());
    await addCandidate(store, { id: "cand-one", number: 1, title: "Arrival by night", body: DRAFT_BODY });
    ai.answer(directorReply("draft"));
    open(store);
    await section();
    const before = store.toObject();
    fireEvent.click(action("cand-one", "director"));
    const panel = await present(() => card("cand-one").querySelector<HTMLElement>("[data-director-panel='ready']"));
    // One request, through the route of the Director: its integration, its model, its function (B51).
    expect(directorCalls()).toHaveLength(1);
    const [{ user }] = ai.calls;
    expect(user).toContain(ACTIVE_BODY);
    expect(user).toContain(DRAFT_BODY);
    expect(user).toContain(VISION_LINE);
    // Blind: nothing says which version is the book's.
    expect(user).not.toMatch(/current version|the draft that would replace it/i);
    expect(panel.querySelector("[data-director-choice='draft']")).toHaveTextContent(t("compare.director.choice.draft"));
    expect(panel).toHaveTextContent("The draft sets the stakes on the first page.");
    expect(panel).toHaveTextContent("Sharper stakes");
    expect(panel).toHaveTextContent("The night may feel rushed.");
    expect(panel).toHaveTextContent("the tide is already wrong");
    // The Director's choice is kept in the book, a comparison of its own (§8: persisted); nothing of the Synopsis changes before the click.
    await waitFor(() => expect(changedPaths(before, store.toObject()).some((path) => /^editorial\/comparisons\/cmp-[0-9a-z]+\.json$/.test(path))).toBe(true));
    expect(changedPaths(before, store.toObject()).filter((path) => !path.startsWith("editorial/comparisons/"))).toEqual([]);
    fireEvent.click(within(panel).getByRole("button", { name: t("compare.director.apply") }));
    await waitFor(() => expect(card("cand-one")).toHaveAttribute("data-draft-state", "applied"));
    expect(parseMarkdown(store.files.get(outlineChapterPath(1))!).body).toBe(DRAFT_BODY);
    expect(candidateIn(store, "cand-one")).toMatchObject({ status: "applied", choice: { action: "director", by: "director", rationale: "The draft sets the stakes on the first page." } });
    expect(ai.calls, "applying the recommendation asks the AI nothing more").toHaveLength(1);
    // The entry the Director's choice replaced stays as a draft of its own (the previous version), to compare and use again.
    const previous = await present(() => document.querySelector<HTMLElement>("[data-drafts-group='1'] [data-draft-origin='previous']"));
    expect(candidateIn(store, previous.getAttribute("data-draft-candidate")!)).toMatchObject({ origin: "previous", status: "proposed", title: "Arrival", body: ACTIVE_BODY });
  });

  it("keeps the current entry when the Director chooses it, again only after the click", async () => {
    const store = new MemoryBookStore(bookFiles());
    await addCandidate(store, { id: "cand-one", number: 1, title: "Arrival by night", body: DRAFT_BODY });
    ai.answer(directorReply("current"));
    open(store);
    await section();
    fireEvent.click(action("cand-one", "director"));
    const panel = await present(() => card("cand-one").querySelector<HTMLElement>("[data-director-panel='ready']"));
    expect(panel.querySelector("[data-director-choice='current']")).toHaveTextContent(t("compare.director.choice.current"));
    expect(candidateIn(store, "cand-one").status).toBe("proposed");
    fireEvent.click(within(panel).getByRole("button", { name: t("compare.director.apply") }));
    await waitFor(() => expect(card("cand-one")).toHaveAttribute("data-draft-state", "kept_current"));
    expect(candidateIn(store, "cand-one")).toMatchObject({ choice: { action: "keep_current", by: "director" } });
    expect(parseMarkdown(store.files.get(outlineChapterPath(1))!).body).toBe(ACTIVE_BODY);
    expect(directorCalls()).toHaveLength(1);
  });

  it("applies nothing when the reply cannot be used, and says so with Retry (A26)", async () => {
    const store = new MemoryBookStore(bookFiles());
    await addCandidate(store, { id: "cand-one", number: 1, title: "Arrival by night", body: DRAFT_BODY });
    ai.answer(directorReply("draft", { choice: "C" }));
    open(store);
    await section();
    const before = store.toObject();
    fireEvent.click(action("cand-one", "director"));
    const panel = await present(() => card("cand-one").querySelector<HTMLElement>("[data-director-panel='unusable']"));
    expect(panel).toHaveTextContent(t("compare.director.unusable"));
    expect(within(panel).queryByRole("button", { name: t("compare.director.apply") })).toBeNull();
    expect(store.toObject()).toEqual(before);
    ai.answer(directorReply("draft"));
    fireEvent.click(within(panel).getByRole("button", { name: t("compare.director.retry") }));
    await waitFor(() => expect(card("cand-one").querySelector("[data-director-panel='ready']")).not.toBeNull());
    expect(directorCalls()).toHaveLength(2);
    expect(store.toObject()).toEqual(before);
  });


  it("does not ask the Director to choose between two identical versions, and says why", async () => {
    const store = new MemoryBookStore(bookFiles());
    await addCandidate(store, { id: "cand-same", number: 2, title: "The key", body: "Mira finds the key." });
    open(store);
    await section();
    expect(document.querySelector("[data-active-only]")).not.toBeNull();
    expect(document.querySelector("[data-show-drafts]")).not.toBeChecked();
    expect(ai.calls).toEqual([]);
  });
});

describe("the differences, the history and the filters", () => {
  it("shows the differences field by field, and the earlier drafts of the chapter with a link to the versions", async () => {
    const store = new MemoryBookStore(bookFiles());
    await addCandidate(store, { id: "cand-old", number: 1, title: "Arrival", body: "An older proposal.", run: "run-3" });
    store.write(synopsisCandidatePath("cand-old"), store.files.get(synopsisCandidatePath("cand-old"))!.replace("status: proposed", "status: kept_current"));
    await addCandidate(store, { id: "cand-one", number: 1, title: "Arrival by night", body: DRAFT_BODY, design: { goal: "Bring Mira home, too late.", pov: ["Mira Vale"] } });
    open(store);
    await section();
    fireEvent.click(action("cand-one", "diff"));
    const diff = await present(() => card("cand-one").querySelector<HTMLElement>("[data-draft-diff]"));
    expect(diff.querySelector("[data-diff-field='title']")).toHaveTextContent(t("compare.version.title"));
    expect(diff.querySelector("[data-diff-field='body']")).toHaveTextContent(DRAFT_BODY);
    expect(diff.querySelector("[data-diff-field='goal']")).toHaveTextContent(t("compare.design.goal"));
    expect(diff.querySelector("[data-diff-field='pov']")).toBeNull();
    fireEvent.click(action("cand-one", "history"));
    const history = await present(() => card("cand-one").querySelector<HTMLElement>("[data-draft-history]"));
    expect(history.querySelector("[data-history-candidate='cand-old']")).toHaveTextContent("run-3");
    expect(within(history).getByRole("link", { name: t("compare.history.versions") })).toHaveAttribute("href", "/app/books/book-1/planning/studio");
  });

  it("filters the drafts by where they stand", async () => {
    const store = new MemoryBookStore(bookFiles());
    await addCandidate(store, { id: "cand-one", number: 1, title: "Arrival by night", body: DRAFT_BODY });
    await addCandidate(store, { id: "cand-zero", number: 1, title: "Arrival earlier", body: "Mira arrives before sunset." });
    await addCandidate(store, { id: "cand-three", number: 3, title: "The vault", body: "Mira breaks into the vault." });
    store.write(outlineChapterPath(3), serializeOutlineChapter({ number: 3, title: "The vault", body: "Mira opens the vault, at last.", origin: "author" }));
    open(store);
    const found = await section();
    const filters = found.querySelector<HTMLElement>("[data-drafts-filters]")!;
    const toChoose = within(filters).getByRole("button", { name: new RegExp(t("compare.filter.toChoose")) });
    expect(toChoose).toHaveTextContent("1");
    expect(toChoose).toHaveTextContent(t("compare.filter.drafts", { count: 2 }));
    expect(found.querySelector("[data-drafts-to-decide]")).toHaveTextContent(t("compare.view.toDecide", { count: 1, drafts: 2 }));
    expect(within(filters).getByRole("button", { name: new RegExp(t("compare.filter.stale")) })).toHaveTextContent("1");
    fireEvent.click(within(filters).getByRole("button", { name: new RegExp(t("compare.filter.stale")) }));
    await waitFor(() => expect(card("cand-one")).toBeNull());
    expect(card("cand-three")).not.toBeNull();
    fireEvent.click(within(filters).getByRole("button", { name: new RegExp(t("compare.filter.toChoose")) }));
    await waitFor(() => expect(card("cand-three")).toBeNull());
    expect(card("cand-one")).not.toBeNull();
  });
});

describe("the choices for several drafts at once", () => {
  it("keeps the current entries of the selected drafts after a summary, skips a stale one and says what happened to each (A31)", async () => {
    const store = new MemoryBookStore(bookFiles());
    const two = await addCandidate(store, { id: "cand-two", number: 2, title: "The key", body: "Mira steals the key." });
    const three = await addCandidate(store, { id: "cand-three", number: 3, title: "The vault", body: "Mira breaks into the vault." });
    store.write(outlineChapterPath(3), serializeOutlineChapter({ number: 3, title: "The vault", body: "Mira opens the vault, at last.", origin: "author" }));
    const staleBefore = store.files.get(three);
    open(store);
    const found = await section();
    fireEvent.click(within(card("cand-two")).getByRole("checkbox"));
    fireEvent.click(within(card("cand-three")).getByRole("checkbox"));
    const bulk = found.querySelector<HTMLElement>("[data-drafts-bulk]")!;
    fireEvent.click(bulk.querySelector<HTMLButtonElement>("[data-bulk-action='keep']")!);
    const summary = await present(() => found.querySelector<HTMLElement>("[data-bulk-summary='keep']"));
    expect(summary).toHaveTextContent(t("compare.bulk.summary.keep", { count: 1 }));
    expect(summary.querySelector("[data-bulk-skip='cand-three']")).toHaveTextContent(t("compare.bulk.skip.stale"));
    expect(store.commits).toHaveLength(0);
    fireEvent.click(within(summary).getByRole("button", { name: t("compare.bulk.confirm") }));
    const results = await waitFor(() => {
      const list = found.querySelector<HTMLElement>("[data-bulk-results]");
      if (!list?.querySelector("[data-bulk-result='cand-two']")) throw new Error("no results yet");
      return list;
    });
    expect(results.querySelector("[data-bulk-result='cand-two']")).toHaveAttribute("data-bulk-outcome", "kept");
    expect(results.querySelector("[data-bulk-result='cand-three']")).toHaveAttribute("data-bulk-outcome", "skipped");
    expect(results.querySelector("[data-bulk-result='cand-three']")).toHaveTextContent(t("compare.bulk.skip.stale"));
    expect(readSynopsisCandidate(store.files.get(two)).value!.status).toBe("kept_current");
    expect(store.files.get(three)).toBe(staleBefore);
    expect(ai.calls).toEqual([]);
  });

  it("uses the valid drafts of the selection in one commit, never a locked chapter, and counts the AI calls of the Director before asking", async () => {
    const locked = captureDecision(null, { decision: "Chapter 2 stays as the author wrote it.", by: "author", status: "locked", chapters: [2] }, NOW) as { content: string };
    const store = new MemoryBookStore(bookFiles({ [BIBLE_DECISIONS_FILE]: locked.content }));
    await addCandidate(store, { id: "cand-one", number: 1, title: "Arrival by night", body: DRAFT_BODY });
    const two = await addCandidate(store, { id: "cand-two", number: 2, title: "The key", body: "Mira steals the key." });
    const entryTwo = store.files.get(outlineChapterPath(2));
    open(store);
    const found = await section();
    await waitFor(() => expect(action("cand-two", "use")).toBeDisabled());
    fireEvent.click(within(card("cand-one")).getByRole("checkbox"));
    fireEvent.click(within(card("cand-two")).getByRole("checkbox"));
    fireEvent.click(found.querySelector<HTMLButtonElement>("[data-bulk-action='director']")!);
    const ask = await present(() => found.querySelector<HTMLElement>("[data-bulk-summary='director']"));
    expect(ask).toHaveTextContent(t("compare.bulk.calls", { count: 1 }));
    expect(ask.querySelector("[data-bulk-skip='cand-two']")).toHaveTextContent(t("compare.bulk.skip.locked"));
    fireEvent.click(within(ask).getByRole("button", { name: t("compare.bulk.cancel") }));
    fireEvent.click(found.querySelector<HTMLButtonElement>("[data-bulk-action='use']")!);
    const summary = await present(() => found.querySelector<HTMLElement>("[data-bulk-summary='use']"));
    fireEvent.click(within(summary).getByRole("button", { name: t("compare.bulk.confirm") }));
    await waitFor(() => expect(found.querySelector("[data-bulk-result='cand-one']")).toHaveAttribute("data-bulk-outcome", "used"));
    expect(found.querySelector("[data-bulk-result='cand-two']")).toHaveAttribute("data-bulk-outcome", "skipped");
    expect(store.commits).toHaveLength(1);
    expect(parseMarkdown(store.files.get(outlineChapterPath(1))!).body).toBe(DRAFT_BODY);
    expect(store.files.get(outlineChapterPath(2))).toBe(entryTwo);
    expect(readSynopsisCandidate(store.files.get(two)).value!.status).toBe("proposed");
    expect(ai.calls).toEqual([]);
  });
});

describe("the simplified Synopsis version view", () => {
  it("shows one active version after a choice and puts the previous version on the left only when requested", async () => {
    const store = new MemoryBookStore(bookFiles());
    await addCandidate(store, { id: "cand-one", number: 1, title: "Arrival by night", body: DRAFT_BODY });
    open(store);
    const found = await section();
    expect(found.querySelector<HTMLInputElement>("[data-show-drafts]")).toBeChecked();
    fireEvent.click(action("cand-one", "use"));
    const active = await present(() => found.querySelector<HTMLElement>("[data-drafts-group='1'] [data-active-only]"));
    expect(active).toHaveTextContent(DRAFT_BODY);
    expect(found.querySelector<HTMLInputElement>("[data-show-drafts]")).not.toBeChecked();

    fireEvent.click(found.querySelector<HTMLInputElement>("[data-show-previous]")!);
    const columns = await present(() => found.querySelector<HTMLElement>("[data-draft-columns]"));
    const [left, right] = [...columns.children] as HTMLElement[];
    expect(left).toHaveAttribute("data-version", "previous");
    expect(left).toHaveTextContent(ACTIVE_BODY);
    expect(right).toHaveAttribute("data-version", "active");
    expect(right).toHaveTextContent(DRAFT_BODY);
  });

  it("shows new drafts automatically, can hide them, and selects the newest of several from a dropdown", async () => {
    const store = new MemoryBookStore(bookFiles());
    await addCandidate(store, { id: "cand-a", number: 1, title: "First proposal", body: "The first proposal." });
    await addCandidate(store, { id: "cand-z", number: 1, title: "Newest proposal", body: "The newest proposal." });
    open(store);
    const found = await section();
    const toggle = found.querySelector<HTMLInputElement>("[data-show-drafts]")!;
    const select = found.querySelector<HTMLSelectElement>("[data-draft-select='1']")!;
    expect(toggle).toBeChecked();
    expect(select).toHaveValue("cand-z");
    expect(card("cand-z").querySelector("[data-version='draft']")).toHaveTextContent("The newest proposal.");
    expect(found.querySelectorAll("[data-draft-columns]")).toHaveLength(1);
    expect(found.querySelectorAll("li[data-draft-candidate]")).toHaveLength(1);

    fireEvent.change(select, { target: { value: "cand-a" } });
    await waitFor(() => expect(card("cand-a")).toBeInTheDocument());
    fireEvent.click(toggle);
    expect(found.querySelector<HTMLElement>("[data-drafts-group='1'] [data-active-only]")).toHaveTextContent(ACTIVE_BODY);
    expect(toggle).not.toBeChecked();
    expect(found.querySelector("[data-drafts-filters]")).toBeNull();
    expect(found.querySelector("[data-drafts-bulk]")).toBeNull();
  });
});
