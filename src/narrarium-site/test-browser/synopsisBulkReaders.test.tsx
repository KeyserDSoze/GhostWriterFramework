import { cleanup, fireEvent, render, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  BIBLE_DECISIONS_FILE,
  OUTLINE_BOOK_FILE,
  outlineChapterPath,
  readOutlineChapter,
  serializeOutlineBook,
  serializeOutlineChapter,
  writeSynopsisCandidate,
  type AiPort,
  type AiRequest,
} from "narrarium-engine";
import { MemoryBookStore, createFakeAutopilotAi, seedBookFiles } from "narrarium-engine/testing";

// «Ask the readers» for several drafts of the Synopsis at once: the selected drafts are read by the reader panel of the book, one after the other, each blind (the engine's own
// protocol, the same as the button of one draft), after a summary that says how many drafts are read, which are left out and why, and how many AI calls it makes. Nothing of
// the Synopsis changes: only the comparisons are kept, each shown again under its draft.

const mocks = vi.hoisted(() => ({ ai: null as unknown as AiPort & { calls: AiRequest[] } }));
vi.mock("@/autopilot/browserAi", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/autopilot/browserAi")>()),
  createBrowserAi: () => mocks.ai,
}));

import i18n from "@/i18n";
import "@/i18n/compare";
import "@/i18n/versionActions";
import SynopsisDraftsCompare from "@/components/compare/SynopsisDraftsCompare";
import { storeOutlineSource } from "@/outline/outlineSource";
import type { BookEntry } from "@/types/settings";
import { revealDraftCard } from "./helpers/synopsisDrafts";

const t = (key: string, options?: Record<string, unknown>) => i18n.t(key, options) as string;
const BOOK: BookEntry = { id: "book-1", owner: "local", repo: "book-1", name: "The Glass Harbor", tokenIndex: null, storageMode: "local-only", addedAt: "2026-11-21T00:00:00.000Z" };
const NOW = new Date("2026-12-01T09:00:00.000Z");
const NIGHT = "at night, and the tide is wrong";

function files(): Record<string, string> {
  return {
    ...seedBookFiles(),
    [OUTLINE_BOOK_FILE]: serializeOutlineBook({ body: "A harbour town built on glass hides a lie.", origin: "author" }),
    [outlineChapterPath(1)]: serializeOutlineChapter({ number: 1, title: "The Harbour", body: "Mira reaches the harbour at dawn.", origin: "author" }),
    [outlineChapterPath(2)]: serializeOutlineChapter({ number: 2, title: "The Key", body: "Mira finds the key.", origin: "author" }),
    [outlineChapterPath(3)]: serializeOutlineChapter({ number: 3, title: "The Vault", body: "Mira opens the vault.", origin: "author" }),
    [outlineChapterPath(4)]: serializeOutlineChapter({ number: 4, title: "The Bell", body: "The bell rings.", origin: "author" }),
    [BIBLE_DECISIONS_FILE]: "---\ntype: bible\nid: bible:decisions\ntitle: Decisions\ndecisions: []\n---\n",
  };
}

async function addDraft(store: MemoryBookStore, id: string, number: number, body: string, op: "update" | "delete" | "create" = "update"): Promise<void> {
  const path = outlineChapterPath(number);
  const file = await store.read(path);
  const active = file ? (await readOutlineChapter(path, number, file.content, file.hash)).entry : null;
  const change = writeSynopsisCandidate({
    id,
    target: active ? { kind: "entry", number } : { kind: "new-entry", number },
    op,
    active: active ? { hash: active.hash!, contentDigest: active.contentDigest } : null,
    origin: "editorial",
    run: "run-7",
    round: 1,
    now: NOW,
    title: `Chapter ${number}`,
    body,
    note: "A proposal.",
  });
  store.write(change.path, change.content!);
}

/** Three drafts that can be read (chapters 1, 2, 4), one that cannot because its entry changed after it was made (3). */
async function book(): Promise<MemoryBookStore> {
  const store = new MemoryBookStore(files());
  await addDraft(store, "cand-one", 1, `Mira reaches the harbour ${NIGHT}.`);
  await addDraft(store, "cand-two", 2, "Mira steals the key from the keeper.");
  await addDraft(store, "cand-three", 3, "Mira breaks into the vault.");
  await addDraft(store, "cand-four", 4, `The bell rings ${NIGHT}.`);
  store.write(outlineChapterPath(3), serializeOutlineChapter({ number: 3, title: "The Vault", body: "Mira opens the vault, at last.", origin: "author" }));
  return store;
}

