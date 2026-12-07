import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { builtinAuditors, builtinReaderPersonas, builtinTeamProfiles, mergeAuditors, resolveEditorialConfig, type EditorialRunRequest, type OutlineChapterEntry } from "narrarium-engine";

// The host of «Redo the loop»: it reads the room of the book when it opens, shows the launcher in its redo mode, and on start writes one run for each target and tells the panel;
// what the autopilot refuses leaves the runs saved and is said by the launcher, and the panel still learns that they exist.

const mocks = vi.hoisted(() => ({ loadEditorialRoom: vi.fn(), startEditorialRuns: vi.fn() }));
vi.mock("@/editorial/runs", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/editorial/runs")>()), loadEditorialRoom: mocks.loadEditorialRoom, startEditorialRuns: mocks.startEditorialRuns }));

import i18n from "@/i18n";
import "@/i18n/editorial";
import RedoLoopHost from "@/components/compare/RedoLoopHost";
import type { LastLoop, RedoTarget } from "@/editorial/redoLoop";
import type { BookEntry } from "@/types/settings";
import { MemoryRouter } from "react-router-dom";

const t = (key: string, options?: Record<string, unknown>) => i18n.t(key, options) as string;
const BOOK: BookEntry = { id: "book-1", owner: "local", repo: "book-1", name: "The Glass Harbor", tokenIndex: null, storageMode: "local-only", addedAt: "2026-11-21T00:00:00.000Z" };
const entry = (number: number): OutlineChapterEntry => ({ number, path: `outline/chapters/00${number}.md`, title: `Title ${number}`, body: "What happens.", origin: "author", contentDigest: `d${number}`, intact: false, frontmatter: {} });
const TARGETS: RedoTarget[] = [{ kind: "entry", number: 1 }, { kind: "entry", number: 2 }];
const ROOM = { team: builtinTeamProfiles("en"), readers: builtinReaderPersonas("en"), auditors: mergeAuditors({ builtins: builtinAuditors("en"), book: [] }), problems: [] };

function last(): LastLoop {
  const request: EditorialRunRequest = { preset: "chapter-design", scope: { kind: "chapter", ref: "chapter:2", chapter: 2, label: "Chapter 2" }, rounds: { count: 3, mode: "up-to" }, participants: { provocateurs: ["devils-advocate"], guardians: [], readers: [], researcher: false, readerIdeaReview: false } };
  const { config } = resolveEditorialConfig({ request, runId: "run-aaaaaaaa", now: "2026-12-01T09:00:00.000Z", createdBy: "author" });
  return { runId: "run-aaaaaaaa", config, createdAt: config.createdAt };
}

function host(patch: Partial<Parameters<typeof RedoLoopHost>[0]> = {}) {
  const onOpenChange = vi.fn();
  const onStarted = vi.fn();
  const props = { open: true, onOpenChange, book: BOOK, branch: "main", language: "en", entries: [entry(1), entry(2)], chapters: [], targets: TARGETS, last: last(), onStarted, ...patch };
  render(<MemoryRouter><RedoLoopHost {...props} /></MemoryRouter>);
  return { onOpenChange, onStarted };
}

const dialog = () => document.querySelector<HTMLElement>("[role='dialog']");
const start = () => document.querySelector<HTMLButtonElement>("[data-editorial-start]")!;
const ready = () => waitFor(() => expect(dialog()?.querySelector("[data-editorial-redo-targets]")).not.toBeNull(), { timeout: 15_000 });

beforeEach(async () => {
  await i18n.changeLanguage("en");
  mocks.loadEditorialRoom.mockReset().mockResolvedValue(ROOM);
  mocks.startEditorialRuns.mockReset().mockResolvedValue({ runIds: ["run-n1", "run-n2"], problems: [] });
});
afterEach(cleanup);

describe("the host of «Redo the loop»", () => {
  it("reads the room of the book when it opens and shows the launcher in redo mode, for the chapters it was opened for", async () => {
    host();
    await ready();
    expect(mocks.loadEditorialRoom).toHaveBeenCalledWith(BOOK, "main", "en");
    expect(dialog()!.querySelector("[data-editorial-redo-last]")).not.toBeNull();
    expect(dialog()).toHaveTextContent("Title 1");
    expect(dialog()).toHaveTextContent("Title 2");
  });

  it("reads nothing while it is closed", () => {
    host({ open: false });
    expect(mocks.loadEditorialRoom).not.toHaveBeenCalled();
    expect(dialog()).toBeNull();
  });

  it("starts one run for each chapter with the settings of the form, tells the panel which runs were made and closes", async () => {
    const { onStarted, onOpenChange } = host();
    await ready();
    fireEvent.click(start());
    await waitFor(() => expect(onStarted).toHaveBeenCalledTimes(1));
    const call = mocks.startEditorialRuns.mock.calls[0][0] as { book: BookEntry; branch: string; requests: EditorialRunRequest[] };
    expect(call.book).toBe(BOOK);
    expect(call.branch).toBe("main");
    expect(call.requests.map((request) => request.scope.ref)).toEqual(["chapter:1", "chapter:2"]);
    expect(call.requests.every((request) => request.preset === "chapter-design" && request.rounds?.count === 1 && request.apply === "never")).toBe(true);
    expect(onStarted).toHaveBeenCalledWith({ runIds: ["run-n1", "run-n2"], targets: TARGETS });
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
  });

  it("says what the engine refused, writes nothing for the panel to wait for, and keeps the dialog open", async () => {
    mocks.startEditorialRuns.mockResolvedValue({ runIds: [], problems: ["The chapter has no entry."] });
    const { onStarted, onOpenChange } = host();
    await ready();
    fireEvent.click(start());
    await waitFor(() => expect(dialog()).toHaveTextContent("The chapter has no entry."));
    expect(onStarted).not.toHaveBeenCalled();
    expect(onOpenChange).not.toHaveBeenCalledWith(false);
  });

  it("when the autopilot refuses, the runs stay saved: the panel is told, and the dialog says why it did not start", async () => {
    mocks.startEditorialRuns.mockResolvedValue({ runIds: ["run-n1", "run-n2"], problems: [], error: { kind: "refused", detail: "another run is going" } });
    const { onStarted } = host();
    await ready();
    fireEvent.click(start());
    await waitFor(() => expect(dialog()).toHaveTextContent("another run is going"));
    expect(onStarted).toHaveBeenCalledWith({ runIds: ["run-n1", "run-n2"], targets: TARGETS });
  });

  it("says a failure the engine does not explain with the working-copy advice when the book has no working copy yet", async () => {
    mocks.startEditorialRuns.mockResolvedValue({ runIds: [], problems: [], error: { kind: "working-copy", detail: "" } });
    const { onStarted } = host();
    await ready();
    fireEvent.click(start());
    await waitFor(() => expect(dialog()).toHaveTextContent(t("editorialRuns.errors.workingCopy")));
    expect(onStarted).not.toHaveBeenCalled();
  });
});
