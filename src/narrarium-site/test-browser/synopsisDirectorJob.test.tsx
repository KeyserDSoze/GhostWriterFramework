import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  BIBLE_DECISIONS_FILE,
  OUTLINE_BOOK_FILE,
  captureDecision,
  outlineChapterPath,
  parseMarkdown,
  readOutlineChapter,
  readSynopsisCandidate,
  serializeOutlineBook,
  serializeOutlineChapter,
  synopsisCandidatePath,
  writeSynopsisCandidate,
  type DirectorVersionChoice,
  type ResolveProposalsRequest,
  type ResolveProposalsStatus,
  type SynopsisResolved,
} from "narrarium-engine";
import { MemoryBookStore } from "narrarium-engine/testing";

// «Let the Director decide», for the drafts the author selected in the Studio: a resolution of the proposals that the autopilot carries out where the book's work runs (this browser
// or the personal server), started only after a confirmation that says what it will judge, who decides, what happens to its choices and where it runs, and that names exactly the
// drafts selected. Its advice comes back on the cards, applied only by the author — draft by draft or all together, with the safety rules of the author's own choices. And the
// tidying up: «Delete the drafts already decided», after a confirmation with its options, in one commit. The runtime of the autopilot is faked at its loader; the AI of this browser
// is never asked.

const mocks = vi.hoisted(() => ({
  runtime: null as unknown as {
    resolveProposals: ReturnType<typeof vi.fn>;
    readProposalsResolution: ReturnType<typeof vi.fn>;
    cancelProposalsResolution: ReturnType<typeof vi.fn>;
    describeError: (error: unknown) => string;
    problemOf: (error: unknown) => unknown;
    moveBookForJob: ReturnType<typeof vi.fn>;
  },
  toast: vi.fn(),
}));

vi.mock("@/autopilot/loader", () => ({ loadAutopilotRuntime: async () => mocks.runtime }));
vi.mock("@/components/ui/use-toast", () => ({ useToast: () => ({ toast: mocks.toast, toasts: [], dismiss: vi.fn() }), toast: mocks.toast }));

import i18n from "@/i18n";
import "@/i18n/compare";
import { loadAutopilotTranslations } from "@/i18n/autopilot";
import SynopsisDraftsCompare from "@/components/compare/SynopsisDraftsCompare";
import { ProposalsResolveError, useProposalsResolution } from "@/autopilot/proposalsResolution";
import { storeOutlineSource } from "@/outline/outlineSource";
import { useStudioChapterNavigationStore } from "@/outline/studioChapterNavigation";
import type { BookEntry } from "@/types/settings";
import { assertProvidersClean } from "./helpers/fakeProvider";
import { accessibilityProblems } from "./helpers/a11y";
import { noCallExpected, useRoutedProvider, type RoutedProvider } from "./helpers/routedProvider";
import { readSection, revealDraftCard, shownCard } from "./helpers/synopsisDrafts";

const t = (key: string, options?: Record<string, unknown>) => i18n.t(key, options) as string;
const BOOK: BookEntry = { id: "book-1", owner: "local", repo: "book-1", name: "The Glass Harbor", tokenIndex: null, storageMode: "local-only", addedAt: "2026-11-21T00:00:00.000Z" };
const EARLY = new Date("2026-12-01T09:00:00.000Z");
const LATE = new Date("2026-12-02T09:00:00.000Z");
const DRAFT_BODY = "Mira arrives at the glass harbor at night, and the tide is already wrong.";

function bookFiles(extra: Record<string, string> = {}): Record<string, string> {
  return {
    [OUTLINE_BOOK_FILE]: serializeOutlineBook({ body: "A harbor town built on glass hides a lie that the tide will tell.", origin: "author" }),
    [outlineChapterPath(1)]: serializeOutlineChapter({ number: 1, title: "Arrival", body: "Mira arrives at the glass harbor.", origin: "author" }),
    [outlineChapterPath(2)]: serializeOutlineChapter({ number: 2, title: "The key", body: "Mira finds the key.", origin: "author" }),
    [outlineChapterPath(3)]: serializeOutlineChapter({ number: 3, title: "The vault", body: "Mira opens the vault.", origin: "author" }),
    ...extra,
  };
}