function answers(extra: Record<string, (request: AiRequest) => unknown> = {}) {
  return createFakeAutopilotAi({
    answer: (request) => {
      const own = extra[request.json?.name ?? ""];
      if (own) return own(request);
      if (request.json?.name === "version_reader_judgement") {
        const first = /VERSION 1:\n([\s\S]*?)\n\nVERSION 2:/.exec(request.user)?.[1] ?? "";
        const night = first.includes(NIGHT.split(",")[0]) ? "1" : "2";
        return { preferred: night, scores: [{ criterion: "interest", version_1: night === "1" ? 9 : 5, version_2: night === "2" ? 9 : 5 }], reasons: "The night pulls me in.", evidence: [] };
      }
      return undefined;
    },
  });
}

function open(store: MemoryBookStore) {
  const onChanged = vi.fn();
  render(<MemoryRouter><SynopsisDraftsCompare book={BOOK} branch="main" source={storeOutlineSource(store)} refreshKey="1" language="en" onChanged={onChanged} /></MemoryRouter>);
  return { onChanged };
}

const present = <T extends Element>(find: () => T | null | undefined, timeout = 15_000) => waitFor(() => {
  const element = find();
  if (!element) throw new Error("the element is not there yet");
  return element;
}, { timeout });
const card = (id: string) => revealDraftCard(id);
const bulk = () => document.querySelector<HTMLElement>("[data-drafts-bulk]")!;
const select = async (...ids: string[]) => {
  for (const id of ids) {
    const selected = await present(() => card(id));
    fireEvent.click(within(selected).getByRole("checkbox"));
  }
};
const comparisons = (store: MemoryBookStore) => Object.keys(store.toObject()).filter((path) => path.startsWith("editorial/comparisons/"));

beforeEach(async () => {
  await i18n.changeLanguage("en");
  mocks.ai = answers();
});
afterEach(cleanup);

