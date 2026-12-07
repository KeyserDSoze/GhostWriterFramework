import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { consolidateUnits, designUnits, listSynopsisCandidates, outlineChapterPath, parseOutline, readConsolidationLedger, serializeOutlineChapter, writeSynopsisCandidate } from "narrarium-engine";
import { MemoryBookStore } from "narrarium-engine/testing";
import i18n from "@/i18n";
import { loadAutopilotTranslations } from "@/i18n/autopilot";
import { needsYou } from "@/environment/needsYou";
import { synopsisStateHref } from "@/environment/routes";
import { outlineCounts } from "@/outline/entryState";
import { designEntryState, waitingSynopsisDrafts } from "@/environment/designReadiness";
import { DEFAULT_SETTINGS, type BookEntry } from "@/types/settings";
import { useSettingsStore } from "@/store/settingsStore";
import type { ActiveBook } from "@/autopilot/activeBooks";

const reading = vi.hoisted(() => ({ units: null as unknown, active: [] as unknown[] }));
vi.mock("@/environment/useBookUnits", () => ({ useBookUnits: () => reading.units }));
vi.mock("@/autopilot/useActiveBooks", () => ({ useActiveBooks: () => reading.active }));
vi.mock("@/github/useWorkingBranch", () => ({ useWorkingBranch: () => ({ branch: "main", ensuring: false, ready: true, error: null }) }));
vi.mock("@/outline/outlineSource", () => ({ browserOutlineSource: () => ({}) }));

import { NeedsYou } from "@/components/layout/NeedsYou";

const BOOK: BookEntry = { id: "book-1", owner: "local", repo: "book-1", name: "The Glass Harbor", tokenIndex: null, storageMode: "local-only", addedAt: "2026-11-21T00:00:00.000Z" };
const t = (key: string, options?: Record<string, unknown>) => i18n.t(key, options) as string;

/** Five entries of the Synopsis: 1 and 5 approved (5 changed since), 2 and 3 with a draft that waits, 4 empty. */
async function units() {
  const store = new MemoryBookStore({
    [outlineChapterPath(1)]: serializeOutlineChapter({ number: 1, title: "Arrival", body: "Mira reaches the harbour." }),
    [outlineChapterPath(2)]: serializeOutlineChapter({ number: 2, title: "The Storm", body: "The sea wall breaks." }),
    [outlineChapterPath(3)]: serializeOutlineChapter({ number: 3, title: "The Vault", body: "The vault opens." }),
    [outlineChapterPath(4)]: serializeOutlineChapter({ number: 4, origin: "autopilot" }),
    [outlineChapterPath(5)]: serializeOutlineChapter({ number: 5, title: "The Return", body: "Mira comes back." }),
  });
  const outline = async () => (await parseOutline(await store.readMany([...store.files.keys()].filter((path) => path.startsWith("outline/"))))).chapters;
  await consolidateUnits(store, { level: "design", units: designUnits({ chapters: await outline() } as never).filter((unit) => unit.chapter === 1 || unit.chapter === 5), now: new Date("2026-12-02T10:00:00.000Z") });
  store.write(outlineChapterPath(5), serializeOutlineChapter({ number: 5, title: "The Return", body: "Mira comes back, older." }));
  const entries = await outline();
  for (const entry of entries.filter((item) => item.number === 2 || item.number === 3)) {
    await store.commit([writeSynopsisCandidate({ target: { kind: "entry", number: entry.number }, op: "update", active: { hash: entry.hash, contentDigest: entry.contentDigest }, origin: "editorial", now: new Date("2026-12-03T09:00:00.000Z"), title: "Sharper", body: "A sharper version." })], "draft");
  }
  return {
    loaded: true, loading: false, failed: false, entries,
    ledgers: { design: readConsolidationLedger(store.files.get("editorial/consolidation/design.yml"), "design").value },
    synopsisCandidates: listSynopsisCandidates([...store.files].map(([path, content]) => ({ path, content }))).candidates,
  };
}

const waiting = (): ActiveBook => ({ id: "book-1", name: "The Glass Harbor", host: "browser", state: "plan", kind: "attention", step: null });

function Where() {
  return <p data-testid="where">{useLocation().pathname}{useLocation().search}</p>;
}

beforeEach(async () => {
  await loadAutopilotTranslations();
  await i18n.changeLanguage("en");
  useSettingsStore.setState({ settings: { ...DEFAULT_SETTINGS, books: [BOOK] } });
  reading.active = [];
});