/** A draft written as an editorial run writes it, on the entry as the store has it now. */
async function addDraft(store: MemoryBookStore, id: string, number: number, body: string, now = EARLY, extra?: Record<string, unknown>): Promise<string> {
  const path = outlineChapterPath(number);
  const file = (await store.read(path))!;
  const { entry } = await readOutlineChapter(path, number, file.content, file.hash);
  const change = writeSynopsisCandidate({ id, target: { kind: "entry", number }, op: "update", active: { hash: entry.hash!, contentDigest: entry.contentDigest }, origin: "editorial", run: "run-7", round: 1, now, title: `Draft ${id}`, body, note: "Sharper.", ...(extra ? { extra } : {}) });
  store.write(change.path, change.content!);
  return change.path;
}

function choiceOf(choice: DirectorVersionChoice["choice"], applicable = true): DirectorVersionChoice {
  return { choice, rationale: `The Director's reason: ${choice}.`, strengths: { current: ["A calm opening"], draft: ["Sharper stakes"] }, weaknesses: { current: ["Nothing happens yet"], draft: [] }, risks: ["The night may feel rushed."], evidence: [{ version: "draft", quote: "the tide is already wrong" }], applicable, blind: true };
}

const left = (id: string, number: number, choice?: DirectorVersionChoice): SynopsisResolved => ({ id, target: `chapter ${number}`, outcome: "left", detail: "The Director recommends using the draft: it waits for your approval.", ...(choice ? { choice, rationale: choice.rationale } : {}) });

function job(drafts: SynopsisResolved[], state: ResolveProposalsStatus["state"] = "done", extra: Partial<ResolveProposalsStatus> = {}): ResolveProposalsStatus {
  return {
    state,
    host: "server",
    by: "director",
    adoptMode: "review",
    jobId: "resolve_1",
    startedAt: EARLY.toISOString(),
    rows: drafts.map((draft) => ({ id: draft.id, target: draft.target, state: "done" as const, outcome: draft.outcome })),
    result: { adoptMode: "review", drafts, superseded: [], problems: [], usage: { calls: drafts.length } },
    ...extra,
  };
}

/** A resolution that goes on, on the drafts its rows name, with nothing decided yet. */
function running(rows: NonNullable<ResolveProposalsStatus["rows"]>): ResolveProposalsStatus {
  return { state: "running", host: "browser", by: "director", adoptMode: "review", jobId: "resolve_1", startedAt: EARLY.toISOString(), rows, progress: { index: 1, total: rows.length } };
}

function open(store: MemoryBookStore, book: BookEntry = BOOK) {
  const onChanged = vi.fn();
  render(<MemoryRouter><SynopsisDraftsCompare book={book} branch="main" source={storeOutlineSource(store)} refreshKey="1" language="en" onChanged={onChanged} /></MemoryRouter>);
  return { onChanged };
}

const section = () => waitFor(readSection);
const present = <T extends Element>(find: () => T | null | undefined) => waitFor(() => {
  const element = find();
  if (!element) throw new Error("the element is not there yet");
  return element;
});
const card = (id: string) => revealDraftCard(id)!;
const bulk = () => document.querySelector<HTMLElement>("[data-drafts-bulk]");
const candidateIn = (store: MemoryBookStore, id: string) => readSynopsisCandidate(store.files.get(synopsisCandidatePath(id))).value!;
const select = (id: string) => fireEvent.click(within(card(id)).getByRole("checkbox"));
const lastCommit = (store: MemoryBookStore) => store.commits[store.commits.length - 1];

let ai: RoutedProvider;

beforeAll(async () => {
  await i18n.changeLanguage("en");
  await loadAutopilotTranslations();
});

beforeEach(async () => {
  await i18n.changeLanguage("en");
  ai = useRoutedProvider("director", noCallExpected);
  Element.prototype.scrollIntoView = vi.fn() as never;
  mocks.toast.mockReset();
  mocks.runtime = {
    resolveProposals: vi.fn(async (bookId: string, request: ResolveProposalsRequest) => {
      useProposalsResolution.getState().set(bookId, { state: "running", host: "browser", by: request.by, adoptMode: request.adoptMode, requested: request.candidateIds?.length, jobId: "resolve_2", startedAt: LATE.toISOString(), active: 0, queued: 0, completed: 0 });
    }),
    readProposalsResolution: vi.fn(async () => undefined),
    cancelProposalsResolution: vi.fn(async () => undefined),
    describeError: (error: unknown) => (error instanceof Error ? error.message : String(error)),
    problemOf: (error: unknown) => (error instanceof ProposalsResolveError && error.code === "server-old" ? { kind: "server-old" } : { kind: "other", message: error instanceof Error ? error.message : String(error) }),
    moveBookForJob: vi.fn(async () => undefined),
  };
});

