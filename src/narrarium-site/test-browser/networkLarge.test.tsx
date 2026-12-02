import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderMarkdown } from "narrarium-engine";
import { MemoryBookStore, seedBookFiles } from "narrarium-engine/testing";

const mocks = vi.hoisted(() => ({ store: null as unknown }));
vi.mock("@/autopilot/browserStore", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/autopilot/browserStore")>()),
  createBrowserBookStore: () => mocks.store,
}));

import i18n from "@/i18n";
import "@/i18n/network";
import { NetworkView } from "@/components/network/NetworkView";
import type { BookEntry } from "@/types/settings";

// A large book (A51): 300 chapters and 40 threads that all name the same character. The network draws a window of the matrix and a bounded part of
// the graph, and says what is beyond: the page never holds the whole book at once.

const t = (key: string, options?: Record<string, unknown>) => i18n.t(key, options) as string;
const BOOK: BookEntry = { id: "book-big", owner: "local", repo: "book-big", name: "The Long Harbor", tokenIndex: null, storageMode: "local-only", activeBranch: "main", addedAt: "2026-11-21T00:00:00.000Z" };
const CHAPTERS = 300;
const THREAD_COUNT = 40;
const pad = (n: number) => String(n).padStart(3, "0");
const ch = (n: number) => `ch-c${String(n).padStart(6, "0")}`;
const md = (frontmatter: Record<string, unknown>, body = "") => renderMarkdown(frontmatter, body);
const at = (n: number) => ((n - 1) % CHAPTERS) + 1;

function largeBook(): Record<string, string> {
  const files: Record<string, string> = {
    ...seedBookFiles({ chapters: 0 }),
    "book.md": md({ type: "book", id: "book", title: "The Long Harbor", language: "en", uid: "bk-bigbook0001" }, "# Book"),
    "characters/hub.md": md({ type: "character", id: "character:hub", name: "Harbor Master" }, "The one everybody owes."),
  };
  for (let n = 1; n <= CHAPTERS; n += 1) files[`outline/chapters/${pad(n)}.md`] = md({ type: "outline-chapter", id: `outline-chapter:${pad(n)}`, number: n, title: `Chapter ${n}`, origin: "author", uid: ch(n) }, `Event ${n}.`);
  const threads = Array.from({ length: THREAD_COUNT }, (_, index) => {
    const n = index + 1;
    return {
      id: `t-${pad(n)}`, title: `Thread ${n}`, kind: n % 2 ? "mystery" : "promise", status: "active", character_refs: ["character:hub"],
      points: [
        { id: `p-s${pad(n)}aaaa`, role: "setup", target: `chapter:${ch(at(n * 3))}`, instruction: `Plant ${n}.` },
        { id: `p-c${pad(n)}aaaa`, role: "clue", target: `chapter:${ch(at(n * 3 + 70))}`, instruction: `Clue ${n}.` },
        { id: `p-p${pad(n)}aaaa`, role: "payoff", target: `chapter:${ch(at(n * 3 + 150))}`, instruction: `Pay ${n}.` },
      ],
    };
  });
  files["bible/threads.md"] = md({ type: "bible", id: "bible:threads", title: "Threads", schema_version: 2, threads }, "Many threads.");
  return files;
}

const tab = (key: string) => screen.getByRole("tab", { name: t(`network.tabs.${key}`) });

beforeEach(async () => {
  mocks.store = new MemoryBookStore(largeBook());
  await act(async () => { await i18n.changeLanguage("en"); });
});

afterEach(() => cleanup());

describe("a book of 300 chapters and 40 threads (A51)", () => {
  it("draws a window of 30 chapters and 8 columns of the matrix, and moves it", async () => {
    render(<MemoryRouter><NetworkView book={BOOK} branch="main" refreshKey="r1" language="en" /></MemoryRouter>);
    const table = await screen.findByRole("table", { name: t("network.matrix.label") }, { timeout: 30_000 });
    expect(table.querySelectorAll("[data-network-row]")).toHaveLength(30);
    expect(table.querySelectorAll('thead th[scope="col"]')).toHaveLength(1 + 8);
    expect(table.querySelectorAll("td").length).toBeLessThanOrEqual(30 * 8 + 2 * 8);
    expect(screen.getByText(t("network.matrix.rows", { from: 1, to: 30, total: 300 }))).toBeInTheDocument();
    expect(screen.getByText(t("network.matrix.columns", { from: 1, to: 8, total: 40 }))).toBeInTheDocument();
    expect(screen.getByRole("button", { name: t("network.matrix.previousRows") })).toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: t("network.matrix.nextRows") }));
    expect(screen.getByText(t("network.matrix.rows", { from: 31, to: 60, total: 300 }))).toBeInTheDocument();
    const first = table.querySelector("[data-network-row]") as HTMLElement;
    expect(within(first).getByRole("rowheader")).toHaveTextContent(t("network.place.chapterTitled", { number: 31, title: "Chapter 31" }));
    expect(table.querySelectorAll("[data-network-row]")).toHaveLength(30);

    fireEvent.click(screen.getByRole("button", { name: t("network.matrix.nextColumns") }));
    expect(screen.getByText(t("network.matrix.columns", { from: 9, to: 16, total: 40 }))).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: /Thread 9\b/ })).toBeInTheDocument();
    expect(screen.queryByRole("columnheader", { name: /Thread 1\b/ })).toBeNull();
    expect(document.querySelectorAll("[data-network-cell]").length).toBeLessThanOrEqual(30 * 8 + 8);
  });

  it("never draws more of the graph than its bound, and says how many nodes are hidden", async () => {
    render(<MemoryRouter><NetworkView book={BOOK} branch="main" refreshKey="r1" language="en" /></MemoryRouter>);
    await screen.findByRole("table", { name: t("network.matrix.label") }, { timeout: 30_000 });
    fireEvent.click(tab("graph"));
    fireEvent.change(await screen.findByLabelText(t("network.graph.search")), { target: { value: "Harbor Master" } });
    fireEvent.click(screen.getByRole("button", { name: t("network.graph.focusOn", { label: "Harbor Master" }) }));
    const shown = screen.getByTestId("network-graph-shown");
    const drawn = Number(shown.getAttribute("data-shown"));
    const total = Number(shown.getAttribute("data-total"));
    expect(total).toBe(1 + THREAD_COUNT);
    expect(drawn).toBeLessThan(total);
    expect(document.querySelectorAll("[data-network-graph-node]").length).toBe(drawn);
    expect(screen.getByText(t("network.graph.hidden", { number: total - drawn }))).toBeInTheDocument();
  });
});
