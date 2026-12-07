import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import i18n from "@/i18n";
import { Sidebar } from "@/components/layout/Sidebar";
import { parseAppRoute } from "@/assistant/context";
import { planningViewOf } from "@/autopilot/pageRoute";
import { useSettingsStore } from "@/store/settingsStore";
import { DEFAULT_SETTINGS } from "@/types/settings";

const BOOK = { id: "book-1", owner: "local", repo: "book-1", name: "The Glass Harbor", tokenIndex: null, storageMode: "local-only" as const, addedAt: "2026-11-21T00:00:00.000Z" };

afterEach(async () => {
  cleanup();
  useSettingsStore.setState({ settings: DEFAULT_SETTINGS });
  await i18n.changeLanguage("en");
});

describe("Design in the menu of a book", () => {
  it.each<["en" | "it", string, string, string]>([["en", "Synopsis", "Bible", "Studio"], ["it", "Sinossi", "Bibbia", "Studio"]])("is direct navigation, in %s", async (language, synopsis, bible, studio) => {
    await i18n.changeLanguage(language);
    useSettingsStore.setState({ settings: { ...DEFAULT_SETTINGS, books: [BOOK], ui: { ...DEFAULT_SETTINGS.ui, language } } });
    render(<MemoryRouter initialEntries={["/app/books/book-1/planning"]}><Sidebar /></MemoryRouter>);
    const links = screen.getAllByRole("link").map((link) => link.getAttribute("href"));
    const outline = screen.getByRole("link", { name: synopsis });
    expect(outline).toHaveAttribute("href", "/app/books/book-1/planning");
    expect(outline.className).toContain("bg-primary");
    expect(screen.getByRole("link", { name: bible })).toHaveAttribute("href", "/app/books/book-1/planning/bible");
    expect(screen.getByRole("link", { name: studio })).toHaveAttribute("href", "/app/books/book-1/planning/studio");
    // The pages of Design are consecutive rows, the Synopsis first.
    const first = links.indexOf("/app/books/book-1/planning");
    expect(links.slice(first, first + 5)).toEqual(["planning", "planning/bible", "planning/studio", "planning/network", "planning/memory"].map((page) => `/app/books/book-1/${page}`));
  });

  it("is a page of its own, loaded only when it is opened", () => {
    expect(parseAppRoute("/app/books/book-1/planning")).toEqual({ kind: "book-outline", bookId: "book-1" });
    expect(parseAppRoute("/app/books/book-1/planning/bible")).toEqual({ kind: "book-outline", bookId: "book-1", view: "bible" });
    expect(parseAppRoute("/app/books/book-1/planning/studio")).toEqual({ kind: "book-outline", bookId: "book-1", view: "studio" });
    expect(planningViewOf("/app/books/book-1/planning/bible")).toBe("bible");
    expect(planningViewOf("/app/books/book-1/planning/studio")).toBe("studio");
    const router = readFileSync(resolve(process.cwd(), "src/router.tsx"), "utf8");
    // Changed on purpose (the pages of the app moved out of the entry): the route names its page, which is loaded through its own module.
    expect(router).toMatch(/path: "books\/:bookId\/planning", lazy: appPage\("OutlinePage"\)/);
    expect(router).toMatch(/path: "books\/:bookId\/planning\/bible", lazy: appPage\("OutlinePage"\)/);
    expect(router).toMatch(/path: "books\/:bookId\/planning\/studio", lazy: appPage\("OutlinePage"\)/);
    expect(router).not.toMatch(/path: "books\/:bookId\/outline", lazy: appPage\("OutlinePage"\)/);
    expect(readFileSync(resolve(process.cwd(), "src/routes/appPages.ts"), "utf8")).toMatch(/OutlinePage: \(\) => import\("@\/pages\/OutlinePage"\)/);
  });
});