afterEach(() => {
  cleanup();
  useSettingsStore.setState({ settings: DEFAULT_SETTINGS });
});

describe("what needs the author", () => {
  const counts = (byFilter: Record<string, number>) => ({ byFilter }) as never;

  it("is the autopilot's question first, then the drafts to choose, then the entries to approve, each with its link", () => {
    const needs = needsYou({ bookId: "book-1", counts: counts({ decision: 3, toApprove: 26 }), autopilot: { kind: "attention", state: "question" } });
    expect(needs).toEqual([
      { kind: "autopilot", state: "question", href: "/app/books/book-1/autopilot" },
      { kind: "drafts", count: 3, href: synopsisStateHref("book-1", "decision") },
      { kind: "approve", count: 26, href: synopsisStateHref("book-1", "toApprove") },
    ]);
  });

  it("is nothing when nothing waits, and does not count an autopilot that only runs or is paused", () => {
    expect(needsYou({ bookId: "b", counts: counts({ decision: 0, toApprove: 0 }), autopilot: null })).toEqual([]);
    expect(needsYou({ bookId: "b", counts: null, autopilot: { kind: "running", state: "running" } })).toEqual([]);
    expect(needsYou({ bookId: "b", counts: null, autopilot: { kind: "paused", state: "paused" } })).toEqual([]);
  });
});

describe("«Needs you» in the menu of a book", () => {
  async function show(language: "en" | "it" = "en") {
    await i18n.changeLanguage(language);
    reading.units = await units();
    return render(<MemoryRouter initialEntries={["/app/books/book-1/planning/bible"]}><NeedsYou bookId="book-1" /><Where /></MemoryRouter>);
  }

  it("counts with the rules of the Synopsis page: the same numbers as its filters", async () => {
    const data = await units() as Awaited<ReturnType<typeof units>>;
    const waitingDrafts = waitingSynopsisDrafts(data.synopsisCandidates, data.entries);
    const states = new Map(data.entries.map((entry) => [entry.number, designEntryState(entry, data.ledgers.design, waitingDrafts.get(entry.number))]));
    const page = outlineCounts(data.entries.map((entry) => entry.number), states, new Set());
    expect([page.byFilter.decision, page.byFilter.toApprove]).toEqual([2, 3]);
    await show();
    const region = screen.getByRole("region", { name: t("nav.needsYou") });
    expect(within(region).getByRole("link", { name: t("nav.needs.drafts", { count: 2 }) })).toHaveAttribute("href", synopsisStateHref("book-1", "decision"));
    expect(within(region).getByRole("link", { name: t("nav.needs.approve", { count: 3 }) })).toHaveAttribute("href", synopsisStateHref("book-1", "toApprove"));
  });

  it("adds what the autopilot asks, in the words of its card, and leads to its live page", async () => {
    reading.active = [waiting()];
    await show();
    const link = screen.getByRole("link", { name: `${t("nav.needs.autopilot", { state: t("autopilot.hub.state.plan") })}` });
    expect(link).toHaveAttribute("href", "/app/books/book-1/autopilot");
    expect(screen.getAllByRole("link")[0]).toBe(link);
  });

  it("leads to the Synopsis with the filter on, in a target a thumb can hit", async () => {
    await show();
    const link = screen.getByRole("link", { name: t("nav.needs.drafts", { count: 2 }) });
    expect(link.className).toMatch(/min-h-11/);
    fireEvent.click(link);
    expect(screen.getByTestId("where")).toHaveTextContent("/app/books/book-1/planning?state=decision");
  });

  it("says it in Italian", async () => {
    await show("it");
    expect(screen.getByRole("region", { name: "Richiede te" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "2 capitoli con una bozza da scegliere" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "3 voci da approvare" })).toBeInTheDocument();
  });

  it("draws nothing at all while nothing waits, and nothing before the book is read", async () => {
    reading.units = { loaded: false, loading: true, failed: false, entries: [], ledgers: { design: { records: [] } }, synopsisCandidates: [] };
    const view = render(<MemoryRouter><NeedsYou bookId="book-1" /></MemoryRouter>);
    expect(view.container).toBeEmptyDOMElement();
    view.unmount();
    reading.units = { loaded: true, loading: false, failed: false, entries: [], ledgers: { design: { records: [] } }, synopsisCandidates: [] };
    const empty = render(<MemoryRouter><NeedsYou bookId="book-1" /></MemoryRouter>);
    expect(empty.container).toBeEmptyDOMElement();
  });
});