describe("«Ask the readers» for the selected drafts", () => {
  it("says first how many drafts are read, which are left out and why, and how many AI calls it makes; nothing is asked before the author confirms", async () => {
    const store = await book();
    open(store);
    await select("cand-one", "cand-two");
    fireEvent.click(bulk().querySelector<HTMLButtonElement>("[data-bulk-action='readers']")!);
    const summary = await present(() => bulk().querySelector<HTMLElement>("[data-bulk-summary='readers']"));
    expect(summary).toHaveTextContent(t("compare.bulk.summary.readers", { count: 2 }));
    expect(summary).toHaveTextContent(t("compare.bulk.readersCalls", { count: 6, readers: 3 }));
    expect(summary.querySelector("[data-bulk-skip]")).toBeNull();
    fireEvent.click(within(summary).getByRole("button", { name: t("compare.bulk.cancel") }));
    // The draft out of date, selected where it is kept (the history): left out, and why.
    await select("cand-three");
    fireEvent.click(bulk().querySelector<HTMLButtonElement>("[data-bulk-action='readers']")!);
    const stale = await present(() => bulk().querySelector<HTMLElement>("[data-bulk-summary='readers']"));
    expect(stale).toHaveTextContent(t("compare.bulk.summary.readers", { count: 0 }));
    expect(stale.querySelector("[data-bulk-skip='cand-three']")).toHaveTextContent(t("compare.bulk.skip.stale"));
    expect(within(stale).getByRole("button", { name: t("compare.bulk.confirm") })).toBeDisabled();
    expect(mocks.ai.calls).toHaveLength(0);
    expect(comparisons(store)).toEqual([]);
  });

  it("reads each draft with its own readers, blind, one after the other; shows each reading under its draft and what happened to each draft; changes nothing but the comparisons", async () => {
    const store = await book();
    const before = store.toObject();
    const { onChanged } = open(store);
    await select("cand-one", "cand-two");
    fireEvent.click(bulk().querySelector<HTMLButtonElement>("[data-bulk-action='readers']")!);
    const summary = await present(() => bulk().querySelector<HTMLElement>("[data-bulk-summary='readers']"));
    fireEvent.click(within(summary).getByRole("button", { name: t("compare.bulk.confirm") }));

    const results = await present(() => {
      const list = bulk().querySelector<HTMLElement>("[data-bulk-results]");
      return list?.querySelector("[data-bulk-result='cand-two']") ? list : null;
    });
    expect(mocks.ai.calls).toHaveLength(6);
    for (const call of mocks.ai.calls) {
      expect(call.capability).toBe("reader-evaluation");
      expect(call.user).not.toMatch(/current version|proposal|draft|editorial|run-7/i);
    }
    expect(results.querySelector("[data-bulk-result='cand-one']")).toHaveAttribute("data-bulk-outcome", "judged");
    expect(results.querySelector("[data-bulk-result='cand-one']")).toHaveTextContent(t("compare.bulk.readersDetail", { draft: 3, current: 0, tie: 0 }));
    expect(results.querySelector("[data-bulk-result='cand-two']")).toHaveAttribute("data-bulk-outcome", "judged");
    expect(results.querySelector("[data-bulk-result='cand-three']")).toBeNull();
    for (const id of ["cand-one", "cand-two"]) await present(() => card(id)?.querySelector("[data-version-readers]"));
    // The readers can be asked again: the selection stays.
    expect(bulk().querySelector("[data-bulk-action='readers']")).not.toBeNull();
    expect(card("cand-three")?.querySelector("[data-version-readers]")).toBeNull();

    const after = store.toObject();
    const changed = Object.keys({ ...before, ...after }).filter((path) => before[path] !== after[path]);
    expect(changed.sort()).toEqual(comparisons(store).sort());
    expect(comparisons(store)).toHaveLength(2);
    expect(onChanged, "the Synopsis did not change").not.toHaveBeenCalled();
  });

  it("leaves out a draft that deletes or moves an entry, and a draft that has no current entry to be read against", async () => {
    const store = await book();
    await addDraft(store, "cand-gone", 2, "", "delete");
    await addDraft(store, "cand-new", 9, "A chapter that does not exist yet.", "create");
    open(store);
    await select("cand-one", "cand-gone", "cand-new");
    fireEvent.click(bulk().querySelector<HTMLButtonElement>("[data-bulk-action='readers']")!);
    const summary = await present(() => bulk().querySelector<HTMLElement>("[data-bulk-summary='readers']"));
    expect(summary).toHaveTextContent(t("compare.bulk.summary.readers", { count: 1 }));
    expect(summary.querySelector("[data-bulk-skip='cand-gone']")).toHaveTextContent(t("compare.bulk.skip.noText"));
    expect(summary.querySelector("[data-bulk-skip='cand-new']")).toHaveTextContent(t("compare.bulk.skip.noEntry"));
  });

  it("says which draft could not be read and goes on with the others: a reader that fails is a failure of that draft only", async () => {
    mocks.ai = answers({
      version_reader_judgement: (request) => {
        if (request.user.includes("steals the key")) throw new Error("The provider did not answer.");
        const first = /VERSION 1:\n([\s\S]*?)\n\nVERSION 2:/.exec(request.user)?.[1] ?? "";
        const night = first.includes("at night") ? "1" : "2";
        return { preferred: night, scores: [{ criterion: "interest", version_1: 7, version_2: 7 }], reasons: "Fine.", evidence: [] };
      },
    });
    const store = await book();
    open(store);
    await select("cand-one", "cand-two");
    fireEvent.click(bulk().querySelector<HTMLButtonElement>("[data-bulk-action='readers']")!);
    const summary = await present(() => bulk().querySelector<HTMLElement>("[data-bulk-summary='readers']"));
    fireEvent.click(within(summary).getByRole("button", { name: t("compare.bulk.confirm") }));
    const results = await present(() => {
      const list = bulk().querySelector<HTMLElement>("[data-bulk-results]");
      return list?.querySelector("[data-bulk-result='cand-two']") ? list : null;
    });
    expect(results.querySelector("[data-bulk-result='cand-one']")).toHaveAttribute("data-bulk-outcome", "judged");
    expect(results.querySelector("[data-bulk-result='cand-two']")).toHaveAttribute("data-bulk-outcome", "failed");
  });

  it("is offered with the other choices for the drafts selected, in Italian too", async () => {
    await i18n.changeLanguage("it");
    const store = await book();
    open(store);
    await select("cand-one");
    const button = bulk().querySelector<HTMLButtonElement>("[data-bulk-action='readers']")!;
    expect(button).toHaveTextContent(t("compare.bulk.actions.readers"));
    expect(t("compare.bulk.actions.readers")).not.toBe("compare.bulk.actions.readers");
    expect(t("compare.bulk.actions.readers")).toMatch(/lettori/i);
  });
});
