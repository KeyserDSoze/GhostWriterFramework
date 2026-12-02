import { cleanup, fireEvent, render, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { chapterFreezeRecord, createEditorialRun, driveEditorialRun, keepCurrentChanges, parseMarkdown, readSynopsisCandidate, renderMarkdown, writeProseCandidate, type EditorialRunRequest } from "narrarium-engine";
import { MemoryBookStore, createFakeAutopilotAi, seedBookFiles } from "narrarium-engine/testing";

// A proposal for a chapter's prose (an editorial run's version, in its own folder: D11, never in the drafts) next to the chapter: scene by scene, the final on
// the left and the proposal on the right. The author keeps the final, uses the draft for the whole chapter (one atomic commit, refused over a changed final or a frozen chapter) or for
// one scene, or lets the Director choose. The AI is faked only at `fetch` (`useRoutedProvider`): the Director's call goes through the app's router to the
// integration and the model the route of the Director names (B51, A25).

const mocks = vi.hoisted(() => ({
  store: null as unknown as InstanceType<typeof import("narrarium-engine/testing").MemoryBookStore>,
}));
vi.mock("@/autopilot/browserStore", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/autopilot/browserStore")>()),
  createBrowserBookStore: () => mocks.store,
}));

import i18n from "@/i18n";
import "@/i18n/compare";
import ProseDraftsCompare, { type ProseDraftsCompareProps } from "@/components/compare/ProseDraftsCompare";
import type { BookEntry } from "@/types/settings";
import { assertProvidersClean } from "./helpers/fakeProvider";
import { accessibilityProblems } from "./helpers/a11y";
import { ROUTED, noCallExpected, useRoutedProvider, type RoutedProvider } from "./helpers/routedProvider";

const t = (key: string, options?: Record<string, unknown>) => i18n.t(key, options) as string;
const BOOK: BookEntry = { id: "book-1", owner: "local", repo: "book-1", name: "The Glass Harbor", tokenIndex: null, storageMode: "local-only", addedAt: "2026-11-21T00:00:00.000Z" };
const NOW = new Date("2026-12-01T09:00:00.000Z");
const SLUG = "001-the-gate";
const FINAL_ONE = "Mira walks to the gate.";
const DRAFT_ONE = "Mira runs to the gate before the tide.";
const FINAL_TWO = "Mira finds the key under the stone.";
const DRAFT_TWO = "Mira finds the key in the salt.";
const NEW_SCENE = "The door opens by itself.";

const scene = (slot: string, number: number, title: string, body: string, extra: Record<string, unknown> = {}) =>
  renderMarkdown({ type: "paragraph", id: `paragraph:${SLUG}:${slot}`, chapter: `chapter:${SLUG}`, number, title, ...extra }, body);

function chapterFiles(chapter: Record<string, unknown> = {}): Record<string, string> {
  return {
    [`chapters/${SLUG}/chapter.md`]: renderMarkdown({ type: "chapter", id: `chapter:${SLUG}`, number: 1, title: "The Gate", uid: "ch-gate-01", ...chapter }, "# The Gate"),
    [`chapters/${SLUG}/001-arrival.md`]: scene("001-arrival", 1, "Arrival", FINAL_ONE, { uid: "sc-arrival-01", summary: "Mira arrives.", mood: "grey" }),
    [`chapters/${SLUG}/002-the-key.md`]: scene("002-the-key", 2, "The key", FINAL_TWO, { uid: "sc-key-02", summary: "The key." }),
    [`chapters/${SLUG}/004-the-well.md`]: scene("004-the-well", 4, "The well", "Mira looks into the well."),
  };
}

