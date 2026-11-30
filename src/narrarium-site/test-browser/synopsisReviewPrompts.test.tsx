import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  OUTLINE_BOOK_FILE,
  compareOutlineVersion,
  createAutopilotState,
  designSnapshotChange,
  outlineChapterPath,
  outlineChoiceFor,
  outlineChoicePath,
  outlinePromptDigest,
  readOutlineChoice,
  serializeOutlineBook,
  serializeOutlineChapter,
  serializeOutlineChoice,
  type AutopilotState,
} from "narrarium-engine";
import { MemoryBookStore } from "narrarium-engine/testing";
import { polyfillRadix } from "./helpers/radix";

// #131, Phase 2 in the Studio: a prompt next to every chapter of «Before and after», saved as the author types; carried out at once or with every other action, in a run of
// its own with its estimate; the AI's version shown, used (the author's entry from then on, the files as they were kept first) or let go.

const mocks = vi.hoisted(() => ({
  store: null as unknown as InstanceType<typeof import("narrarium-engine/testing").MemoryBookStore>,
  book: null as unknown,
  structure: null as unknown,
  runtime: {
    start: null as unknown as ReturnType<typeof import("vitest").vi.fn>,
    pause: null as unknown as ReturnType<typeof import("vitest").vi.fn>,
    refresh: null as unknown as ReturnType<typeof import("vitest").vi.fn>,
    describeError: (error: unknown) => (error instanceof Error ? error.message : String(error)),
  },
}));

vi.mock("@/hooks/useBookStructure", () => ({ useBookStructure: () => ({ book: mocks.book, structure: mocks.structure, loading: false, error: undefined, reload: vi.fn() }) }));
vi.mock("@/github/useWorkingBranch", () => ({ useWorkingBranch: () => ({ branch: "main", ready: true, ensuring: false, error: null }) }));
vi.mock("@/outline/outlineSource", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/outline/outlineSource")>();
  return { ...original, browserOutlineSource: () => original.storeOutlineSource(mocks.store) };
});
vi.mock("@/autopilot/loader", () => ({ loadAutopilotRuntime: async () => mocks.runtime }));
vi.mock("@/autopilot/useBookFiles", () => ({ useBookFiles: () => ({ files: new Map(), failed: false }) }));

import i18n from "@/i18n";
import "@/i18n/outline";
import "@/i18n/design";
import "@/i18n/synopsisReview";
import { loadAutopilotTranslations } from "@/i18n/autopilot";
import { useAutopilotStore } from "@/autopilot/store";
import { OutlinePage } from "@/pages/OutlinePage";
import { MERGE_SERVER_VERSION } from "@/components/outline/studio/SynopsisReview";
import type { BookEntry } from "@/types/settings";

const t = (key: string, options?: Record<string, unknown>) => i18n.t(key, options) as string;
const BOOK: BookEntry = { id: "book-1", owner: "local", repo: "book-1", name: "The Glass Harbor", tokenIndex: null, storageMode: "local-only", addedAt: "2026-11-21T00:00:00.000Z" };
const IDEA = "A harbor town built on glass hides a lie that the tide will tell.";
const RUN_AT = "2026-11-27T09:00:00.000Z";
const RUN = "history/design/2026-11-27T09-00-00-000Z-run.json";

function Page() {
  return (
    <MemoryRouter initialEntries={["/app/books/book-1/planning?tab=studio"]}>
      <Routes><Route path="/app/books/:bookId/planning" element={<OutlinePage />} /></Routes>
    </MemoryRouter>
  );
}

async function open(files: Record<string, string>) {
  mocks.store = new MemoryBookStore(files);
  mocks.structure = { title: "The Glass Harbor", language: "en", ghostwriter: "default", ghostwriters: [], chapters: [], readerPersonas: [], loadedBranch: "main" };
  render(<Page />);
  await screen.findByRole("heading", { level: 1, name: t("outline.title") });
  await waitFor(() => expect(screen.queryByText(t("outline.loading"))).not.toBeInTheDocument());
}

function endedDesign(): AutopilotState {
  const state = createAutopilotState(new Date(RUN_AT), { idea: IDEA });
  state.design = { startedAt: RUN_AT, chapters: 3, endedAt: RUN_AT, outcome: "target", rounds: [] };
  state.status = "paused";
  return state;
}