afterEach(() => {
  cleanup();
  useProposalsResolution.setState({ jobs: {} });
  useStudioChapterNavigationStore.setState({ books: {} });
  vi.unstubAllGlobals();
  assertProvidersClean();
});

describe("«Let the Director decide» for the drafts selected", () => {
  it("says what it will do before it starts — what it judges, what it sets aside, who decides, what happens to its choices, where it runs — and asks for exactly the drafts selected", async () => {
    const store = new MemoryBookStore(bookFiles());
    await addDraft(store, "cand-one-old", 1, "An older plan of the arrival.", EARLY);
    await addDraft(store, "cand-one-new", 1, DRAFT_BODY, LATE);
    await addDraft(store, "cand-two", 2, "Mira steals the key.");
    await addDraft(store, "cand-three", 3, "Mira breaks into the vault.");
    open(store);
    const found = await section();
    // Both drafts of chapter 1 (the newest shown, the older chosen in its menu), and chapter 2; chapter 3 is not selected.
    select("cand-one-new");
    fireEvent.change(found.querySelector<HTMLSelectElement>("[data-draft-select='1']")!, { target: { value: "cand-one-old" } });
    await present(() => shownCard("cand-one-old"));
    select("cand-one-old");
    select("cand-two");
    await waitFor(() => expect(bulk()).toHaveTextContent(t("compare.bulk.selected", { count: 3 })));
    const before = store.toObject();

    fireEvent.click(bulk()!.querySelector<HTMLButtonElement>("[data-bulk-action='director']")!);
    const confirm = await present(() => bulk()?.querySelector<HTMLElement>("[data-bulk-summary='director']"));
    expect(confirm).toHaveAccessibleName(t("compare.directorJob.title", { count: 3 }));
    // The focus is on what it will do, read first.
    await waitFor(() => expect(confirm.contains(document.activeElement) && document.activeElement).toHaveTextContent(t("compare.directorJob.title", { count: 3 })));
    expect(confirm.querySelector("[data-director-job-judged]")).toHaveTextContent(t("compare.directorJob.judged", { count: 2 }));
    expect(confirm.querySelector("[data-director-job-several]")).toHaveTextContent(t("compare.directorJob.several", { count: 1, setAside: 1 }));
    expect(confirm.querySelector("[data-director-job-calls]")).toHaveTextContent(t("compare.directorJob.calls", { count: 2 }));
    // Who decides, and what happens to its choices: the Director, advice only, unless the author says otherwise.
    const director = within(confirm).getByRole("radio", { name: t("compare.directorJob.by.director") });
    const brainstormer = within(confirm).getByRole("radio", { name: t("compare.directorJob.by.directorBrainstormer") });
    expect(director).toBeChecked();
    expect(brainstormer).not.toBeChecked();
    expect(brainstormer).toHaveAccessibleDescription(t("compare.directorJob.byHelp.directorBrainstormer"));
    const review = within(confirm).getByRole("radio", { name: t("compare.directorJob.adopt.review") });
    const preapproved = within(confirm).getByRole("radio", { name: t("compare.directorJob.adopt.preapproved") });
    expect(review).toBeChecked();
    expect(review).toHaveAccessibleDescription(t("compare.directorJob.adoptHelp.review"));
    expect(confirm.querySelector("[data-director-job-warning]")).toBeNull();
    fireEvent.click(preapproved);
    expect(confirm.querySelector("[data-director-job-warning]")).toHaveTextContent(t("compare.directorJob.warning"));
    // Where it runs: this browser, which must stay open.
    const where = confirm.querySelector<HTMLElement>("[data-director-job-where='browser']")!;
    expect(where).toHaveTextContent(t("directorHost.browser.name"));
    expect(where).toHaveTextContent(t("directorHost.browser.help"));
    expect(within(where).getByRole("radio", { name: t("directorHost.browser.name") })).toBeChecked();
    expect(accessibilityProblems()).toEqual([]);
    expect(mocks.runtime.resolveProposals).not.toHaveBeenCalled();

    fireEvent.click(within(confirm).getByRole("button", { name: t("compare.directorJob.start") }));
    await waitFor(() => expect(mocks.runtime.resolveProposals).toHaveBeenCalledTimes(1));
    const [bookId, request] = mocks.runtime.resolveProposals.mock.calls[0] as [string, ResolveProposalsRequest];
    expect(bookId).toBe(BOOK.id);
    expect(Object.keys(request).sort()).toEqual(["adoptMode", "by", "candidateIds"]);
    expect([request.by, request.adoptMode]).toEqual(["director", "preapproved"]);
    expect([...request.candidateIds!].sort()).toEqual(["cand-one-new", "cand-one-old", "cand-two"]);
    expect(request.candidateIds).not.toContain("cand-three");
    // Started: the confirmation and the selection go, and the list says where to follow it.
    await waitFor(() => expect(document.querySelector("[data-bulk-summary='director']")).toBeNull());
    expect(document.querySelector("[data-drafts-announcer]")).toHaveTextContent(t("compare.directorJob.started", { count: 2 }));
    expect(within(card("cand-two")).getByRole("checkbox")).not.toBeChecked();
    // Nothing was asked from this browser, nothing was written by the Studio.
    expect(ai.calls).toEqual([]);
    expect(store.toObject()).toEqual(before);
    expect(mocks.toast).not.toHaveBeenCalled();
  });

  it("asks the Director and the Brainstormer for advice only when the author picks them, on the personal server, and says a refusal in place: an old server leads to its settings", async () => {
    const store = new MemoryBookStore(bookFiles());
    await addDraft(store, "cand-one", 1, DRAFT_BODY);
    await addDraft(store, "cand-two", 2, "Mira steals the key.");
    mocks.runtime.resolveProposals.mockRejectedValueOnce(new ProposalsResolveError("server-old")).mockRejectedValueOnce(new ProposalsResolveError("busy"));
    open(store, { ...BOOK, autopilotHost: "server" });
    await section();
    select("cand-one");
    fireEvent.click((await present(bulk)).querySelector<HTMLButtonElement>("[data-bulk-action='director']")!);
    const confirm = await present(() => bulk()?.querySelector<HTMLElement>("[data-bulk-summary='director']"));
    const where = confirm.querySelector<HTMLElement>("[data-director-job-where='server']")!;
    expect(where).toHaveTextContent(t("directorHost.server.help"));
    expect(within(where).getByRole("radio", { name: t("directorHost.server.name") })).toBeChecked();
    fireEvent.click(within(confirm).getByRole("radio", { name: t("compare.directorJob.by.directorBrainstormer") }));
    expect(confirm.querySelector("[data-director-job-calls]")).toHaveTextContent(t("compare.directorJob.callsBrainstormer"));
    const start = within(confirm).getByRole("button", { name: t("compare.directorJob.start") });

    fireEvent.click(start);
    const old = await present(() => confirm.querySelector<HTMLElement>("[data-director-host-problem='server-old']"));
    expect(old).toHaveAttribute("role", "alert");
    expect(old).toHaveTextContent(t("directorHost.old"));
    expect(within(old).getByRole("link", { name: t("personalServer.updateRequired.open") })).toHaveAttribute("href", "/app/settings/server");
    expect(mocks.runtime.resolveProposals).toHaveBeenLastCalledWith(BOOK.id, { by: "director-brainstormer", adoptMode: "review", candidateIds: ["cand-one"] }, expect.any(Object));

    fireEvent.click(start);
    const busy = await present(() => confirm.querySelector<HTMLElement>("[role='alert']"));
    expect(busy).toHaveTextContent(t("autopilot.resolve.errors.busy"));
    expect(within(busy).queryByRole("link")).toBeNull();
    // Said where it was asked, never in a toast; nothing started, the confirmation stays.
    expect(mocks.toast).not.toHaveBeenCalled();
    expect(document.querySelector("[data-bulk-summary='director']")).not.toBeNull();
    expect(useProposalsResolution.getState().jobs[BOOK.id]).toBeUndefined();
  });

  it("starts nothing while the Director is already at work on the book, and judges nothing that waits for no choice", async () => {
    const store = new MemoryBookStore(bookFiles());
    await addDraft(store, "cand-one", 1, DRAFT_BODY);
    await addDraft(store, "cand-two", 2, "Mira steals the key.");
    useProposalsResolution.getState().set(BOOK.id, running([{ id: "cand-two", target: "chapter 2", state: "running", step: "comparing" }]));
    open(store);
    await section();
    select("cand-one");
    fireEvent.click((await present(bulk)).querySelector<HTMLButtonElement>("[data-bulk-action='director']")!);
    const confirm = await present(() => bulk()?.querySelector<HTMLElement>("[data-bulk-summary='director']"));
    expect(confirm.querySelector("[data-director-job-running]")).toHaveTextContent(t("compare.directorJob.running"));
    expect(within(confirm).getByRole("button", { name: t("compare.directorJob.start") })).toBeDisabled();
    expect(mocks.runtime.resolveProposals).not.toHaveBeenCalled();
  });
});