/** A book whose chapter has a proposal of its prose, as the end of an editorial run writes it (in editorial/candidates/prose/, D11). */
async function bookWithDraft(chapter: Record<string, unknown> = {}): Promise<MemoryBookStore> {
  const store = new MemoryBookStore(chapterFiles(chapter));
  const written = await writeProseCandidate({
    read: (path) => store.read(path),
    chapter: { slug: SLUG, title: "The Gate" },
    scenes: [
      { slug: "001-arrival", number: 1, title: "Arrival", body: DRAFT_ONE, uid: "sc-arrival-01" },
      { slug: "002-the-key", number: 2, title: "The key", body: DRAFT_TWO, uid: "sc-key-02" },
      { number: 3, title: "The door", body: NEW_SCENE },
    ],
    id: "cand-prose-1",
    run: "run-9",
    origin: "editorial",
    now: NOW,
  });
  await store.commit(written.changes, "The draft of an editorial run");
  return store;
}

function open(store: MemoryBookStore, props: Partial<ProseDraftsCompareProps> = {}) {
  mocks.store = store;
  const onChanged = vi.fn();
  render(<MemoryRouter><ProseDraftsCompare book={BOOK} branch="main" chapter={{ slug: SLUG, number: 1, title: "The Gate" }} language="en" onChanged={onChanged} {...props} /></MemoryRouter>);
  return { onChanged };
}

const panel = () => waitFor(() => {
  const found = document.querySelector<HTMLElement>("[data-prose-drafts]");
  if (!found?.querySelector("[data-prose-scene]")) throw new Error("the draft is not shown yet");
  return found;
});
const row = (slot: string) => document.querySelector<HTMLElement>(`[data-prose-scene='${slot}']`)!;
/** Waits until an element is there, and gives it. */
const present = <T extends Element>(find: () => T | null | undefined) => waitFor(() => {
  const element = find();
  if (!element) throw new Error("the element is not there yet");
  return element;
});
const action = (name: string) => document.querySelector<HTMLButtonElement>(`[data-prose-action='${name}']`)!;
const sceneAction = (slot: string, name: string) => row(slot).querySelector<HTMLButtonElement>(`[data-prose-scene-action='${name}']`)!;
const body = (store: MemoryBookStore, path: string) => parseMarkdown(store.files.get(path)!).body;

beforeAll(async () => {
  await i18n.changeLanguage("en");
});

let ai: RoutedProvider;

beforeEach(async () => {
  await i18n.changeLanguage("en");
  ai = useRoutedProvider("director", noCallExpected);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  assertProvidersClean();
});

