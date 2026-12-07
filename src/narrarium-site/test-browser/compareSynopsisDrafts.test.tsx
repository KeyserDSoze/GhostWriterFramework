import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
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
  type ResolveProposalsStatus,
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
import { useProposalsResolution } from "@/autopilot/proposalsResolution";
import { storeOutlineSource } from "@/outline/outlineSource";
import { DEFAULT_SETTINGS, type BookEntry } from "@/types/settings";
import { assertProvidersClean, failReply, hang } from "./helpers/fakeProvider";
import { accessibilityProblems } from "./helpers/a11y";
import { polyfillRadix } from "./helpers/radix";
import "@/i18n/environments";
import { ROUTED, noCallExpected, useRoutedProvider, type RoutedCall, type RoutedProvider } from "./helpers/routedProvider";
import { readSection, revealDraftCard, showMode } from "./helpers/synopsisDrafts";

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

const section = () => waitFor(readSection);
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

it("switches between all chapters and one chapter with jump, previous and next controls above and below, saying the chapter and where it is (never a raw key)", async () => {
  const store = new MemoryBookStore(bookFiles());
  await addCandidate(store, { id: "cand-one", number: 1, title: "Arrival by night", body: DRAFT_BODY });
  open(store);
  const found = await section();
  // What waits is chapter 1; the whole book has the three chapters.
  expect(found.querySelectorAll("[data-drafts-group]")).toHaveLength(1);
  showMode("book");
  await waitFor(() => expect(found.querySelectorAll("[data-drafts-group]")).toHaveLength(3));
  fireEvent.click(found.querySelector<HTMLButtonElement>("[data-studio-chapters-one]")!);
  await waitFor(() => expect(found.querySelectorAll("[data-drafts-group]")).toHaveLength(1));
  expect(found.querySelector("[data-studio-chapters-one]")).toHaveAttribute("aria-pressed", "true");
  expect(found.querySelectorAll("[data-studio-chapter-controls]")).toHaveLength(2);
  const position = () => found.querySelector("[data-studio-chapter-position]");
  expect(position()).toHaveTextContent(t("compare.view.chapterPosition", { number: 1, current: 1, total: 3 }));
  expect(position()).toHaveTextContent("Chapter 1 · 1 of 3");
  fireEvent.change(found.querySelector<HTMLSelectElement>("[data-studio-chapter-jump]")!, { target: { value: "3" } });
  await waitFor(() => expect(found.querySelector("[data-drafts-group='3']")).toBeInTheDocument());
  expect(position()).toHaveTextContent("Chapter 3 · 3 of 3");
  expect(new URL(window.location.href).searchParams.get("studioChapter")).toBe("3");
  fireEvent.click(found.querySelector<HTMLButtonElement>("[data-studio-chapter-previous]")!);
  await waitFor(() => expect(found.querySelector("[data-drafts-group='2']")).toBeInTheDocument());
  expect(found).not.toHaveTextContent(/compare\.view/);
  fireEvent.click(found.querySelector<HTMLButtonElement>("[data-studio-chapters-all]")!);
  await waitFor(() => expect(found.querySelectorAll("[data-drafts-group]")).toHaveLength(3));
  expect(new URL(window.location.href).searchParams.has("studioChapter")).toBe(false);
});

