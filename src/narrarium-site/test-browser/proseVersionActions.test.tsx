import { cleanup, fireEvent, render, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { renderMarkdown, writeProseCandidate, type VersionComparisonRecord } from "narrarium-engine";
import { MemoryBookStore } from "narrarium-engine/testing";
import { polyfillRadix } from "./helpers/radix";

// Mandate §8 (wave 2): the prose comparison — of a scene and of a chapter — carries the universal action bar, the same as the Synopsis and the Script:
// «Keep current» and «Use the proposal» (no AI), «Let the Director choose», «Ask the readers», «Regenerate with a prompt», «Merge with a prompt». The
// readers and the merge are the engine's universal services (called here with the Writing's unit: the chapter, its target, the scene of the panel), so
// they are replaced at that boundary to see what the panel asks and says; nothing of the book changes by asking the readers.

const mocks = vi.hoisted(() => ({
  store: null as unknown as InstanceType<typeof import("narrarium-engine/testing").MemoryBookStore>,
  readers: vi.fn(),
  merge: vi.fn(),
  regenerate: vi.fn(),
}));
vi.mock("@/autopilot/browserStore", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/autopilot/browserStore")>()),
  createBrowserBookStore: () => mocks.store,
}));
vi.mock("@/compare/versionActions", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/compare/versionActions")>()),
  runVersionReaders: (...args: unknown[]) => mocks.readers(...args),
  runVersionMerge: (...args: unknown[]) => mocks.merge(...args),
  runVersionRegeneration: (...args: unknown[]) => mocks.regenerate(...args),
}));

import i18n from "@/i18n";
import "@/i18n/compare";
import "@/i18n/versionActions";
import ProseDraftsCompare from "@/components/compare/ProseDraftsCompare";
import type { BookEntry } from "@/types/settings";

const t = (key: string, options?: Record<string, unknown>) => i18n.t(key, options) as string;
const BOOK: BookEntry = { id: "book-1", owner: "local", repo: "book-1", name: "The Glass Harbor", tokenIndex: null, storageMode: "local-only", addedAt: "2026-11-21T00:00:00.000Z" };
const NOW = new Date("2026-12-02T09:00:00.000Z");
const SLUG = "001-the-gate";

async function book(): Promise<MemoryBookStore> {
  const store = new MemoryBookStore({
    [`chapters/${SLUG}/chapter.md`]: renderMarkdown({ type: "chapter", id: `chapter:${SLUG}`, number: 1, title: "The Gate" }, "# The Gate"),
    [`chapters/${SLUG}/001-arrival.md`]: renderMarkdown({ type: "paragraph", id: `paragraph:${SLUG}:001-arrival`, number: 1, title: "Arrival" }, "Mira walks to the gate."),
  });
  for (const [id, body] of [["cand-first", "Mira runs to the gate."], ["cand-second", "Mira crawls to the gate."]] as const) {
    const written = await writeProseCandidate({ read: (path) => store.read(path), id, chapter: { slug: SLUG, title: "The Gate" }, scenes: [{ slug: "001-arrival", number: 1, title: "Arrival", body }], origin: "editorial", run: "run-1", now: NOW });
    await store.commit(written.changes, "a proposal");
  }
  return store;
}

const READERS: VersionComparisonRecord = {
  id: "cmp-1", schema: 1, level: "writing", unit: { level: "writing", chapter: SLUG, target: "final" },
  a: { ref: { kind: "current" }, label: "the current text", fingerprint: "aaaa" }, b: { ref: { kind: "candidate", id: "cand-first" }, label: "the proposal", fingerprint: "bbbb" },
  judge: "readers", rubric: [], readers: ["reader-one"], judgements: [], locks: { a: [], b: [] },
  summary: { preferred: { a: 0, b: 1, tie: 0 }, averages: { a: {}, b: {} }, overall: { a: null, b: null }, blocked: [], bestValid: "b" },
  status: "done", by: "author", usage: { calls: 1, inputTokens: 1, outputTokens: 1 } as unknown as VersionComparisonRecord["usage"], created_at: NOW.toISOString(), updated_at: NOW.toISOString(),
};

beforeAll(() => {
  polyfillRadix();
});

beforeEach(async () => {
  await i18n.changeLanguage("en");
  mocks.store = await book();
  mocks.readers.mockReset().mockResolvedValue(READERS);
  mocks.merge.mockReset().mockResolvedValue({ id: "merge-1", status: "completed", candidate: { id: "cand-merged", path: "x", valid: true }, problems: [], usage: {}, record: {} });
  mocks.regenerate.mockReset().mockResolvedValue({ id: "regen-1", status: "completed", candidate: { id: "cand-again", path: "x" }, problems: [], usage: {}, record: {} });
});