describe.each(["en", "it"])("the draft of a chapter next to the chapter (%s)", (language) => {
  beforeEach(async () => {
    await i18n.changeLanguage(language);
  });

  it("shows it scene by scene, the final on the left and the draft on the right, and says what the draft adds and leaves out", async () => {
    open(await bookWithDraft());
    const found = await panel();
    expect(found).toHaveTextContent(t("compare.prose.title"));
    const meta = found.querySelector<HTMLElement>("[data-prose-meta]")!;
    expect(meta).toHaveTextContent("run-9");
    expect(meta).toHaveTextContent(t("compare.origin.editorial"));
    const first = row("001-arrival");
    expect(first).toHaveAttribute("data-prose-kind", "pair");
    const columns = first.querySelector<HTMLElement>("[data-prose-columns]")!;
    expect(columns.className.split(/\s+/)).toEqual(expect.arrayContaining(["grid", "md:grid-cols-2"]));
    expect(columns.className.split(/\s+/)).not.toContain("grid-cols-2");
    const [left, right] = [...columns.children] as HTMLElement[];
    expect(left).toHaveAttribute("data-version", "final");
    expect(left).toHaveTextContent(FINAL_ONE);
    expect(left).toHaveTextContent(t("compare.prose.final"));
    expect(right).toHaveAttribute("data-version", "draft");
    expect(right).toHaveTextContent(DRAFT_ONE);
    expect(right).toHaveTextContent(t("compare.prose.proposal"));
    for (const column of [left, right]) expect(column.className.split(/\s+/)).toContain("min-w-0");
    expect(row("003-the-door")).toHaveAttribute("data-prose-kind", "added");
    expect(row("003-the-door")).toHaveTextContent(t("compare.prose.added"));
    expect(row("003-the-door")).toHaveTextContent(NEW_SCENE);
    expect(row("004-the-well")).toHaveAttribute("data-prose-kind", "removed");
    expect(row("004-the-well")).toHaveTextContent(t("compare.prose.removed"));
    const wide = [...found.querySelectorAll<HTMLElement>("*")].filter((element) => /(^|\s)(whitespace-nowrap|whitespace-pre|overflow-x-scroll|overflow-x-auto)(\s|$)|(^|\s)(min-)?w-\[\d{3,}px\]/.test(element.getAttribute("class") ?? ""));
    expect(wide.map((element) => element.outerHTML.slice(0, 120))).toEqual([]);
    expect(within(found).getByRole("button", { name: t("compare.prose.actions.keep") })).toBeEnabled();
    expect(within(found).getByRole("button", { name: t("compare.prose.actions.useAll") })).toBeEnabled();
    expect(within(found).getByRole("button", { name: t("compare.actions.director") })).toBeEnabled();
    // What a screen reader and a keyboard need: every action and field named, no dangling reference, no skipped heading (A75).
    expect(accessibilityProblems()).toEqual([]);
  });

  it("«Keep the final» changes no final, keeps the draft in the drafts and asks no AI", async () => {
    const store = await bookWithDraft();
    open(store);
    await panel();
    const finals = Object.fromEntries([...store.files].filter(([path]) => path.startsWith("chapters/")));
    fireEvent.click(action("keep"));
    const outcome = await present(() => document.querySelector<HTMLElement>("[data-prose-outcome='kept']"));
    expect(outcome).toHaveTextContent(t("compare.prose.outcome.kept"));
    expect(Object.fromEntries([...store.files].filter(([path]) => path.startsWith("chapters/")))).toEqual(finals);
    const manifest = parseMarkdown(store.files.get("editorial/candidates/prose/cand-prose-1/candidate.md")!);
    expect(manifest.frontmatter).toMatchObject({ id: "cand-prose-1", status: "kept_current", choice: { action: "keep_current", by: "author" } });
    expect(store.files.get("editorial/candidates/prose/cand-prose-1/001-arrival.md")).toContain(DRAFT_ONE);
    expect([...store.files.keys()].some((path) => path.startsWith("drafts/")), "nothing goes to the working drafts").toBe(false);
    expect(ai.calls).toEqual([]);
  });
});