it("keeps only the newest draft of each chapter on request, in «History and tidying up», after a confirmation", async () => {
  const store = new MemoryBookStore(bookFiles());
  await addCandidate(store, { id: "cand-legacy-a", number: 1, title: "Earlier", body: "Earlier proposal." });
  await addCandidate(store, { id: "cand-legacy-z", number: 1, title: "Newest", body: "Newest proposal." });
  open(store);
  const found = await section();
  const maintenance = found.querySelector<HTMLDetailsElement>("[data-drafts-maintenance]")!;
  // Closed until the author opens it: the list of what waits comes first.
  expect(maintenance.open).toBe(false);
  expect(maintenance.querySelector("summary")).toHaveTextContent(t("compare.maintenance.title"));
  const tidy = maintenance.querySelector<HTMLElement>("[data-drafts-keep-newest]")!;
  expect(tidy).toHaveTextContent(t("compare.maintenance.keepNewest.title", { count: 1 }));
  // Never the word «consolidate», which in Design means approving the entries.
  expect(tidy).not.toHaveTextContent(/consolidat/i);
  fireEvent.click(within(tidy).getByRole("button", { name: t("compare.maintenance.keepNewest.action") }));
  expect(candidateIn(store, "cand-legacy-a").status).toBe("proposed");
  expect(store.commits).toHaveLength(0);
  fireEvent.click(within(tidy).getByRole("button", { name: t("compare.maintenance.keepNewest.confirm") }));
  await waitFor(() => expect(candidateIn(store, "cand-legacy-a").status).toBe("superseded"));
  expect(candidateIn(store, "cand-legacy-a").superseded_by).toBe("cand-legacy-z");
  expect(candidateIn(store, "cand-legacy-z").status).toBe("proposed");
  await waitFor(() => expect(tidy).toHaveTextContent(t("compare.maintenance.keepNewest.none")));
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
    const found = await section();
    const before = store.toObject();
    fireEvent.click(action("cand-one", "keep"));
    await waitFor(() => expect(candidateIn(store, "cand-one").status).toBe("kept_current"));
    // The chapter stays in the list, decided, with what was done and its entry as it is: nothing waits any more.
    const group = found.querySelector<HTMLElement>("[data-drafts-group='1']")!;
    await waitFor(() => expect(group.querySelector("[data-group-outcome='kept']")).toHaveTextContent(t("compare.outcome.kept")));
    expect(group.querySelector("[data-group-state='decided']")).toHaveTextContent(t("studioNavigator.states.decided"));
    expect(group.querySelector("[data-active-only]")).toHaveTextContent(ACTIVE_BODY);
    expect(group.querySelector("li[data-draft-candidate]")).toBeNull();
    expect(found.querySelector("[data-drafts-view='pending']")).toHaveTextContent("0");
    expect(found.querySelector("[data-drafts-announcer]")).toHaveTextContent(t("compare.outcome.kept"));
    expect(changedPaths(before, store.toObject())).toEqual([path]);
    expect(store.commits).toHaveLength(1);
    const kept = candidateIn(store, "cand-one");
    expect(kept).toMatchObject({ status: "kept_current", body: DRAFT_BODY, choice: { action: "keep_current", by: "author" } });
    expect(kept.history[kept.history.length - 1]).toMatchObject({ from: "proposed", to: "kept_current", by: "author" });
    expect(ai.calls).toEqual([]);
    expect(onChanged).toHaveBeenCalled();
  });
});