describe("the Director's advice, on the drafts it is about", () => {
  it("shows the advice of a resolution on each draft that still waits, like the Director asked from the card, and applies it only when the author clicks", async () => {
    const store = new MemoryBookStore(bookFiles());
    await addDraft(store, "cand-one", 1, DRAFT_BODY);
    await addDraft(store, "cand-two", 2, "Mira steals the key.");
    await addDraft(store, "cand-three", 3, "Mira breaks into the vault.");
    useProposalsResolution.getState().set(BOOK.id, job([left("cand-one", 1, choiceOf("draft")), left("cand-two", 2, choiceOf("current")), left("cand-three", 3, choiceOf("needs_author"))]));
    const { onChanged } = open(store);
    await section();
    const panel = await present(() => card("cand-one").querySelector<HTMLElement>("[data-director-panel='ready']"));
    expect(panel.querySelector("[data-director-choice='draft']")).toHaveTextContent(t("compare.director.choice.draft"));
    expect(panel).toHaveTextContent("The Director's reason: draft.");
    expect(panel).toHaveTextContent("Sharper stakes");
    // Where it was asked: the resolution, on the personal server; the browser asked nothing.
    expect(panel.querySelector("[data-director-asked-by='jobServer']")).toHaveTextContent(t("compare.director.from.jobServer"));
    expect(card("cand-two").querySelector("[data-director-choice='current']")).toHaveTextContent(t("compare.director.choice.current"));
    expect(card("cand-three").querySelector("[data-director-needs-author]")).toHaveTextContent(t("compare.director.needsAuthor"));
    expect(ai.calls).toEqual([]);
    expect(candidateIn(store, "cand-one").status).toBe("proposed");
    // The two choices that can be applied together are offered together; the third stays on its draft.
    const advice = await present(() => bulk()?.querySelector<HTMLElement>("[data-bulk-director-advice]"));
    expect(advice).toHaveAttribute("data-bulk-director-advice", "2");
    expect(advice).toHaveTextContent(t("compare.bulk.advice.split", { use: 1, keep: 1 }));
    expect(advice).toHaveTextContent(t("compare.bulk.advice.others", { count: 1 }));
    // Closing the advice the author does not want: it leaves the draft, and the count.
    fireEvent.click(within(card("cand-three")).getAllByRole("button", { name: t("compare.director.close") })[0]);
    await waitFor(() => expect(card("cand-three").querySelector("[data-director-panel]")).toBeNull());
    await waitFor(() => expect(bulk()?.querySelector("[data-bulk-director-advice]")).not.toHaveTextContent(t("compare.bulk.advice.others", { count: 1 })));

    fireEvent.click(within(panel).getByRole("button", { name: t("compare.director.apply") }));
    await waitFor(() => expect(candidateIn(store, "cand-one").status).toBe("applied"));
    expect(parseMarkdown(store.files.get(outlineChapterPath(1))!).body).toBe(DRAFT_BODY);
    expect(candidateIn(store, "cand-one").choice?.by).toBe("director");
    expect(candidateIn(store, "cand-two").status).toBe("proposed");
    await waitFor(() => expect(bulk()?.querySelector("[data-bulk-director-advice]")).toHaveAttribute("data-bulk-director-advice", "1"));
    expect(onChanged).toHaveBeenCalled();
    expect(ai.calls).toEqual([]);
  });

  it("applies the advice all together in one change, never for a locked entry, a choice left to the author or a draft that needs work", async () => {
    const locked = captureDecision(null, { decision: "Chapter 2 stays as the author wrote it.", by: "author", status: "locked", chapters: [2] }, EARLY) as { content: string };
    const store = new MemoryBookStore(bookFiles({ [BIBLE_DECISIONS_FILE]: locked.content }));
    await addDraft(store, "cand-one", 1, DRAFT_BODY);
    await addDraft(store, "cand-two", 2, "Mira steals the key.");
    await addDraft(store, "cand-three", 3, "Mira breaks into the vault.");
    const entryTwo = store.files.get(outlineChapterPath(2));
    const entryThree = store.files.get(outlineChapterPath(3));
    useProposalsResolution.getState().set(BOOK.id, job([left("cand-one", 1, choiceOf("draft")), left("cand-two", 2, choiceOf("draft")), left("cand-three", 3, choiceOf("current"))]));
    open(store);
    await section();
    const advice = await present(() => bulk()?.querySelector<HTMLElement>("[data-bulk-director-advice='2']"));
    expect(advice).toHaveTextContent(t("compare.bulk.advice.split", { use: 1, keep: 1 }));
    expect(advice).toHaveTextContent(t("compare.bulk.advice.others", { count: 1 }));
    const commits = store.commits.length;
    fireEvent.click(within(advice).getByRole("button", { name: t("compare.bulk.applyDirector", { count: 2 }) }));
    const results = await present(() => {
      const list = bulk()?.querySelector<HTMLElement>("[data-bulk-results]");
      return list?.querySelector("[data-bulk-result='cand-three']") ? list : null;
    });
    expect(results.querySelector("[data-bulk-result='cand-one']")).toHaveAttribute("data-bulk-outcome", "used");
    expect(results.querySelector("[data-bulk-result='cand-three']")).toHaveAttribute("data-bulk-outcome", "kept");
    expect(results.querySelector("[data-bulk-result='cand-two']")).toBeNull();
    expect(store.commits.length - commits, "one change").toBe(1);
    expect(candidateIn(store, "cand-one").status).toBe("applied");
    expect(candidateIn(store, "cand-three").status).toBe("kept_current");
    expect(candidateIn(store, "cand-three").choice?.by).toBe("director");
    expect(store.files.get(outlineChapterPath(3))).toBe(entryThree);
    // The locked entry: nothing changed, its advice still on its draft for the author.
    expect(candidateIn(store, "cand-two").status).toBe("proposed");
    expect(store.files.get(outlineChapterPath(2))).toBe(entryTwo);
    expect(card("cand-two").querySelector("[data-director-panel='ready']")).not.toBeNull();
    expect(ai.calls).toEqual([]);
  });

  it("keeps the advice of a resolution that goes on from being applied until it has ended, and says why", async () => {
    const store = new MemoryBookStore(bookFiles());
    await addDraft(store, "cand-one", 1, DRAFT_BODY);
    await addDraft(store, "cand-two", 2, "Mira steals the key.");
    useProposalsResolution.getState().set(BOOK.id, job([left("cand-one", 1, choiceOf("draft"))], "running", {
      host: "browser",
      rows: [{ id: "cand-one", target: "chapter 1", state: "done", outcome: "left" }, { id: "cand-two", target: "chapter 2", state: "running", step: "comparing" }],
    }));
    open(store);
    await section();
    const panel = await present(() => card("cand-one").querySelector<HTMLElement>("[data-director-panel='ready']"));
    expect(panel.querySelector("[data-director-asked-by='jobBrowser']")).toHaveTextContent(t("compare.director.from.jobBrowser"));
    expect(within(panel).getByRole("button", { name: t("compare.director.apply") })).toBeDisabled();
    expect(panel.querySelector("[data-director-blocked]")).toHaveTextContent(t("compare.director.hold"));
    expect(bulk()?.querySelector("[data-bulk-director-advice]") ?? null).toBeNull();
    // Once it has ended, the advice can be applied.
    useProposalsResolution.getState().set(BOOK.id, { ...useProposalsResolution.getState().jobs[BOOK.id], state: "done", rows: [{ id: "cand-one", target: "chapter 1", state: "done", outcome: "left" }, { id: "cand-two", target: "chapter 2", state: "done", outcome: "left" }] });
    await waitFor(() => expect(within(card("cand-one")).getByRole("button", { name: t("compare.director.apply") })).toBeEnabled());
    expect(await present(() => bulk()?.querySelector("[data-bulk-director-advice='1']"))).not.toBeNull();
  });
});