describe("using the draft", () => {
  it("uses it for the whole chapter after a confirmation, in one commit, each final keeping all its frontmatter (A28)", async () => {
    const store = await bookWithDraft();
    const { onChanged } = open(store);
    await panel();
    const commits = store.commits.length;
    const old = store.files.get(`chapters/${SLUG}/001-arrival.md`)!;
    fireEvent.click(action("use"));
    const confirm = await present(() => document.querySelector<HTMLElement>("[data-prose-confirm]"));
    expect(store.commits).toHaveLength(commits);
    fireEvent.click(within(confirm).getByRole("button", { name: t("compare.prose.confirm.button") }));
    await waitFor(() => expect(document.querySelector("[data-prose-outcome='used']")).not.toBeNull());
    expect(store.commits).toHaveLength(commits + 1);
    const final = parseMarkdown(store.files.get(`chapters/${SLUG}/001-arrival.md`)!);
    expect(final.body).toBe(DRAFT_ONE);
    expect(final.frontmatter).toMatchObject({ type: "paragraph", uid: "sc-arrival-01", summary: "Mira arrives.", mood: "grey", title: "Arrival" });
    expect(parseMarkdown(store.files.get(`chapters/${SLUG}/002-the-key.md`)!).frontmatter).toMatchObject({ uid: "sc-key-02", summary: "The key." });
    expect(body(store, `chapters/${SLUG}/002-the-key.md`)).toBe(DRAFT_TWO);
    expect(body(store, `chapters/${SLUG}/003-the-door.md`)).toBe(NEW_SCENE);
    expect(body(store, `chapters/${SLUG}/004-the-well.md`)).toBe("Mira looks into the well.");
    const archive = [...store.files.keys()].find((path) => path.startsWith(`history/prose/${SLUG}/001-arrival/`))!;
    expect(store.files.get(archive)).toBe(old);
    // The previous text is archived (recoverable); the working drafts are never written by a proposal (D11).
    expect([...store.files.keys()].some((path) => path.startsWith("drafts/"))).toBe(false);
    expect(ai.calls).toEqual([]);
    expect(onChanged).toHaveBeenCalled();
    // A73/A74: the proposal no longer waits, and what was done stays said where the author did it (its card settled, with the outcome).
    await waitFor(() => expect(document.querySelector("[data-prose-proposal='cand-prose-1'][data-prose-settled]")).not.toBeNull());
    expect(document.querySelector("[data-prose-outcome='used']")).toHaveTextContent(t("compare.prose.outcome.used"));
  });

  it("leaves nothing half done when the commit fails (A29)", async () => {
    const store = await bookWithDraft();
    open(store);
    await panel();
    const before = store.toObject();
    store.beforeCommit = () => {
      throw new Error("The disk is full.");
    };
    fireEvent.click(action("use"));
    const confirm = await present(() => document.querySelector<HTMLElement>("[data-prose-confirm]"));
    fireEvent.click(within(confirm).getByRole("button", { name: t("compare.prose.confirm.button") }));
    const outcome = await present(() => document.querySelector<HTMLElement>("[data-prose-outcome='failed']"));
    expect(outcome).toHaveTextContent("The disk is full.");
    expect(store.toObject()).toEqual(before);
  });

  it("uses the draft for one scene only, and says that the chapter should be checked again as a whole", async () => {
    const store = await bookWithDraft();
    open(store);
    await panel();
    const commits = store.commits.length;
    fireEvent.click(sceneAction("002-the-key", "use"));
    const outcome = await present(() => document.querySelector<HTMLElement>("[data-prose-outcome='sceneUsed']"));
    expect(outcome).toHaveTextContent(t("compare.prose.outcome.recheck"));
    expect(store.commits).toHaveLength(commits + 1);
    expect(body(store, `chapters/${SLUG}/002-the-key.md`)).toBe(DRAFT_TWO);
    expect(body(store, `chapters/${SLUG}/001-arrival.md`)).toBe(FINAL_ONE);
    await waitFor(() => expect(row("002-the-key")).toHaveAttribute("data-prose-kind", "used"));
  });

  it("refuses a final that changed since the draft was made, and says why", async () => {
    const store = await bookWithDraft();
    store.write(`chapters/${SLUG}/001-arrival.md`, scene("001-arrival", 1, "Arrival", "Mira walks to the gate, slowly.", { uid: "sc-arrival-01" }));
    open(store);
    await panel();
    await waitFor(() => expect(action("use")).toBeDisabled());
    expect(document.querySelector("[data-prose-reason='stale']")).toHaveTextContent(t("compare.prose.disabled.stale"));
    expect(sceneAction("001-arrival", "use")).toBeDisabled();
    expect(sceneAction("002-the-key", "use")).toBeEnabled();
  });

  it("refuses a frozen chapter, and says why", async () => {
    const record = chapterFreezeRecord({ at: "2026-11-30T10:00:00.000Z", by: "author", chapterBody: "# The Gate", scenes: [{ name: "001-arrival.md", body: FINAL_ONE }, { name: "002-the-key.md", body: FINAL_TWO }, { name: "004-the-well.md", body: "Mira looks into the well." }] });
    const store = await bookWithDraft({ frozen: record });
    open(store);
    await panel();
    await waitFor(() => expect(action("use")).toBeDisabled());
    expect(document.querySelector("[data-prose-reason='frozen']")).toHaveTextContent(t("compare.prose.disabled.frozen"));
    expect(sceneAction("002-the-key", "use")).toBeDisabled();
    expect(action("keep")).toBeEnabled();
  });
});