const chapter = (number: number, title: string, body: string, extra: Record<string, unknown> = {}) => serializeOutlineChapter({ number, title, body, origin: "author", ...extra });
const BEFORE: Record<string, string> = {
  [OUTLINE_BOOK_FILE]: serializeOutlineBook({ body: IDEA, origin: "author" }),
  [outlineChapterPath(1)]: chapter(1, "Arrival", "Mira arrives."),
  [outlineChapterPath(2)]: chapter(2, "The key", "Mira finds the key.", { origin: "autopilot", design: { goal: "Find the key." } }),
  [outlineChapterPath(3)]: chapter(3, "The vault", "Mira opens the vault."),
};
const AFTER: Record<string, string> = {
  [OUTLINE_BOOK_FILE]: BEFORE[OUTLINE_BOOK_FILE],
  [outlineChapterPath(1)]: BEFORE[outlineChapterPath(1)],
  [outlineChapterPath(2)]: chapter(2, "The key under the wall", "Mira finds the key under the sea wall.", { origin: "autopilot", design: { goal: "Find the key before Orrin." } }),
  [outlineChapterPath(3)]: chapter(3, "The vault", "Mira opens the vault, and Orrin is waiting."),
};

function book(extra: Record<string, string> = {}): Record<string, string> {
  const version = designSnapshotChange(Object.entries(BEFORE).map(([path, content]) => ({ path, content })), { at: RUN_AT, reason: "run", run: RUN_AT })!;
  return { ...AFTER, [version.path]: version.content!, "autopilot/state.json": JSON.stringify(endedDesign()), ...extra };
}

/** A choice file for a chapter: a prompt, and the AI's version made from it when `result` says so. */
async function choiceFile(number: number, prompt: string, result?: { title: string; body: string; note: string; promptAtResult?: string }) {
  const comparison = await compareOutlineVersion({ files: BEFORE }, Object.entries(AFTER).map(([path, content]) => ({ path, content })));
  const difference = comparison.chapters.find((entry) => entry.number === number)!;
  const choice = outlineChoiceFor(RUN, difference, "prompt", "2026-11-27T12:00:00.000Z", prompt);
  if (result) {
    choice.result = { at: "2026-11-27T13:00:00.000Z", title: result.title, body: result.body, design: { goal: "Find the key." }, note: result.note, from: { prompt: await outlinePromptDigest(result.promptAtResult ?? prompt), before: difference.before?.contentDigest ?? "", after: difference.after?.contentDigest ?? "" } };
  }
  return { [outlineChoicePath(RUN, number)]: serializeOutlineChoice(choice) };
}

beforeAll(async () => {
  polyfillRadix();
  await i18n.changeLanguage("en");
  await loadAutopilotTranslations();
});

beforeEach(async () => {
  await i18n.changeLanguage("en");
  mocks.book = { ...BOOK };
  mocks.runtime.start = vi.fn(async () => undefined);
  mocks.runtime.pause = vi.fn(async () => undefined);
  mocks.runtime.refresh = vi.fn(async () => null);
  useAutopilotStore.setState((state) => ({ views: {}, summaries: {}, server: { ...state.server, info: null } }));
});

afterEach(() => cleanup());

const rows = async () => {
  const found = await waitFor(() => {
    const section = document.querySelector<HTMLElement>("[data-synopsis-review]");
    if (!section?.querySelector("[data-review-chapter]")) throw new Error("no comparison yet");
    return section;
  });
  return found;
};
const row = (number: number) => document.querySelector<HTMLElement>(`[data-review-chapter='${number}']`)!;
const choiceIn = (number: number) => readOutlineChoice(mocks.store.files.get(outlineChoicePath(RUN, number)));