describe("the choices of the author", () => {
  it("queues the next pending draft after the author decides the first: brought into view with the focus, the decided chapter staying where it was", async () => {
    const store = new MemoryBookStore(bookFiles());
    await addCandidate(store, { id: "cand-one", number: 1, title: "Arrival by night", body: DRAFT_BODY });
    await addCandidate(store, { id: "cand-two", number: 2, title: "The key in the lamp", body: "Mira finds the key in the lamp." });
    const scroll = vi.fn();
    Object.defineProperty(HTMLElement.prototype, "scrollIntoView", { configurable: true, value: scroll });
    open(store);
    const found = await section();
    expect(found.querySelector("[data-drafts-view='pending']")).toHaveTextContent("2");
    fireEvent.click(action("cand-one", "keep"));
    await waitFor(() => expect(candidateIn(store, "cand-one").status).toBe("kept_current"));
    await waitFor(() => expect(card("cand-two")).toBeInTheDocument());
    await waitFor(() => expect(scroll).toHaveBeenCalledTimes(1));
    expect(scroll.mock.instances[0]).toBe(card("cand-two"));
    expect(card("cand-two")).toHaveFocus();
    expect(found).toHaveAttribute("data-drafts-mode", "pending");
    expect(found.querySelector("[data-drafts-view='pending']")).toHaveTextContent("1");
    expect([...found.querySelectorAll("[data-drafts-group]")].map((group) => group.getAttribute("data-drafts-group"))).toEqual(["1", "2"]);
  });

  it("«Use draft» writes the entry with its uid and keys kept, keeps the Synopsis and the Bible as a version to restore, and asks no AI (A24)", async () => {
    const store = new MemoryBookStore(bookFiles());
    const path = await addCandidate(store, { id: "cand-one", number: 1, title: "Arrival by night", body: DRAFT_BODY });
    const old = store.files.get(outlineChapterPath(1))!;
    open(store);
    const found = await section();
    const before = store.toObject();
    fireEvent.click(action("cand-one", "use"));
    await waitFor(() => expect(candidateIn(store, "cand-one").status).toBe("applied"));
    await waitFor(() => expect(found.querySelector("[data-drafts-group='1'] [data-group-outcome='used']")).toHaveTextContent(t("compare.outcome.used")));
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
    const group = found.querySelector<HTMLElement>("[data-drafts-group='1']")!;
    expect(group.querySelector("[data-active-only]")).toHaveTextContent(DRAFT_BODY);
    // The draft used stays readable in the history, with what happened to it.
    const resolved = card("cand-one");
    expect(found).toHaveAttribute("data-drafts-mode", "adopted");
    expect(resolved).toHaveAttribute("data-draft-state", "applied");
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

  it("keeps a draft whose entry changed since apart, its actions off, and compares it again on the entry as it is now, into the drafts to decide (A30)", async () => {
    const store = new MemoryBookStore(bookFiles());
    await addCandidate(store, { id: "cand-one", number: 1, title: "Arrival by night", body: DRAFT_BODY });
    store.write(outlineChapterPath(1), serializeOutlineChapter({ number: 1, title: "Arrival", body: "Mira arrives at the glass harbor, alone.", origin: "author", frontmatter: { uid: "ch-arrival-01" } }));
    open(store);
    const found = await section();
    // Out of date, it waits for nobody: the chapter is not to decide, and the draft is in the history.
    expect(found).toHaveAttribute("data-drafts-mode", "book");
    expect(found.querySelector("[data-drafts-view='pending']")).toHaveTextContent("0");
    expect(found.querySelector("[data-drafts-history-mode='stale']")).toHaveTextContent("1");
    expect(card("cand-one")).toHaveAttribute("data-draft-state", "stale");
    expect(found).toHaveAttribute("data-drafts-mode", "stale");
    expect(found.querySelector("[data-drafts-history-active='stale']")).toHaveTextContent(t("compare.view.historyActive", { what: t("compare.maintenance.modes.stale") }));
    for (const name of ["keep", "use", "director", "combine"]) expect(action("cand-one", name)).toBeDisabled();
    expect(card("cand-one").querySelector("[data-draft-reason='stale']")).toHaveTextContent(t("compare.disabled.stale"));
    fireEvent.click(action("cand-one", "again"));
    await waitFor(() => expect(found).toHaveAttribute("data-drafts-mode", "pending"));
    await waitFor(() => expect(document.querySelectorAll("[data-drafts-group='1'] [data-draft-candidate]")).toHaveLength(2));
    const fresh = [...document.querySelectorAll<HTMLElement>("[data-drafts-group='1'] [data-draft-candidate]")].map((element) => element.getAttribute("data-draft-candidate")).find((id) => id !== "cand-one")!;
    expect(document.querySelector(`li[data-draft-candidate='${fresh}']`)).toHaveAttribute("data-draft-state", "pending");
    expect(found.querySelector("[data-drafts-view='pending']")).toHaveTextContent("1");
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
    // The single card's Director is asked from this browser, and says so (a book on the personal server too).
    expect(panel.querySelector("[data-director-asked-by='browser']")).toHaveTextContent(t("compare.director.from.browser"));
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
    const scroll = vi.fn();
    Object.defineProperty(HTMLElement.prototype, "scrollIntoView", { configurable: true, value: scroll });
    open(store);
    const found = await section();
    // A draft that says what the entry says waits for nobody: the list shows the book, and the draft is with the entries kept.
    expect(found).toHaveAttribute("data-drafts-mode", "book");
    expect(found.querySelector("[data-drafts-group='2'] [data-active-only]")).toHaveTextContent("Mira finds the key.");
    expect(found.querySelector("[data-drafts-view='pending']")).toHaveTextContent("0");
    expect(card("cand-same")).toHaveAttribute("data-draft-state", "identical");
    expect(action("cand-same", "director")).toBeDisabled();
    expect(card("cand-same").querySelector("[data-draft-reason='identical']")).toHaveTextContent(t("compare.disabled.identical"));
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
    expect(within(history).getByRole("link", { name: t("compare.history.versions") })).toHaveAttribute("href", "/app/books/book-1/planning/studio#studio-versions");
  });

  it("lists by view what waits and what a use replaced, and keeps the history apart, each with the count it says", async () => {
    const store = new MemoryBookStore(bookFiles());
    await addCandidate(store, { id: "cand-one", number: 1, title: "Arrival by night", body: DRAFT_BODY });
    await addCandidate(store, { id: "cand-zero", number: 1, title: "Arrival earlier", body: "Mira arrives before sunset." });
    await addCandidate(store, { id: "cand-three", number: 3, title: "The vault", body: "Mira breaks into the vault." });
    store.write(outlineChapterPath(3), serializeOutlineChapter({ number: 3, title: "The vault", body: "Mira opens the vault, at last.", origin: "author" }));
    open(store);
    const found = await section();
    const views = found.querySelector<HTMLElement>("[data-drafts-views]")!;
    expect(views).toHaveAttribute("role", "group");
    const pending = within(views).getByRole("button", { name: new RegExp(t("compare.view.modes.pending")) });
    // One chapter waits, with its two drafts; the chapter whose entry changed after its draft waits for nobody.
    expect(pending).toHaveAttribute("aria-pressed", "true");
    expect(pending).toHaveTextContent("1");
    expect(pending).toHaveTextContent(t("compare.view.chapters", { count: 1 }));
    expect(found.querySelector("[data-drafts-group='1'] [data-group-drafts-to-decide]")).toHaveTextContent(t("compare.view.groupDrafts", { count: 2 }));
    expect([...found.querySelectorAll("[data-drafts-group]")].map((group) => group.getAttribute("data-drafts-group"))).toEqual(["1"]);
    // The newest of the two is shown first (the id decides between two of the same moment); the other is in the menu.
    expect(found.querySelector<HTMLSelectElement>("[data-draft-select='1']")?.value).toBe("cand-zero");
    expect(card("cand-one")).not.toBeNull();
    const previous = within(views).getByRole("button", { name: new RegExp(t("compare.view.modes.previous")) });
    expect(previous).toHaveTextContent("0");
    fireEvent.click(previous);
    await waitFor(() => expect(found.querySelector("[data-drafts-none-shown]")).toHaveTextContent(t("compare.view.empty.previous")));
    expect(found.querySelector("li[data-draft-candidate]")).toBeNull();
    // The history: out of date, one draft.
    const stale = found.querySelector<HTMLButtonElement>("[data-drafts-history-mode='stale']")!;
    expect(stale).toHaveTextContent("1");
    fireEvent.click(stale);
    await waitFor(() => expect(document.querySelector("li[data-draft-candidate='cand-three']")).not.toBeNull());
    expect(document.querySelector("li[data-draft-candidate='cand-one']")).toBeNull();
    expect(stale).toHaveAttribute("aria-pressed", "true");
    expect(pending).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(within(found.querySelector<HTMLElement>("[data-drafts-history-active]")!).getByRole("button", { name: t("compare.view.backToPending") }));
    await waitFor(() => expect(document.querySelector("li[data-draft-candidate='cand-three']")).toBeNull());
    expect(pending).toHaveAttribute("aria-pressed", "true");
    // The draft the author picked in the chapter's menu is still the one it shows.
    expect(document.querySelector("li[data-draft-candidate='cand-one']")).not.toBeNull();
    // The whole book: every chapter, the one that waits with its draft, the others with their entry.
    fireEvent.click(within(views).getByRole("button", { name: new RegExp(t("compare.view.modes.book")) }));
    await waitFor(() => expect(found.querySelectorAll("[data-drafts-group]")).toHaveLength(3));
    expect(found.querySelector("[data-drafts-group='1'] li[data-draft-candidate]")).not.toBeNull();
    expect(found.querySelector("[data-drafts-group='3'] [data-active-only]")).toHaveTextContent("Mira opens the vault, at last.");
    expect(found.querySelector("[data-drafts-group='3']")).toHaveAttribute("data-chapter-state", "decided");
  });
});

describe("the choices for the drafts selected", () => {
  it("shows the bar of the choices only while drafts are selected, and «Select all» selects the drafts the list shows", async () => {
    const store = new MemoryBookStore(bookFiles());
    await addCandidate(store, { id: "cand-one", number: 1, title: "Arrival by night", body: DRAFT_BODY });
    await addCandidate(store, { id: "cand-zero", number: 1, title: "Arrival earlier", body: "Mira arrives before sunset." });
    await addCandidate(store, { id: "cand-two", number: 2, title: "The key", body: "Mira steals the key." });
    open(store);
    const found = await section();
    expect(found.querySelector("[data-drafts-bulk]")).toBeNull();
    const all = found.querySelector<HTMLInputElement>("[data-select-all]")!;
    // Two chapters wait: two cards (the other draft of chapter 1 is in its menu, never selected unseen).
    expect(all.closest("label")).toHaveTextContent(t("compare.view.selectAll", { count: 2 }));
    fireEvent.click(within(card("cand-two")).getByRole("checkbox"));
    const bar = await present(() => found.querySelector<HTMLElement>("[data-drafts-bulk]"));
    expect(bar).toHaveTextContent(t("compare.bulk.selected", { count: 1 }));
    expect(all.indeterminate).toBe(true);
    expect(bar.querySelectorAll("[data-bulk-action]")).toHaveLength(5);
    // Sticky at the bottom of the screen while the list scrolls, above the floating buttons of a phone.
    expect(bar.className).toMatch(/(^|\s)sticky(\s|$)/);
    fireEvent.click(all);
    await waitFor(() => expect(bar).toHaveTextContent(t("compare.bulk.selected", { count: 2 })));
    expect(all).toBeChecked();
    expect(all.indeterminate).toBe(false);
    expect(within(card("cand-zero")).getByRole("checkbox")).toBeChecked();
    expect(document.querySelector("li[data-draft-candidate='cand-one']")).toBeNull();
    fireEvent.click(within(bar).getByRole("button", { name: t("compare.bulk.clear") }));
    await waitFor(() => expect(found.querySelector("[data-drafts-bulk]")).toBeNull());
    expect(all).not.toBeChecked();
    // A selection is of what the list shows: changing the view lets it go.
    fireEvent.click(within(card("cand-two")).getByRole("checkbox"));
    await present(() => found.querySelector("[data-drafts-bulk]"));
    showMode("previous");
    await waitFor(() => expect(found.querySelector("[data-drafts-bulk]")).toBeNull());
  });

  it("keeps the current entries of the selected drafts after a summary, says what happened to each (A31), and leaves out a draft out of date", async () => {
    const store = new MemoryBookStore(bookFiles());
    const two = await addCandidate(store, { id: "cand-two", number: 2, title: "The key", body: "Mira steals the key." });
    const three = await addCandidate(store, { id: "cand-three", number: 3, title: "The vault", body: "Mira breaks into the vault." });
    store.write(outlineChapterPath(3), serializeOutlineChapter({ number: 3, title: "The vault", body: "Mira opens the vault, at last.", origin: "author" }));
    const staleBefore = store.files.get(three);
    open(store);
    const found = await section();
    fireEvent.click(within(card("cand-two")).getByRole("checkbox"));
    const bulk = await present(() => found.querySelector<HTMLElement>("[data-drafts-bulk]"));
    fireEvent.click(bulk.querySelector<HTMLButtonElement>("[data-bulk-action='keep']")!);
    const summary = await present(() => found.querySelector<HTMLElement>("[data-bulk-summary='keep']"));
    expect(summary).toHaveTextContent(t("compare.bulk.summary.keep", { count: 1 }));
    expect(summary.querySelector("[data-bulk-summary] p")).toHaveFocus();
    expect(store.commits).toHaveLength(0);
    fireEvent.click(within(summary).getByRole("button", { name: t("compare.bulk.confirm") }));
    const results = await waitFor(() => {
      const list = found.querySelector<HTMLElement>("[data-bulk-results]");
      if (!list?.querySelector("[data-bulk-result='cand-two']")) throw new Error("no results yet");
      return list;
    });
    expect(results.querySelector("[data-bulk-result='cand-two']")).toHaveAttribute("data-bulk-outcome", "kept");
    expect(readSynopsisCandidate(store.files.get(two)).value!.status).toBe("kept_current");
    expect(store.commits).toHaveLength(1);
    // What happened stays said until the author closes it, the selection gone with the choice.
    expect(found.querySelector("[data-drafts-bulk]")).not.toHaveTextContent(t("compare.bulk.selected", { count: 1 }));
    fireEvent.click(within(results).getByRole("button", { name: t("compare.bulk.closeResults") }));
    await waitFor(() => expect(found.querySelector("[data-drafts-bulk]")).toBeNull());
    // The draft out of date, selected in its part of the history: nothing to keep, said why, and the choice cannot be confirmed.
    fireEvent.click(within(card("cand-three")).getByRole("checkbox"));
    fireEvent.click((await present(() => found.querySelector<HTMLElement>("[data-drafts-bulk]"))).querySelector<HTMLButtonElement>("[data-bulk-action='keep']")!);
    const skipped = await present(() => found.querySelector<HTMLElement>("[data-bulk-summary='keep']"));
    expect(skipped).toHaveTextContent(t("compare.bulk.summary.keep", { count: 0 }));
    expect(skipped.querySelector("[data-bulk-skip='cand-three']")).toHaveTextContent(t("compare.bulk.skip.stale"));
    expect(within(skipped).getByRole("button", { name: t("compare.bulk.confirm") })).toBeDisabled();
    expect(store.files.get(three)).toBe(staleBefore);
    expect(ai.calls).toEqual([]);
  });

  it("uses the valid drafts of the selection in one commit, never a locked chapter, and says before asking the Director which drafts it leaves to the author without a call", async () => {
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
    // Both are judged, one for each chapter; the locked one is left to the author without a call, so one call is made.
    expect(ask.querySelector("[data-director-job-judged]")).toHaveTextContent(t("compare.directorJob.judged", { count: 2 }));
    expect(ask.querySelector("[data-director-job-left='cand-two']")).toHaveTextContent(t("compare.directorJob.leftReason.locked"));
    expect(ask.querySelector("[data-director-job-calls]")).toHaveTextContent(t("compare.directorJob.calls", { count: 1 }));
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

describe("the views of the drafts", () => {
  it("shows the entry after a choice, and the version it replaced in «Previous versions», beside the entry, to use again", async () => {
    const store = new MemoryBookStore(bookFiles());
    await addCandidate(store, { id: "cand-one", number: 1, title: "Arrival by night", body: DRAFT_BODY });
    open(store);
    const found = await section();
    expect(found).toHaveAttribute("data-drafts-mode", "pending");
    const previousView = found.querySelector<HTMLButtonElement>("[data-drafts-view='previous']")!;
    expect(previousView).toHaveTextContent("0");
    fireEvent.click(action("cand-one", "use"));
    const active = await present(() => found.querySelector<HTMLElement>("[data-drafts-group='1'] [data-active-only]"));
    expect(active).toHaveTextContent(DRAFT_BODY);
    await waitFor(() => expect(previousView).toHaveTextContent("1"));

    fireEvent.click(previousView);
    expect(previousView).toHaveAttribute("aria-pressed", "true");
    const previous = await present(() => found.querySelector<HTMLElement>("[data-drafts-group='1'] li[data-draft-origin='previous']"));
    const [left, right] = [...previous.querySelector<HTMLElement>("[data-draft-columns]")!.children] as HTMLElement[];
    expect(left).toHaveAttribute("data-version", "active");
    expect(left).toHaveTextContent(DRAFT_BODY);
    expect(right).toHaveAttribute("data-version", "draft");
    expect(right).toHaveTextContent(t("compare.version.previous"));
    expect(right).toHaveTextContent(ACTIVE_BODY);
    // It is a version to use again, with the choices of any draft.
    expect(previous.querySelector("[data-draft-action='use']")).toBeEnabled();
  });

  it("opens on what waits, picks the newest of several drafts of a chapter, and shows the whole book on request", async () => {
    const store = new MemoryBookStore(bookFiles());
    await addCandidate(store, { id: "cand-a", number: 1, title: "First proposal", body: "The first proposal." });
    await addCandidate(store, { id: "cand-z", number: 1, title: "Newest proposal", body: "The newest proposal." });
    open(store);
    const found = await section();
    const select = found.querySelector<HTMLSelectElement>("[data-draft-select='1']")!;
    expect(found).toHaveAttribute("data-drafts-mode", "pending");
    expect(select).toHaveValue("cand-z");
    expect([...select.options].map((option) => option.value)).toEqual(["cand-z", "cand-a"]);
    expect(card("cand-z").querySelector("[data-version='draft']")).toHaveTextContent("The newest proposal.");
    expect(found.querySelectorAll("[data-draft-columns]")).toHaveLength(1);
    expect(found.querySelectorAll("li[data-draft-candidate]")).toHaveLength(1);
    expect(found.querySelectorAll("[data-drafts-group]")).toHaveLength(1);

    fireEvent.change(select, { target: { value: "cand-a" } });
    await waitFor(() => expect(card("cand-a")).toBeInTheDocument());
    showMode("book");
    await waitFor(() => expect(found.querySelectorAll("[data-drafts-group]")).toHaveLength(3));
    // The chapter that waits keeps the draft the author picked; the others show their entry.
    expect(found.querySelector("[data-drafts-group='1'] li[data-draft-candidate='cand-a']")).not.toBeNull();
    expect(found.querySelector<HTMLElement>("[data-drafts-group='2'] [data-active-only]")).toHaveTextContent("Mira finds the key.");
    expect(found.querySelector("[data-drafts-bulk]")).toBeNull();
  });

  it("puts the progress of the Director's resolution at the top of the drafts on a phone, open, and beside them on a wide screen, once, without what the Studio's summary says", async () => {
    const store = new MemoryBookStore(bookFiles());
    await addCandidate(store, { id: "cand-one", number: 1, title: "Arrival by night", body: DRAFT_BODY });
    await addCandidate(store, { id: "cand-two", number: 2, title: "The key in the lamp", body: "Mira finds the key in the lamp." });
    const job: ResolveProposalsStatus = { state: "running", host: "server", startedAt: NOW.toISOString(), rows: [{ id: "cand-one", target: "chapter 1", state: "running", step: "comparing" }, { id: "cand-two", target: "chapter 2", state: "waiting" }], progress: { index: 1, total: 2 } };
    useProposalsResolution.getState().set(BOOK.id, job);
    try {
      open(store);
      const found = await section();
      const inline = await present(() => found.querySelector<HTMLElement>("[data-resolution-inline]"));
      // Not a closed disclosure: the panel itself, before the list of the drafts.
      expect(inline.closest("details")).toBeNull();
      expect(inline.querySelector("[data-resolution-progress]")).not.toBeNull();
      expect(inline.compareDocumentPosition(found.querySelector("ol")!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(found.querySelector("[data-resolution-sidebar]")).toBeNull();
      // The summary of the job (where it runs, how far, Stop) is the Studio's, at its top: the drafts show the drafts the Director goes through, never a second Stop.
      expect(found.querySelectorAll("[data-resolution-progress]")).toHaveLength(1);
      expect(found.querySelector("[data-resolution-stop]")).toBeNull();
      expect(found.querySelector("[data-resolution-progress] [data-resolution-host]")).toBeNull();
      expect(inline.querySelectorAll("[data-resolution-row-state]")).toHaveLength(2);
      // The chapters say where the Director is: the one it reads now, and the one it will get to.
      expect(found.querySelector("[data-drafts-group='1']")).toHaveAttribute("data-chapter-state", "active");
      expect(found.querySelector("[data-drafts-group='1'] [data-group-state='active']")).toHaveTextContent(t("studioNavigator.states.active"));
      expect(found.querySelector("[data-drafts-group='2'] [data-group-state='queued']")).toHaveTextContent(t("studioNavigator.states.queued"));
      cleanup();
      vi.stubGlobal("matchMedia", (query: string) => ({ matches: /min-width: 1024px/.test(query), media: query, addEventListener: vi.fn(), removeEventListener: vi.fn(), addListener: vi.fn(), removeListener: vi.fn() }));
      open(store);
      const wide = await section();
      const sidebar = await present(() => wide.querySelector<HTMLElement>("[data-resolution-sidebar]"));
      expect(sidebar.className).toMatch(/sticky/);
      expect(sidebar.tagName).toBe("ASIDE");
      expect(sidebar).toHaveAccessibleName(t("compare.synopsis.jobSide"));
      expect(wide.querySelector("[data-resolution-inline]")).toBeNull();
      // One panel, the sidebar's: nothing mounted twice, nothing folded away.
      expect(wide.querySelectorAll("[data-resolution-progress]")).toHaveLength(1);
      expect(sidebar.querySelector("[data-resolution-progress]")).not.toBeNull();
      expect(wide.querySelector("[data-resolution-drawer]")).toBeNull();
      expect(wide.querySelector("[data-resolution-stop]")).toBeNull();
    } finally {
      useProposalsResolution.getState().set(BOOK.id, null);
    }
  });
});

it("says apart what happened to the drafts of a chapter and what the entry is in Design, and approves the entry from the group header (same function and confirmation as the card)", async () => {
  polyfillRadix();
  const store = new MemoryBookStore(bookFiles());
  const path = await addCandidate(store, { id: "cand-decided", number: 1, title: "Arrival by night", body: DRAFT_BODY });
  store.write(path, store.files.get(path)!.replace(/^status: .*$/m, "status: kept_current"));
  await addCandidate(store, { id: "cand-waiting", number: 2, title: "The key, found", body: "Mira finds the key under the tide." });
  open(store);
  const found = await section();
  showMode("book");
  const group = (number: number) => found.querySelector<HTMLElement>(`[data-drafts-group='${number}']`)!;
  await waitFor(() => expect(group(1).querySelector("[data-group-entry]")).not.toBeNull());
  // Chapter 1: drafts decided, entry not approved yet, and the action is right there. Chapter 2: a draft waits, so the entry cannot be approved from here.
  expect(group(1).querySelector("[data-group-state='decided']")).toHaveTextContent(t("studioNavigator.states.decided"));
  expect(t("studioNavigator.states.decided")).toBe("Drafts decided");
  expect(group(1).querySelector("[data-group-entry]")).toHaveAttribute("data-group-entry", "notApproved");
  expect(group(1).querySelector("[data-group-entry]")).toHaveTextContent("Entry not approved yet");
  expect(group(2).querySelector("[data-group-approve-entry]")).toBeNull();
  expect(group(2).querySelector("[data-group-drafts-to-decide]")).not.toBeNull();
  fireEvent.click(group(1).querySelector<HTMLButtonElement>("[data-group-approve-entry='1']")!);
  const dialog = await screen.findByRole("dialog");
  expect(dialog.querySelectorAll("[data-batch-entry]")).toHaveLength(1);
  fireEvent.click(within(dialog).getByRole("button", { name: t("environments.approval.confirm.approve", { count: 1 }) }));
  await waitFor(() => expect(group(1).querySelector("[data-group-entry]")).toHaveAttribute("data-group-entry", "approved"));
  expect(group(1).querySelector("[data-group-entry]")).toHaveTextContent("Entry approved");
  expect(group(1).querySelector("[data-group-approve-entry]")).toBeNull();
  expect(store.files.get("editorial/consolidation/design.yml")).toContain("consolidated");
});