describe("«Let the Director choose» for a chapter", () => {
  it("makes one AI call with the chapter as it is and as the draft has it, and promotes only after the click", async () => {
    const store = await bookWithDraft();
    ai.answer(({ user }) => {
      const a = /VERSION A:\n([\s\S]*?)\n\nVERSION B:/.exec(user)?.[1] ?? "";
      const draft = a.includes(DRAFT_ONE) ? "A" : "B";
      return { choice: draft, rationale: "The draft runs.", strengths: { A: [], B: [] }, weaknesses: { A: [], B: [] }, risks: [], evidence: [], decision_applicable: true };
    });
    open(store);
    await panel();
    const before = store.toObject();
    fireEvent.click(action("director"));
    const director = await present(() => document.querySelector<HTMLElement>("[data-director-panel='ready']"));
    // One request, through the route of the Director: its integration, its model, its function (B51).
    expect(ai.calls.map((call) => [call.integration, call.model, call.tool])).toEqual([[ROUTED.integration, ROUTED.model, "director_version_choice"]]);
    const [{ user }] = ai.calls;
    for (const text of [FINAL_ONE, DRAFT_ONE, FINAL_TWO, DRAFT_TWO, NEW_SCENE]) expect(user).toContain(text);
    // The choice is persisted with the comparison (§8, a record of its own in editorial/comparisons/); nothing else of the book changes before the click.
    await waitFor(() => expect(Object.keys(store.toObject()).some((path) => path.startsWith("editorial/comparisons/"))).toBe(true));
    const after = Object.fromEntries(Object.entries(store.toObject()).filter(([path]) => !path.startsWith("editorial/comparisons/")));
    expect(after).toEqual(before);
    const record = JSON.parse(Object.entries(store.toObject()).find(([path]) => path.startsWith("editorial/comparisons/"))![1]);
    expect([record.judge, record.level, record.b.ref.id]).toEqual(["director", "writing", "cand-prose-1"]);
    fireEvent.click(within(director).getByRole("button", { name: t("compare.director.apply") }));
    await waitFor(() => expect(body(store, `chapters/${SLUG}/001-arrival.md`)).toBe(DRAFT_ONE));
    expect(ai.calls, "promoting asks the AI nothing more").toHaveLength(1);
  });
});