describe("the prompts next to the chapters", () => {
  it("are saved as the author types, after a pause and when she leaves the field, in the choice of the chapter, never in the Synopsis", async () => {
    await open(book());
    await rows();
    fireEvent.click(within(row(2)).getByLabelText(t("synopsisReview.choice.prompt")));
    const field = await within(row(2)).findByLabelText(t("synopsisReview.prompt.label", { number: 2 }));
    expect(choiceIn(2)).toMatchObject({ choice: "prompt", prompt: "" });
    fireEvent.change(field, { target: { value: "Keep the new title, but the old goal." } });
    expect(choiceIn(2)!.prompt, "nothing is saved at every keystroke").toBe("");
    await waitFor(() => expect(choiceIn(2)!.prompt).toBe("Keep the new title, but the old goal."), { timeout: 5000 });
    await waitFor(() => expect(row(2).querySelector("[data-review-prompt-status]")).toHaveTextContent(t("synopsisReview.prompt.saved")));
    fireEvent.change(field, { target: { value: "Keep the new title, but the old goal, and Orrin." } });
    fireEvent.blur(field);
    await waitFor(() => expect(choiceIn(2)!.prompt).toBe("Keep the new title, but the old goal, and Orrin."));
    expect(mocks.store.files.get(outlineChapterPath(2))).toBe(AFTER[outlineChapterPath(2)]);
    expect(row(2).querySelector("[data-review-badge]")).toHaveTextContent(t("synopsisReview.state.prompt"));
  });

  it("is carried out at once with «Run this prompt now»: a run of the prompts for that chapter alone", async () => {
    await open(book(await choiceFile(2, "Merge the two.")));
    await rows();
    const runButton = within(row(2)).getByRole("button", { name: t("synopsisReview.prompt.run") });
    fireEvent.click(runButton);
    await waitFor(() => expect(mocks.runtime.start).toHaveBeenCalledWith("book-1", { merge: { version: RUN, chapters: [2] } }));
    const found = document.querySelector<HTMLElement>("[data-synopsis-review]")!;
    await waitFor(() => expect(found.querySelector("[data-review-outcome='prompts']")).toHaveTextContent(t("synopsisReview.outcome.prompts", { count: 1, list: "2" })));
  });

  it("is carried out with every other action, once confirmed with what it costs: the chapters to keep as they were come back now, and the prompts go to the AI", async () => {
    const keepOld = serializeOutlineChoice(outlineChoiceFor(RUN, (await compareOutlineVersion({ files: BEFORE }, Object.entries(AFTER).map(([path, content]) => ({ path, content })))).chapters.find((entry) => entry.number === 3)!, "old", "2026-11-27T12:00:00.000Z"));
    await open(book({ ...(await choiceFile(2, "Merge the two.")), [outlineChoicePath(RUN, 3)]: keepOld }));
    const found = await rows();
    fireEvent.click(within(found).getByRole("button", { name: t("synopsisReview.actions.execute") }));
    const confirm = await waitFor(() => found.querySelector<HTMLElement>("[data-review-confirm='execute']")!);
    expect(confirm).toHaveTextContent(t("synopsisReview.confirm.restore", { count: 1, list: "3" }));
    expect(confirm.querySelector("[data-review-confirm-prompts]")).toHaveTextContent(/The AI carries out the prompt of chapter 2: 1–2 calls,/);
    expect(confirm).toHaveTextContent(t("synopsisReview.confirm.cap"));
    expect(mocks.runtime.start).not.toHaveBeenCalled();
    fireEvent.click(within(confirm).getByRole("button", { name: t("synopsisReview.confirm.executeButton") }));
    await waitFor(() => expect(mocks.runtime.start).toHaveBeenCalledWith("book-1", { merge: { version: RUN, chapters: [2] } }));
    expect(mocks.store.files.get(outlineChapterPath(3)), "chapter 3 is back as it was").toBe(BEFORE[outlineChapterPath(3)]);
    expect(mocks.store.files.get(outlineChapterPath(2)), "the prompt writes nothing in the Synopsis").toBe(AFTER[outlineChapterPath(2)]);
    await waitFor(() => expect(found.querySelector("[data-review-outcome='prompts']")).toHaveTextContent(t("synopsisReview.outcome.prompts", { count: 1, list: "2" })));
  });
});

