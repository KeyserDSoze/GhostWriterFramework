import { beforeAll, describe, expect, it } from "vitest";
import i18n from "@/i18n";
import { matchPageContained, matchPageExact } from "@/assistant/navigationResolver";
import { resolveNavigateAction } from "@/assistant/planner";
import { recognizeCommand } from "@/assistant/voice/commands";
import { buildNavigationTargets } from "@/assistant/voice/navigationTargets";
import type { LoadedWriterContext } from "@/assistant/context";

// One resolver, one table: the voice commands and the Copilot's navigate-app tool name the same pages with the same words, in English and in Italian.

const chapters = [
  { slug: "001-start", title: "Start", path: "chapters/001-start", paragraphs: [{ number: "001", title: "Opening", path: "chapters/001-start/001-opening.md" }] },
  { slug: "002-next", title: "Next", path: "chapters/002-next", paragraphs: [] },
  { slug: "003-end", title: "End", path: "chapters/003-end", paragraphs: [] },
];
const context = { structure: { chapters }, chapter: null, paragraph: null } as unknown as LoadedWriterContext;
let targets: ReturnType<typeof buildNavigationTargets>;
beforeAll(async () => {
  await i18n.changeLanguage("en");
  targets = buildNavigationTargets({ bookId: "book", chapters, t: (key) => String(i18n.t(key)) });
});

const voice = (phrase: string) => {
  const result = recognizeCommand(phrase, { navigation: { targets } });
  return result.target?.type === "page" ? result.target.to : null;
};
const copilot = (phrase: string) => resolveNavigateAction(phrase, context, "book")?.to ?? null;

describe("the same pages by the voice and by the navigate-app tool", () => {
  it.each([
    ["vai al lettore", "apri il lettore", "go to the reader", "open the reader", "/app/books/book/reader"],
    ["vai alla ricerca", "apri la ricerca", "go to research", "open research", "/app/books/book/research"],
    ["vai all'esportazione", "apri l'esportazione", "go to export", "open export", "/app/books/book/export"],
    ["vai al cruscotto", "apri il cruscotto", "go to the dashboard", "open the dashboard", "/app/books/book/dashboard"],
    ["vai alle risorse", "apri le risorse", "go to assets", "open assets", "/app/books/book/assets"],
    ["vai agli scrittori", "apri gli scrittori", "go to ghostwriters", "open ghostwriters", "/app/books/book/ghostwriters"],
    ["vai alle impostazioni del libro", "apri le impostazioni del libro", "go to book settings", "open book settings", "/app/books/book/settings"],
    ["vai alle impostazioni", "apri le impostazioni", "go to settings", "open the settings", "/app/settings"],
    ["vai ai ricercatori", "apri i ricercatori", "go to the researchers", "open the researchers", "/app/books/book/researchers"],
    ["vai alla sinossi", "apri la sinossi", "go to the outline", "open the outline", "/app/books/book/planning"],
  ])("%s / %s / %s / %s → %s", (voiceIt, copilotIt, voiceEn, copilotEn, to) => {
    expect([voice(voiceIt), copilot(copilotIt), voice(voiceEn), copilot(copilotEn)]).toEqual([to, to, to, to]);
  });

  it("the Copilot reads the pages the voice knows and the old tool did not (the router, the costs, the studio)", () => {
    expect(copilot("apri il router")).toBe("/app/settings/ai-router");
    expect(copilot("open costs")).toBe("/app/settings/costs");
    expect(copilot("open the studio")).toBe("/app/books/book/planning/studio");
  });

  it("without a book the Copilot opens only the settings of the app, as before", () => {
    expect(resolveNavigateAction("open settings", context, null)?.to).toBe("/app/settings");
    expect(resolveNavigateAction("apri le impostazioni", context, null)?.to).toBe("/app/settings");
    expect(resolveNavigateAction("open the reader", context, null)).toBeNull();
  });

  it("chapters by number, ordinal, title and «last» by the voice; by number, ordinal and «last» by the tool", () => {
    for (const [phrase, to] of [["go to chapter 2", "002-next"], ["go to the first chapter", "001-start"], ["vai al terzo capitolo", "003-end"], ["go to the last chapter", "003-end"], ["vai all'ultimo capitolo", "003-end"], ["vai a Next", "002-next"]] as const) {
      expect(voice(phrase)).toBe(`/app/books/book/chapters/${to}`);
    }
    for (const [phrase, to] of [["open chapter 2", "002-next"], ["apri il capitolo 3", "003-end"], ["open the last chapter", "003-end"], ["apri il primo capitolo", "001-start"]] as const) {
      expect(copilot(phrase)).toBe(`/app/books/book/chapters/${to}`);
    }
  });

  it("the book itself is a page too, unless the request names a chapter", () => {
    expect(copilot("apri la panoramica")).toBe("/app/books/book");
    expect(copilot("open the book overview")).toBe("/app/books/book");
    expect(copilot("open chapter 2 of the book")).toBe("/app/books/book/chapters/002-next");
  });

  it("an unknown chapter or page is an unknown page for both", () => {
    expect(recognizeCommand("go to chapter 9", { navigation: { targets } }).target).toMatchObject({ type: "unknown-page" });
    expect(copilot("open chapter 9")).toBeNull();
  });

  it("the matcher: the longest alias wins in a request, and the exact one never guesses", () => {
    expect(matchPageContained("please open the book settings now", targets)?.id).toBe("page:settings");
    expect(matchPageContained("open the settings", targets)?.id).toBe("app-settings");
    expect(matchPageContained("tell me a story", targets)).toBeNull();
    expect(matchPageExact(["reader", "extra", "words"], targets).match).toBeNull();
  });
});