afterEach(() => cleanup());

function open(scene?: string) {
  render(<MemoryRouter><ProseDraftsCompare book={BOOK} branch="main" chapter={{ slug: SLUG, number: 1, title: "The Gate" }} language="en" {...(scene ? { scene } : {})} /></MemoryRouter>);
}

const card = (id: string) => waitFor(() => {
  const found = document.querySelector<HTMLElement>(`[data-prose-proposal='${id}']`);
  if (!found?.querySelector("[data-prose-scene]")) throw new Error("not shown yet");
  return found;
});

describe("the universal comparison in the prose (§8)", () => {
  it("each proposal has the one action bar: keep, use, the Director, the readers, regenerate and merge, as a keyboard toolbar", async () => {
    open();
    const first = await card("cand-first");
    const toolbar = within(first).getByRole("toolbar", { name: t("versionActions.toolbar", { what: t("compare.prose.actions.label") }) });
    expect([...toolbar.querySelectorAll("[data-prose-action]")].map((button) => button.getAttribute("data-prose-action"))).toEqual(["keep", "use", "director", "readers", "regenerate", "merge", "diff"]);
    expect(within(toolbar).getByRole("button", { name: t("compare.prose.actions.useAll") })).toBeEnabled();
  });

  it("«Ask the readers» asks the engine's readers about the current text and this proposal, shows their judgement, and changes nothing", async () => {
    open();
    const first = await card("cand-first");
    const before = mocks.store.toObject();
    fireEvent.click(first.querySelector<HTMLButtonElement>("[data-prose-action='readers']")!);
    await waitFor(() => expect(first.querySelector("[data-prose-outcome='version']")).toHaveTextContent(t("versionActions.outcome.readers")));
    expect(mocks.readers).toHaveBeenCalledTimes(1);
    const [, request] = mocks.readers.mock.calls[0] as [unknown, { unit: unknown; a: unknown; b: unknown }];
    expect(request.unit).toEqual({ level: "writing", chapter: SLUG, target: "final" });
    expect(request.a).toEqual({ kind: "current" });
    expect(request.b).toEqual({ kind: "candidate", id: "cand-first" });
    expect(within(first).getByText(t("versionActions.readers.title"))).toBeInTheDocument();
    expect(mocks.store.toObject()).toEqual(before);
  });

  it("«Merge with a prompt» merges the proposal (B) with what the author picks as A — the current text or another proposal — through the engine's merge", async () => {
    open();
    const first = await card("cand-first");
    fireEvent.click(first.querySelector<HTMLButtonElement>("[data-prose-action='merge']")!);
    const form = first.querySelector<HTMLFormElement>("[data-version-form='merge']")!;
    const options = [...form.querySelectorAll("option")].map((option) => option.textContent ?? "");
    expect(options[0]).toBe(t("versionActions.merge.current"));
    expect(options.some((label) => label.startsWith(t("compare.prose.proposal")))).toBe(true);
    fireEvent.change(form.querySelector("[data-version-merge-with]")!, { target: { value: "1" } });
    fireEvent.change(form.querySelector("[data-version-prompt='merge']")!, { target: { value: "The pace of A, the crawl of B." } });
    fireEvent.submit(form);
    await waitFor(() => expect(first.querySelector("[data-prose-outcome='version']")).toHaveTextContent(t("versionActions.outcome.merged")));
    const [, request] = mocks.merge.mock.calls[0] as [unknown, { unit: unknown; a: unknown; b: unknown; prompt: string; mode: string }];
    expect(request).toMatchObject({ unit: { level: "writing", chapter: SLUG, target: "final" }, a: { kind: "candidate", id: "cand-second" }, b: { kind: "candidate", id: "cand-first" }, prompt: "The pace of A, the crawl of B.", mode: "instructed" });
  });

  it("on a scene's page the bar is the scene's: the merge and the readers are about that scene, and the whole chapter is not offered", async () => {
    open("001-arrival");
    const first = await card("cand-first");
    expect(first.querySelector("[data-prose-action='use']")).toBeNull();
    fireEvent.click(first.querySelector<HTMLButtonElement>("[data-prose-action='readers']")!);
    await waitFor(() => expect(mocks.readers).toHaveBeenCalledTimes(1));
    expect((mocks.readers.mock.calls[0][1] as { unit: unknown }).unit).toEqual({ level: "writing", chapter: SLUG, target: "final", scenes: ["001-arrival"] });
  });
});