describe("«Delete the drafts already decided»", () => {
  async function decidedBook() {
    const store = new MemoryBookStore(bookFiles());
    const paths = {
      kept: await addDraft(store, "cand-one", 1, DRAFT_BODY),
      used: await addDraft(store, "cand-two", 2, "Mira steals the key."),
      pending: await addDraft(store, "cand-three", 3, "Mira breaks into the vault."),
    };
    const { onChanged } = open(store);
    await section();
    fireEvent.click(card("cand-one").querySelector<HTMLButtonElement>("[data-draft-action='keep']")!);
    await waitFor(() => expect(candidateIn(store, "cand-one").status).toBe("kept_current"));
    // The choice is written and the list read again before the next one.
    await present(() => document.querySelector("[data-drafts-group='1'] [data-group-outcome='kept']"));
    await waitFor(() => expect(card("cand-two").querySelector("[data-draft-action='use']")).toBeEnabled());
    fireEvent.click(card("cand-two").querySelector<HTMLButtonElement>("[data-draft-action='use']")!);
    await waitFor(() => expect(candidateIn(store, "cand-two").status).toBe("applied"));
    await waitFor(() => expect(card("cand-three").querySelector("[data-draft-action='use']")).toBeEnabled());
    const previous = [...store.files.keys()].find((path) => path.startsWith("editorial/candidates/synopsis/") && /^origin: previous$/m.test(store.files.get(path)!))!;
    expect(previous, "the entry the use replaced is kept as a draft of its own").toBeTruthy();
    onChanged.mockClear();
    return { store, paths: { ...paths, previous }, onChanged };
  }

  async function openCleanup() {
    const maintenance = document.querySelector<HTMLDetailsElement>("[data-drafts-maintenance]")!;
    fireEvent.click(maintenance.querySelector("summary")!);
    if (!maintenance.open) {
      maintenance.open = true;
      fireEvent(maintenance, new Event("toggle"));
    }
    return present(() => maintenance.querySelector<HTMLButtonElement>("[data-cleanup-open]"));
  }

  it("asks first, with the counts and the options off, then deletes only the drafts already decided, in one commit, and says what it did", async () => {
    const { store, paths, onChanged } = await decidedBook();
    const button = await openCleanup();
    expect(button).toHaveTextContent(t("compare.maintenance.cleanup.action", { count: 2 }));
    expect(store.files.has(paths.kept)).toBe(true);
    fireEvent.click(button);
    const confirm = await present(() => document.querySelector<HTMLElement>("[data-cleanup-confirm]"));
    expect(confirm).toHaveAccessibleName(t("compare.maintenance.cleanup.confirmTitle", { count: 2 }));
    await waitFor(() => expect(within(confirm).getByText(t("compare.maintenance.cleanup.confirmTitle", { count: 2 }))).toHaveFocus());
    const previous = within(confirm).getByRole("checkbox", { name: t("compare.maintenance.cleanup.previous", { count: 1 }) });
    const pending = within(confirm).getByRole("checkbox", { name: t("compare.maintenance.cleanup.pending", { count: 1 }) });
    expect(previous).not.toBeChecked();
    expect(pending).not.toBeChecked();
    expect(pending).toHaveAccessibleDescription(t("compare.maintenance.cleanup.pendingWarning"));
    expect(confirm.querySelector("[data-cleanup-git]")).toHaveTextContent(t("compare.maintenance.cleanup.git"));
    expect(accessibilityProblems()).toEqual([]);
    const commits = store.commits.length;
    expect(store.files.has(paths.kept)).toBe(true);

    fireEvent.click(within(confirm).getByRole("button", { name: t("compare.maintenance.cleanup.run", { count: 2 }) }));
    const outcome = await present(() => document.querySelector<HTMLElement>("[data-cleanup-outcome='done']"));
    expect(outcome).toHaveTextContent(`${t("compare.maintenance.cleanup.done", { count: 2 })}: ${t("compare.maintenance.cleanup.decided", { count: 2 })}.`);
    expect(store.commits.length - commits).toBe(1);
    expect(lastCommit(store).message).toBe("Synopsis: delete 2 decided drafts");
    expect(lastCommit(store).paths).toEqual(expect.arrayContaining([paths.kept, paths.used]));
    expect(store.files.has(paths.kept)).toBe(false);
    expect(store.files.has(paths.used)).toBe(false);
    expect(store.files.has(paths.previous), "the previous version stays").toBe(true);
    expect(store.files.has(paths.pending), "the draft still to decide stays").toBe(true);
    // The entries of the Synopsis are untouched.
    expect(parseMarkdown(store.files.get(outlineChapterPath(2))!).body).toBe("Mira steals the key.");
    // The other parts of the page read the book again.
    await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(outcome).toHaveFocus());
  });

  it("deletes the previous versions and the drafts still to decide too when the author asks, warned, in one commit, and still says what it did when no draft is left", async () => {
    const { store, paths } = await decidedBook();
    fireEvent.click(await openCleanup());
    const confirm = await present(() => document.querySelector<HTMLElement>("[data-cleanup-confirm]"));
    const run = () => within(confirm).getByRole("button", { name: /^Delete \d+ drafts?$/ });
    expect(run()).toHaveTextContent(t("compare.maintenance.cleanup.run", { count: 2 }));
    fireEvent.click(within(confirm).getByRole("checkbox", { name: t("compare.maintenance.cleanup.previous", { count: 1 }) }));
    expect(run()).toHaveTextContent(t("compare.maintenance.cleanup.run", { count: 3 }));
    const warning = confirm.querySelector<HTMLElement>("[data-cleanup-pending-warning]")!;
    expect(warning.className).not.toMatch(/font-medium/);
    fireEvent.click(within(confirm).getByRole("checkbox", { name: t("compare.maintenance.cleanup.pending", { count: 1 }) }));
    expect(run()).toHaveTextContent(t("compare.maintenance.cleanup.run", { count: 4 }));
    // The warning is stressed once the drafts still to decide are in.
    expect(warning.className).toMatch(/font-medium/);
    const commits = store.commits.length;
    fireEvent.click(run());
    const outcome = await present(() => document.querySelector<HTMLElement>("[data-cleanup-outcome='done']"));
    expect(outcome).toHaveTextContent(`${t("compare.maintenance.cleanup.done", { count: 4 })}: ${[t("compare.maintenance.cleanup.decided", { count: 2 }), t("compare.maintenance.cleanup.previousDone", { count: 1 }), t("compare.maintenance.cleanup.pendingDone", { count: 1 })].join(", ")}.`);
    expect(store.commits.length - commits).toBe(1);
    expect(lastCommit(store).message).toBe("Synopsis: delete 4 drafts (2 decided, 1 previous version, 1 still to decide)");
    for (const path of Object.values(paths)) expect(store.files.has(path), path).toBe(false);
    // No draft is left: the list says so, and what was done is still said.
    await present(() => document.querySelector("[data-drafts-empty]"));
    expect(document.querySelector("[data-cleanup-outcome='done']")).toHaveTextContent(t("compare.maintenance.cleanup.done", { count: 4 }));
    await waitFor(() => expect(document.querySelector("[data-cleanup-outcome='done']")).toHaveFocus());
  });

  it("keeps a decided draft that a draft still to decide was made from, and says so", async () => {
    const { store, paths } = await decidedBook();
    await addDraft(store, "cand-merged", 1, "A version made from the two.", LATE, { version_op: { origin: "merge", operation: "mrg-1", parents: [{ ref: { kind: "candidate", id: "cand-one" }, fingerprint: "f" }], by: "author", at: LATE.toISOString() } });
    const button = await openCleanup();
    fireEvent.click(button);
    const confirm = await present(() => document.querySelector<HTMLElement>("[data-cleanup-confirm]"));
    fireEvent.click(within(confirm).getByRole("button", { name: /^Delete \d+ drafts?$/ }));
    const outcome = await present(() => document.querySelector<HTMLElement>("[data-cleanup-outcome='done']"));
    expect(outcome).toHaveTextContent(`${t("compare.maintenance.cleanup.done", { count: 1 })}: ${t("compare.maintenance.cleanup.decided", { count: 1 })}.`);
    expect(outcome).toHaveTextContent(t("compare.maintenance.cleanup.kept", { count: 1 }));
    expect(store.files.has(paths.kept), "the parent of a draft that stays").toBe(true);
    expect(store.files.has(paths.used)).toBe(false);
  });

  it("waits while the Director decides drafts or another choice is saved, and says why", async () => {
    const { store } = await decidedBook();
    useProposalsResolution.getState().set(BOOK.id, running([{ id: "cand-three", target: "chapter 3", state: "running", step: "comparing" }]));
    const button = await openCleanup();
    await waitFor(() => expect(button).toBeDisabled());
    expect(button).toHaveAccessibleDescription(t("compare.maintenance.blockedJob"));
    expect(store.files.size).toBeGreaterThan(0);
  });
});
