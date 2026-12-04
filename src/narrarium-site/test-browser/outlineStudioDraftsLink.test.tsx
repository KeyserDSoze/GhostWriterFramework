import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { OUTLINE_BOOK_FILE, serializeOutlineBook } from "narrarium-engine";
import { MemoryBookStore } from "narrarium-engine/testing";
import { polyfillRadix } from "./helpers/radix";

// «See the result in the Studio» leads to `…/planning/studio#synopsis-drafts`: the router does not scroll to a hash by itself, so the Studio brings the drafts into view and gives them
// the focus when it is opened that way (and by the older `#studio-drafts`), once, and never for the other hashes of the Studio, which have their own.

const mocks = vi.hoisted(() => ({
  store: null as unknown as InstanceType<typeof import("narrarium-engine/testing").MemoryBookStore>,
  book: null as unknown,
  structure: null as unknown,
  runtime: { start: vi.fn(), pause: vi.fn(), refresh: vi.fn(async () => null), describeError: (error: unknown) => (error instanceof Error ? error.message : String(error)) },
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
import { loadAutopilotTranslations } from "@/i18n/autopilot";
import { useAutopilotStore } from "@/autopilot/store";
import { OutlinePage } from "@/pages/OutlinePage";
import type { BookEntry } from "@/types/settings";

const t = (key: string, options?: Record<string, unknown>) => i18n.t(key, options) as string;
const BOOK: BookEntry = { id: "book-1", owner: "local", repo: "book-1", name: "The Glass Harbor", tokenIndex: null, storageMode: "local-only", addedAt: "2026-11-21T00:00:00.000Z" };
const scrollIntoView = vi.fn();

async function open(path: string) {
  mocks.store = new MemoryBookStore({ [OUTLINE_BOOK_FILE]: serializeOutlineBook({ body: "A harbor town.", origin: "author" }) });
  mocks.structure = { title: "The Glass Harbor", language: "en", ghostwriter: "default", ghostwriters: [], chapters: [], readerPersonas: [], loadedBranch: "main" };
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes><Route path="/app/books/:bookId/planning/*" element={<OutlinePage />} /></Routes>
    </MemoryRouter>,
  );
  await screen.findByRole("heading", { level: 1, name: t("outline.title") });
  await waitFor(() => expect(screen.queryByText(t("outline.loading"))).not.toBeInTheDocument());
  await waitFor(() => expect(document.querySelector("[data-studio]")).not.toBeNull());
}

const drafts = () => document.getElementById("studio-drafts") as HTMLElement;

beforeAll(async () => {
  polyfillRadix();
  await i18n.changeLanguage("en");
  await loadAutopilotTranslations();
});

beforeEach(() => {
  mocks.book = { ...BOOK };
  scrollIntoView.mockReset();
  Element.prototype.scrollIntoView = scrollIntoView as never;
  useAutopilotStore.setState((state) => ({ views: {}, summaries: {}, server: { ...state.server, info: null } }));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("the Studio opened at the drafts of the editorial runs", () => {
  it.each(["synopsis-drafts", "studio-drafts"])("brings the drafts into view and gives them the focus when the address ends in #%s", async (hash) => {
    await open(`/app/books/book-1/planning/studio#${hash}`);
    await waitFor(() => expect(scrollIntoView).toHaveBeenCalled());
    expect(scrollIntoView.mock.instances[0]).toBe(drafts());
    expect(scrollIntoView).toHaveBeenCalledWith({ block: "start", behavior: "smooth" });
    expect(drafts()).toHaveFocus();
    expect(drafts()).toHaveAttribute("tabindex", "-1");
    // What takes the focus has a name, so that a screen reader says where it is.
    expect(drafts()).toHaveAccessibleName(t("design.studio.drafts"));
    expect(t("design.studio.drafts")).toBe("Drafts of the editorial runs, next to the active versions");
    expect(scrollIntoView).toHaveBeenCalledTimes(1);
  });

  it("moves without animation for whoever asked for less motion", async () => {
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: /prefers-reduced-motion/.test(query), media: query, addEventListener: vi.fn(), removeEventListener: vi.fn(), addListener: vi.fn(), removeListener: vi.fn() }));
    await open("/app/books/book-1/planning/studio#synopsis-drafts");
    await waitFor(() => expect(scrollIntoView).toHaveBeenCalledWith({ block: "start", behavior: "auto" }));
  });

  it("does nothing special for a Studio opened without a hash, or at another part of it (the runs have their own way of being followed)", async () => {
    await open("/app/books/book-1/planning/studio");
    expect(scrollIntoView).not.toHaveBeenCalled();
    expect(drafts()).not.toHaveFocus();
    cleanup();
    await open("/app/books/book-1/planning/studio#studio-editorial");
    expect(scrollIntoView.mock.instances.includes(drafts())).toBe(false);
    expect(drafts()).not.toHaveFocus();
  });

  it("says its name in Italian", async () => {
    await i18n.changeLanguage("it");
    await open("/app/books/book-1/planning/studio#synopsis-drafts");
    await waitFor(() => expect(drafts()).toHaveFocus());
    expect(drafts()).toHaveAccessibleName("Bozze dei giri editoriali, accanto alle versioni attive");
    await i18n.changeLanguage("en");
  });
});