// A run that went on from a draft of the Synopsis not adopted yet (§9.6): its prose drafts wait for that choice, and go stale when the author rejects
// the draft upstream. Made with the engine itself: a chapter-design run's draft, then a chapter-writing run that assumes it, driven by the fake AI.
describe("a draft written from drafts of the Synopsis not adopted yet", () => {
  const ONE = "001-one";
  const SCOPE = { kind: "chapter", ref: "chapter:1", chapter: 1, label: "Chapter 1" } as const;

  function dependentBook(): MemoryBookStore {
    return new MemoryBookStore({
      ...seedBookFiles({ chapters: 2 }),
      [`chapters/${ONE}/chapter.md`]: renderMarkdown({ type: "chapter", id: `chapter:${ONE}`, number: 1, title: "Chapter 1" }, "# Chapter 1"),
      [`chapters/${ONE}/001-a.md`]: renderMarkdown({ type: "paragraph", id: `paragraph:${ONE}:001-a`, chapter: `chapter:${ONE}`, number: 1, title: "A" }, "The author's scene."),
    });
  }

  async function driveRun(store: MemoryBookStore, request: Omit<EditorialRunRequest, "scope">) {
    const ai = createFakeAutopilotAi();
    const created = await createEditorialRun({ store, now: () => NOW }, { rounds: { count: 1, mode: "exact" }, participants: { provocateurs: [], sentinels: [], readers: [], auditors: [], weaver: false }, scope: { ...SCOPE }, ...request }, { createdBy: "author" });
    expect(created.problems).toEqual([]);
    return driveEditorialRun({ store, ai: (call) => ai.complete(call), now: () => NOW }, created.state!.config.runId);
  }

  /** The draft of the Synopsis a chapter-design run made, and the prose a chapter-writing run wrote from it. */
  async function dependentDrafts() {
    const store = dependentBook();
    await driveRun(store, { preset: "chapter-design", mode: "refine" });
    const path = [...store.files.keys()].find((entry) => entry.startsWith("editorial/candidates/synopsis/"))!;
    const upstream = readSynopsisCandidate(store.files.get(path), path).value!;
    await driveRun(store, { preset: "chapter-writing", mode: "rewrite", assumes: [upstream.id] });
    expect([...store.files.keys()].some((path) => /^editorial\/candidates\/prose\/[^/]+\/candidate\.md$/.test(path))).toBe(true);
    return { store, upstream };
  }

  const openChapter = (store: MemoryBookStore, props: Partial<ProseDraftsCompareProps> = {}) => open(store, { chapter: { slug: ONE, number: 1, title: "Chapter 1" }, ...props });

  it.each(["en", "it"])("waits for the draft of the Synopsis it assumes: no «Use the draft» until it is chosen, and the way to choose it (%s)", async (language) => {
    await i18n.changeLanguage(language);
    const { store, upstream } = await dependentDrafts();
    openChapter(store);
    const found = await panel();
    const note = await present(() => found.querySelector<HTMLElement>("[data-prose-upstream='pending']"));
    expect(note).toHaveTextContent(t("compare.prose.upstream.pendingTitle"));
    const item = note.querySelector<HTMLElement>(`[data-prose-upstream-candidate='${upstream.id}']`)!;
    expect(item).toHaveTextContent(t("compare.synopsis.chapter", { number: 1 }));
    expect(item).toHaveTextContent(t("compare.status.proposed"));
    expect(note.querySelector("[data-prose-upstream-reason]")).toHaveTextContent(upstream.id);
    expect(within(note).getByRole("link", { name: t("compare.prose.upstream.open") })).toHaveAttribute("href", "/app/books/book-1/planning/studio#synopsis-drafts");
    expect(found.querySelector("[data-prose-badge]")).toHaveTextContent(t("compare.prose.state.upstream"));
    expect(action("use")).toBeDisabled();
    expect(found.querySelector("[data-prose-reason='upstreamPending']")).toHaveTextContent(t("compare.prose.disabled.upstreamPending"));
    for (const button of found.querySelectorAll<HTMLButtonElement>("[data-prose-scene-action='use']")) expect(button).toBeDisabled();
    expect(action("keep")).toBeEnabled();
    expect(found.querySelector("[data-prose-action='remake']")).toBeNull();
  });

  it("goes stale once the draft upstream is rejected: nothing can be promoted, and «Make it again» asks for a new run", async () => {
    const { store, upstream } = await dependentDrafts();
    await store.commit(keepCurrentChanges({ ...upstream, hash: undefined }, "author", NOW, "Not this direction."), "keep current");
    const onRemake = vi.fn();
    openChapter(store, { onRemake });
    const found = await panel();
    const note = await present(() => found.querySelector<HTMLElement>("[data-prose-upstream='stale']"));
    expect(note).toHaveTextContent(t("compare.prose.upstream.staleTitle"));
    expect(note.querySelector(`[data-prose-upstream-candidate='${upstream.id}']`)).toHaveTextContent(t("compare.status.kept_current"));
    expect(found.querySelector("[data-prose-badge]")).toHaveTextContent(t("compare.prose.state.stale"));
    expect(found.querySelector("[data-prose-reason='upstreamStale']")).toHaveTextContent(t("compare.prose.disabled.upstreamStale"));
    expect(action("use")).toBeDisabled();
    for (const button of found.querySelectorAll<HTMLButtonElement>("[data-prose-scene-action='use']")) expect(button).toBeDisabled();
    const finals = Object.fromEntries([...store.files].filter(([path]) => path.startsWith("chapters/")));
    fireEvent.click(within(note).getByRole("button", { name: t("compare.prose.actions.remake") }));
    expect(onRemake).toHaveBeenCalledWith({ slug: ONE, number: 1, title: "Chapter 1" });
    expect(Object.fromEntries([...store.files].filter(([path]) => path.startsWith("chapters/")))).toEqual(finals);
  });
});