describe("the AI's version of a chapter", () => {
  it("waits for the author, who uses it: the entry becomes it, the author's, and the files as they were are kept first", async () => {
    await open(book(await choiceFile(2, "Merge the two.", { title: "The key, merged", body: "Mira finds the key under the wall, as before.", note: "The new place, the old goal." })));
    const found = await rows();
    expect(row(2).querySelector("[data-review-badge]")).toHaveTextContent(t("synopsisReview.state.proposed"));
    const result = row(2).querySelector<HTMLElement>("[data-review-result='proposed']")!;
    expect(result).toHaveTextContent(t("synopsisReview.result.note", { note: "The new place, the old goal." }));
    fireEvent.click(within(result).getByText(t("synopsisReview.result.show")));
    expect(result).toHaveTextContent("Mira finds the key under the wall, as before.");
    fireEvent.click(within(result).getByRole("button", { name: t("synopsisReview.result.use") }));
    await waitFor(() => expect(found.querySelector("[data-review-outcome='used']")).toHaveTextContent(t("synopsisReview.outcome.used", { count: 1, list: "2" })));
    const entry = mocks.store.files.get(outlineChapterPath(2))!;
    expect(entry).toContain("title: The key, merged");
    expect(entry).toContain("origin: author");
    expect(choiceIn(2)!.result!.applied).toBeTruthy();
    expect([...mocks.store.files.keys()].some((path) => path.endsWith("-restore.json")), "the files as they were kept as a version").toBe(true);
    expect(mocks.store.files.get("outline/changes.yml")).toMatch(/by: author/);
  });

  it("is let go when the author says so, and a version made from another prompt is told, never offered to use", async () => {
    await open(book(await choiceFile(2, "Merge the two.", { title: "The key, merged", body: "Merged.", note: "Merged." })));
    await rows();
    fireEvent.click(within(row(2).querySelector<HTMLElement>("[data-review-result]")!).getByRole("button", { name: t("synopsisReview.result.discard") }));
    await waitFor(() => expect(choiceIn(2)!.result!.discarded).toBeTruthy());
    await waitFor(() => expect(row(2).querySelector("[data-review-result='discarded']")).toHaveTextContent(t("synopsisReview.result.discarded")));
    cleanup();
    await open(book(await choiceFile(2, "A newer prompt.", { title: "Old", body: "Made from the older prompt.", note: "Old.", promptAtResult: "The older prompt." })));
    await rows();
    const stale = row(2).querySelector<HTMLElement>("[data-review-result='stale']")!;
    expect(stale).toHaveTextContent(t("synopsisReview.result.stale"));
    expect(within(stale).queryByRole("button", { name: t("synopsisReview.result.use") })).toBeNull();
  });

  it("all of them are used at once, once confirmed", async () => {
    await open(book({ ...(await choiceFile(2, "Merge the two.", { title: "The key, merged", body: "Merged two.", note: "Two." })), ...(await choiceFile(3, "Merge three.", { title: "The vault, merged", body: "Merged three.", note: "Three." })) }));
    const found = await rows();
    fireEvent.click(within(found).getByRole("button", { name: t("synopsisReview.actions.useAll", { count: 2 }) }));
    const confirm = await waitFor(() => found.querySelector<HTMLElement>("[data-review-confirm='useAll']")!);
    expect(confirm).toHaveTextContent(t("synopsisReview.confirm.useAll", { count: 2, list: "2, 3" }));
    fireEvent.click(within(confirm).getByRole("button", { name: t("synopsisReview.confirm.useAllButton") }));
    await waitFor(() => expect(found.querySelector("[data-review-outcome='used']")).toHaveTextContent(t("synopsisReview.outcome.used", { count: 2, list: "2, 3" })));
    expect(mocks.store.files.get(outlineChapterPath(2))).toContain("Merged two.");
    expect(mocks.store.files.get(outlineChapterPath(3))).toContain("Merged three.");
  });
});

describe("on a personal server", () => {
  it("that does not carry out prompts, the prompts stay saved and the run is not offered", async () => {
    mocks.book = { ...BOOK, autopilotHost: "server" };
    useAutopilotStore.setState((state) => ({ server: { ...state.server, info: { serverId: "s", name: "Home", version: "0.1.31", protocol: 1, features: ["autopilot", "autopilot-design"] } as never } }));
    await open(book(await choiceFile(2, "Merge the two.")));
    const found = await rows();
    expect(row(2)).toHaveTextContent(t("synopsisReview.prompt.serverWithout", { version: MERGE_SERVER_VERSION }));
    expect(within(row(2)).getByRole("button", { name: t("synopsisReview.prompt.run") })).toBeDisabled();
    expect(within(found).getByRole("button", { name: t("synopsisReview.actions.execute") })).toBeDisabled();
  });
});
